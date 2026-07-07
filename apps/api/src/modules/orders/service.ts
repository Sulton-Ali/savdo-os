import {
  conversations,
  customers,
  messages,
  orderEvents,
  orderItems,
  orders,
  products,
  productVariants,
} from "@savdo/db";
import {
  assertTransition,
  formatUZS,
  multiplyQty,
  type OrderActor,
  type OrderStatus,
  sumTiyin,
} from "@savdo/shared";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { type AppCtx, publishEvent } from "../../context";
import { applyStockMovement } from "../catalog/stock";
import { NotFoundError } from "../inbox/service";

type Tx = Parameters<Parameters<AppCtx["db"]["transaction"]>[0]>[0];

/**
 * Central (and only) way to change an order's status: validates against the shared
 * state machine and writes the order_events audit row in the same transaction
 * (ARCHITECTURE.md §4.3).
 */
export async function transitionOrder(
  tx: Tx,
  order: { id: string; status: OrderStatus },
  to: OrderStatus,
  actor: OrderActor,
  payload?: Record<string, unknown>,
): Promise<void> {
  assertTransition(order.status, to);
  await tx.update(orders).set({ status: to, updatedAt: new Date() }).where(eq(orders.id, order.id));
  await tx.insert(orderEvents).values({
    orderId: order.id,
    fromStatus: order.status,
    toStatus: to,
    actor,
    payload: payload ?? null,
  });
}

export interface DraftOrderInput {
  merchantId: string;
  userId: string;
  conversationId: string;
  items: { variantId: string; quantity: number }[];
  /** dev/demo convenience; production default comes from config */
  ttlMinutes?: number;
}

export async function createDraftOrder(ctx: AppCtx, input: DraftOrderInput) {
  const [conversation] = await ctx.db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, input.conversationId),
        eq(conversations.merchantId, input.merchantId),
      ),
    );
  if (!conversation) throw new NotFoundError("conversation not found");
  if (!conversation.customerId) throw new NotFoundError("conversation has no customer");
  const customerId = conversation.customerId;

  const ttlMinutes = input.ttlMinutes ?? 24 * 60;

  const created = await ctx.db.transaction(async (tx) => {
    const variantIds = input.items.map((i) => i.variantId);
    const variants = await tx
      .select({ variant: productVariants, productTitle: products.title })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(
        and(
          inArray(productVariants.id, variantIds),
          eq(productVariants.merchantId, input.merchantId),
        ),
      );
    const byId = new Map(variants.map((v) => [v.variant.id, v]));

    const lineTotals: bigint[] = [];
    for (const item of input.items) {
      const entry = byId.get(item.variantId);
      if (!entry) throw new NotFoundError(`variant ${item.variantId} not found`);
      lineTotals.push(multiplyQty(entry.variant.price, item.quantity));
    }
    const subtotal = sumTiyin(lineTotals);

    const [order] = await tx
      .insert(orders)
      .values({
        merchantId: input.merchantId,
        customerId,
        conversationId: conversation.id,
        status: "draft",
        subtotal,
        total: subtotal, // delivery fee added at dispatch (M4)
        reservationExpiresAt: new Date(Date.now() + ttlMinutes * 60_000),
      })
      .returning();
    if (!order) throw new Error("order insert failed");

    await tx.insert(orderEvents).values({
      orderId: order.id,
      fromStatus: null,
      toStatus: "draft",
      actor: `seller`,
      payload: { userId: input.userId },
    });

    for (const item of input.items) {
      const entry = byId.get(item.variantId);
      if (!entry) continue; // checked above
      await tx.insert(orderItems).values({
        orderId: order.id,
        variantId: entry.variant.id,
        titleSnapshot: entry.productTitle,
        attrsSnapshot: entry.variant.attrs,
        unitPriceSnapshot: entry.variant.price,
        quantity: item.quantity,
      });
      // reserve stock — throws StockError if not enough on hand, aborting the order
      await applyStockMovement(tx, {
        merchantId: input.merchantId,
        variantId: entry.variant.id,
        type: "reserved",
        quantity: item.quantity,
        orderId: order.id,
        actor: `user:${input.userId}`,
      });
    }

    // visible in the seller's chat timeline (internal note, not sent to the customer)
    await tx.insert(messages).values({
      conversationId: conversation.id,
      direction: "outbound",
      kind: "system",
      body: `🧾 Buyurtma yaratildi — ${input.items.length} ta mahsulot, jami ${formatUZS(subtotal)}`,
      sentBy: input.userId,
    });

    return order;
  });

  await publishEvent(ctx, input.merchantId, {
    type: "order.updated",
    payload: { orderId: created.id, status: created.status },
  });
  return created;
}

