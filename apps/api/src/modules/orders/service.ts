import {
  conversations,
  customers,
  invoices,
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
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { type AppCtx, publishEvent } from "../../context";
import { applyStockMovement } from "../catalog/stock";
import { NotFoundError } from "../inbox/service";

export type Tx = Parameters<Parameters<AppCtx["db"]["transaction"]>[0]>[0];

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
          eq(productVariants.status, "active"),
          eq(products.status, "active"),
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

    // pending invoices die with the order — a later payment webhook gets flagged
    await tx
      .update(invoices)
      .set({ status: "cancelled" })
      .where(and(eq(invoices.orderId, orderId), eq(invoices.status, "pending")));

    await transitionOrder(tx, order, "cancelled", actor, { reason });
  });

  await publishEvent(ctx, merchantId, {
    type: "order.updated",
    payload: { orderId, status: "cancelled" },
  });
}

/**
 * Marks an order paid and converts reservations to sales — the single money-truth path.
 * Used by BOTH the manual "to'lovni qabul qildim" button (actor "seller") and, from M3 on,
 * the payment-webhook consumer (actor "webhook:<provider>"). A draft order passes through
 * awaiting_payment so every hop stays a legal, audited transition.
 */
export async function markOrderPaid(
  ctx: AppCtx,
  merchantId: string,
  orderId: string,
  actor: OrderActor,
  payload?: Record<string, unknown>,
): Promise<void> {
  const conversationInfo = await ctx.db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!order) throw new NotFoundError("order not found");
    return markOrderPaidInTx(tx, order, actor, payload);
  });

  await publishEvent(ctx, merchantId, {
    type: "order.updated",
    payload: { orderId, status: "paid" },
  });
  if (conversationInfo.conversationId) {
    await sendCustomerText(
      ctx,
      merchantId,
      conversationInfo.conversationId,
      "✅ To'lovingiz qabul qilindi. Rahmat!",
    );
  }
}

/**
 * Core of markOrderPaid for callers that already hold the order row lock (FOR UPDATE)
 * in their own transaction — the payment-webhook consumer needs the order transition to
 * commit atomically with its payment/invoice writes. Callers do their own post-commit
 * publishEvent/sendCustomerText using the returned conversationId.
 */
export async function markOrderPaidInTx(
  tx: Tx,
  order: typeof orders.$inferSelect,
  actor: OrderActor,
  payload?: Record<string, unknown>,
): Promise<{ conversationId: string | null }> {
  let current = order;
  if (current.status === "draft") {
    await transitionOrder(tx, current, "awaiting_payment", actor, payload);
    current = { ...current, status: "awaiting_payment" };
  }
  // throws IllegalOrderTransitionError unless awaiting_payment
  await transitionOrder(tx, current, "paid", actor, payload);

  // reservation → sale (QA invariant: sold only consumes reserved quantities)
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  for (const item of items) {
    await applyStockMovement(tx, {
      merchantId: order.merchantId,
      variantId: item.variantId,
      type: "sold",
      quantity: item.quantity,
      orderId: order.id,
      actor,
    });
  }

  // an order that just got paid has no use for an open payment link — cancel leftover
  // pending invoices (manual mark-paid path); a webhook for one later gets flagged
  await tx
    .update(invoices)
    .set({ status: "cancelled" })
    .where(and(eq(invoices.orderId, order.id), eq(invoices.status, "pending")));

  // denormalized customer rollups (DATA-MODEL.md customers.lifetime_value/orders_count)
  await tx
    .update(customers)
    .set({
      lifetimeValue: sql`${customers.lifetimeValue} + ${order.total}`,
      ordersCount: sql`${customers.ordersCount} + 1`,
    })
    .where(eq(customers.id, order.customerId));

  return { conversationId: order.conversationId };
}

/** Manual courier-less transitions for MVP mode (dispatch/deliver by the seller). */
export async function markOrderStatus(
  ctx: AppCtx,
  merchantId: string,
  orderId: string,
  to: "dispatched" | "delivered",
  actor: OrderActor,
): Promise<void> {
  const conversationInfo = await ctx.db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!order) throw new NotFoundError("order not found");
    await transitionOrder(tx, order, to, actor, { manual: true });
    return { conversationId: order.conversationId };
  });

  await publishEvent(ctx, merchantId, { type: "order.updated", payload: { orderId, status: to } });
  if (conversationInfo.conversationId) {
    await sendCustomerText(
      ctx,
      merchantId,
      conversationInfo.conversationId,
      to === "dispatched"
        ? "📦 Buyurtmangiz jo'natildi!"
        : "🎉 Buyurtmangiz yetkazildi. Xaridingiz uchun rahmat!",
    );
  }
}

/** Sends a text to the customer through the regular outbound pipeline (used by orders/payments/delivery). */
export async function sendCustomerText(
  ctx: AppCtx,
  merchantId: string,
  conversationId: string,
  body: string,
): Promise<void> {
  const [message] = await ctx.db
    .insert(messages)
    .values({ conversationId, direction: "outbound", kind: "text", body })
    .returning();
  if (!message) return;
  await ctx.db
    .update(conversations)
    .set({ lastMessageAt: message.createdAt })
    .where(eq(conversations.id, conversationId));
  await ctx.queues.outbound.add(
    "send",
    { messageId: message.id },
    { attempts: 5, backoff: { type: "exponential", delay: 1000 } },
  );
  await publishEvent(ctx, merchantId, {
    type: "message.new",
    payload: {
      conversationId,
      message: {
        id: message.id,
        conversationId,
        direction: message.direction,
        kind: message.kind,
        body: message.body,
        mediaUrl: null,
        createdAt: message.createdAt.toISOString(),
      },
    },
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
      // manual payment method (M6) — null for online/webhook payments and older events
      method: (e.payload as { method?: string } | null)?.method ?? null,
    })),
  };
}
