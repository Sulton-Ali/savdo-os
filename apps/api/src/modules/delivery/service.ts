import { customerAddresses, deliveries, merchants, messages, orders } from "@savdo/db";
import { formatUZS } from "@savdo/shared";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { type AppCtx, publishEvent } from "../../context";
import type { GeoPoint } from "../../integrations/couriers";
import { NotFoundError } from "../inbox/service";
import { markOrderStatus, sendCustomerText, transitionOrder } from "../orders/service";

class DeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeliveryError";
  }
}

export { DeliveryError };

/** Resolves warehouse + customer geo for an order, or explains what's missing. */
async function resolveRoute(ctx: AppCtx, merchantId: string, orderId: string) {
  const [order] = await ctx.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)));
  if (!order) throw new NotFoundError("order not found");

  const [merchant] = await ctx.db.select().from(merchants).where(eq(merchants.id, merchantId));
  if (!merchant?.warehouseLat || !merchant?.warehouseLng) {
    throw new DeliveryError("warehouse_geo_missing"); // set it in Sozlamalar
  }

  // explicit order address, else the customer's latest located address
  let address: { id: string; lat: number | null; lng: number | null } | undefined;
  if (order.deliveryAddressId) {
    [address] = await ctx.db
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.id, order.deliveryAddressId));
  } else {
    [address] = await ctx.db
      .select()
      .from(customerAddresses)
      .where(
        and(eq(customerAddresses.customerId, order.customerId), isNotNull(customerAddresses.lat)),
      )
      .orderBy(desc(customerAddresses.lastUsedAt), desc(customerAddresses.createdAt));
  }
  if (!address?.lat || !address?.lng) {
    throw new DeliveryError("customer_location_missing"); // ask the buyer for a location pin
  }

  const from: GeoPoint = { lat: merchant.warehouseLat, lng: merchant.warehouseLng };
  const to: GeoPoint = { lat: address.lat, lng: address.lng };
  return { order, from, to, addressId: address.id };
}

export async function quoteDelivery(ctx: AppCtx, merchantId: string, orderId: string) {
  const { order, from, to } = await resolveRoute(ctx, merchantId, orderId);
  if (order.status !== "paid") throw new DeliveryError("order_not_paid");
  const quote = await ctx.courier.checkPrice(from, to);
  return {
    orderId,
    provider: ctx.courier.name,
    fee: quote.fee.toString(),
    etaMinutes: quote.etaMinutes,
  };
}

export async function dispatchOrder(
  ctx: AppCtx,
  merchantId: string,
  orderId: string,
  opts: { simulate?: "no_courier" | "cancel_midway" } = {},
) {
  const { order, from, to, addressId } = await resolveRoute(ctx, merchantId, orderId);
  if (order.status !== "paid") throw new DeliveryError("order_not_paid");

  const [existing] = await ctx.db
    .select()
    .from(deliveries)
    .where(
      and(
        eq(deliveries.orderId, orderId),
        inArray(deliveries.status, ["created", "performer_found", "pickuped"]),
      ),
    );
  if (existing) throw new DeliveryError("dispatch_already_active");

  const quote = await ctx.courier.checkPrice(from, to);
  const { claimId } = await ctx.courier.createClaim({
    orderId,
    from,
    to,
    comment: opts.simulate ? `SIMULATE:${opts.simulate}` : `SavdoOS ${orderId.slice(-8)}`,
  });
  await ctx.courier.acceptClaim(claimId);

  // the order becomes `dispatched` only once a courier is actually found (poll below);
  // a no-courier failure therefore leaves it `paid` and freely retryable
  const delivery = await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(deliveries)
      .values({
        merchantId,
        orderId,
        provider: ctx.courier.name,
        claimId,
        status: "created",
        courierFee: quote.fee,
      })
      .returning();
    if (!row) throw new Error("delivery insert failed");
    await tx
      .update(orders)
      .set({ deliveryAddressId: addressId, deliveryFee: quote.fee, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
    return row;
  });

  await publishEvent(ctx, merchantId, {
    type: "order.updated",
    payload: { orderId, status: order.status, delivery: "created" },
  });
  return serializeDelivery(delivery);
}