/** Cancel from draft/awaiting_payment: release reservations exactly once (QA invariant 4). */
export async function cancelOrder(
  ctx: AppCtx,
  merchantId: string,
  orderId: string,
  actor: OrderActor,
  reason: string,
): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    // lock the order row so concurrent cancel/expiry serialize on the same status read
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!order) throw new NotFoundError("order not found");

    // releases only happen for statuses that actually hold reservations
    if (order.status === "draft" || order.status === "awaiting_payment") {
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      for (const item of items) {
        await applyStockMovement(tx, {
          merchantId,
          variantId: item.variantId,
          type: "released",
          quantity: item.quantity,
          orderId,
          reason,
          actor,
        });
      }
    }

    await transitionOrder(tx, order, "cancelled", actor, { reason });
  });

  await publishEvent(ctx, merchantId, {
    type: "order.updated",
    payload: { orderId, status: "cancelled" },
  });
}

/** Reservation-expiry sweep (runs on a repeatable BullMQ job). */
export async function releaseExpiredReservations(ctx: AppCtx): Promise<number> {
  const expired = await ctx.db
    .select({ id: orders.id, merchantId: orders.merchantId })
    .from(orders)
    .where(
      and(
        inArray(orders.status, ["draft", "awaiting_payment"]),
        lt(orders.reservationExpiresAt, new Date()),
      ),
    );
  for (const order of expired) {
    try {
      await cancelOrder(ctx, order.merchantId, order.id, "system", "reservation expired");
    } catch (err) {
      // already cancelled by a concurrent actor — invariant 4 says never double-release
      console.error(`[expiry] order ${order.id}:`, err instanceof Error ? err.message : err);
    }
  }
  return expired.length;
}

export async function getOrder(ctx: AppCtx, merchantId: string, orderId: string) {
  const [order] = await ctx.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)));
  if (!order) throw new NotFoundError("order not found");
  const items = await ctx.db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const events = await ctx.db
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId))
    .orderBy(orderEvents.createdAt);
  const [customer] = await ctx.db
    .select()
    .from(customers)
    .where(eq(customers.id, order.customerId));
  return serializeOrder(order, { items, events, customerName: customer?.displayName ?? null });
}

export async function listOrders(ctx: AppCtx, merchantId: string, status?: OrderStatus) {
  const rows = await ctx.db
    .select({ order: orders, customerName: customers.displayName })
    .from(orders)
    .leftJoin(customers, eq(orders.customerId, customers.id))
    .where(and(eq(orders.merchantId, merchantId), status ? eq(orders.status, status) : undefined))
    .orderBy(desc(orders.createdAt));
  return rows.map((r) => serializeOrder(r.order, { customerName: r.customerName }));
}

export function serializeOrder(
  o: typeof orders.$inferSelect,
  extra: {
    items?: (typeof orderItems.$inferSelect)[];
    events?: (typeof orderEvents.$inferSelect)[];
    customerName?: string | null;
  } = {},
) {
  return {
    id: o.id,
    status: o.status,
    customerId: o.customerId,
    customerName: extra.customerName ?? null,
    conversationId: o.conversationId,
    subtotal: o.subtotal.toString(),
    deliveryFee: o.deliveryFee.toString(),
    total: o.total.toString(),
    reservationExpiresAt: o.reservationExpiresAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    items: extra.items?.map((i) => ({
      id: i.id,
      variantId: i.variantId,
      title: i.titleSnapshot,
      attrs: i.attrsSnapshot,
      unitPrice: i.unitPriceSnapshot.toString(),
      quantity: i.quantity,
    })),
    events: extra.events?.map((e) => ({
      from: e.fromStatus,
      to: e.toStatus,
      actor: e.actor,
      at: e.createdAt.toISOString(),
    })),
  };
}