/**
 * Poll tick (repeatable BullMQ job): pull active claims, ask the provider for state,
 * map to internal statuses (INTEGRATIONS.md §3 — journal polling; webhooks TBD).
 */
export async function pollActiveDeliveries(ctx: AppCtx): Promise<void> {
  const active = await ctx.db
    .select()
    .from(deliveries)
    .where(inArray(deliveries.status, ["created", "performer_found", "pickuped"]));

  for (const delivery of active) {
    if (!delivery.claimId) continue;
    let info: Awaited<ReturnType<typeof ctx.courier.getClaim>>;
    try {
      info = await ctx.courier.getClaim(delivery.claimId);
    } catch (err) {
      console.error(`[delivery] poll ${delivery.claimId}:`, err);
      continue;
    }
    if (info.status === delivery.status) continue;

    await ctx.db
      .update(deliveries)
      .set({
        status: info.status,
        courierName: info.courierName ?? delivery.courierName,
        courierPhone: info.courierPhone ?? delivery.courierPhone,
        trackingUrl: info.trackingUrl ?? delivery.trackingUrl,
        updatedAt: new Date(),
      })
      .where(eq(deliveries.id, delivery.id));

    const [order] = await ctx.db.select().from(orders).where(eq(orders.id, delivery.orderId));
    if (!order) continue;

    if (info.status === "performer_found") {
      if (order.status === "paid") {
        await ctx.db.transaction(async (tx) => {
          await transitionOrder(tx, order, "dispatched", "system", {
            claimId: delivery.claimId,
            courier: info.courierName,
          });
        });
      }
      if (order.conversationId && info.trackingUrl) {
        await sendCustomerText(
          ctx,
          delivery.merchantId,
          order.conversationId,
          `🚚 Kuryer topildi: ${info.courierName} (${info.courierPhone})\nKuzatish: ${info.trackingUrl}`,
        );
      }
    }
    if (info.status === "delivered") {
      const [current] = await ctx.db.select().from(orders).where(eq(orders.id, order.id));
      if (current?.status === "dispatched") {
        // marks order delivered + sends the thank-you message
        await markOrderStatus(ctx, delivery.merchantId, order.id, "delivered", "system");
      }
    }
    if (info.status === "failed" || info.status === "cancelled") {
      // courier fell through — surface it to the seller; retry/manual fallback stays available
      if (order.conversationId) {
        await ctx.db.insert(messages).values({
          conversationId: order.conversationId,
          direction: "outbound",
          kind: "system",
          body:
            info.status === "failed"
              ? "⚠️ Kuryer topilmadi. Qayta jo'natish yoki qo'lda yetkazishni tanlang."
              : "⚠️ Kuryer buyurtmani bekor qildi. Qayta jo'natish mumkin.",
        });
      }
      await publishEvent(ctx, delivery.merchantId, {
        type: "order.updated",
        payload: {
          orderId: order.id,
          status: order.status,
          deliveryFailed: true,
          reason: info.status,
        },
      });
    }
    await publishEvent(ctx, delivery.merchantId, {
      type: "order.updated",
      payload: { orderId: order.id, status: order.status, delivery: info.status },
    });
  }
}

export async function getOrderDelivery(ctx: AppCtx, merchantId: string, orderId: string) {
  const [row] = await ctx.db
    .select()
    .from(deliveries)
    .where(and(eq(deliveries.orderId, orderId), eq(deliveries.merchantId, merchantId)))
    .orderBy(desc(deliveries.createdAt));
  return row ? serializeDelivery(row) : null;
}

export function serializeDelivery(d: typeof deliveries.$inferSelect) {
  return {
    id: d.id,
    orderId: d.orderId,
    provider: d.provider,
    claimId: d.claimId,
    status: d.status,
    courierFee: d.courierFee?.toString() ?? null,
    courierName: d.courierName,
    courierPhone: d.courierPhone,
    trackingUrl: d.trackingUrl,
    updatedAt: d.updatedAt.toISOString(),
  };
}

export function feeLabel(feeTiyin: bigint): string {
  return formatUZS(feeTiyin);
}
