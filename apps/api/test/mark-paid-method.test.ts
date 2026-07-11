import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  channels,
  conversations,
  customers,
  merchantUsers,
  messages,
  orderEvents,
  orderItems,
  orders,
  products,
  productVariants,
  stockMovements,
} from "@savdo/db";
import { and, eq, inArray } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import { applyStockMovement } from "../src/modules/catalog/stock";
import { createDraftOrder, getOrder, markOrderPaid } from "../src/modules/orders/service";

/**
 * M6: manual mark-paid records HOW the payment was received (cash / card_transfer /
 * other) in order_events.payload.method, surfaced via serializeOrder. Older callers
 * that pass no method must keep working.
 */

let ctx: AppCtx;
let merchantId: string;
let userId: string;
let variantId: string;
let productId: string;
let customerId: string;
let conversationId: string;
const orderIds: string[] = [];

beforeAll(async () => {
  ctx = createContext(loadConfig());
  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!channel) throw new Error("seed the database first (bun run db:seed)");
  merchantId = channel.merchantId;

  const [user] = await ctx.db
    .select()
    .from(merchantUsers)
    .where(eq(merchantUsers.merchantId, merchantId));
  if (!user) throw new Error("seed the database first (bun run db:seed)");
  userId = user.id;

  const [product] = await ctx.db
    .insert(products)
    .values({ merchantId, title: "TEST paid-method product (auto-deleted)" })
    .returning();
  if (!product) throw new Error("insert failed");
  productId = product.id;

  const [variant] = await ctx.db
    .insert(productVariants)
    .values({ productId, merchantId, sku: `TEST-PM-${Date.now()}`, price: 50_000n })
    .returning();
  if (!variant) throw new Error("insert failed");
  variantId = variant.id;
  await ctx.db.transaction(async (tx) => {
    await applyStockMovement(tx, { merchantId, variantId, type: "received", quantity: 10 });
  });

  const [customer] = await ctx.db
    .insert(customers)
    .values({ merchantId, displayName: "TEST paid-method customer" })
    .returning();
  if (!customer) throw new Error("insert failed");
  customerId = customer.id;

  const [conversation] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      customerId,
      externalThreadId: `paid-method-${Date.now()}`,
    })
    .returning();
  if (!conversation) throw new Error("insert failed");
  conversationId = conversation.id;
});

afterAll(async () => {
  if (orderIds.length > 0) {
    await ctx.db.delete(orderEvents).where(inArray(orderEvents.orderId, orderIds));
    await ctx.db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
  }
  await ctx.db.delete(stockMovements).where(eq(stockMovements.variantId, variantId));
  if (orderIds.length > 0) await ctx.db.delete(orders).where(inArray(orders.id, orderIds));
  await ctx.db.delete(messages).where(eq(messages.conversationId, conversationId));
  await ctx.db.delete(conversations).where(eq(conversations.id, conversationId));
  await ctx.db.delete(customers).where(eq(customers.id, customerId));
  await ctx.db.delete(productVariants).where(eq(productVariants.id, variantId));
  await ctx.db.delete(products).where(eq(products.id, productId));
  await Promise.allSettled([
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.queues.payments.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

async function newDraftOrder() {
  const order = await createDraftOrder(ctx, {
    merchantId,
    userId,
    conversationId,
    items: [{ variantId, quantity: 1 }],
  });
  orderIds.push(order.id);
  return order;
}

describe("manual mark-paid payment method", () => {
  test("method lands in order_events payload and in the serialized events", async () => {
    const order = await newDraftOrder();

    await markOrderPaid(ctx, merchantId, order.id, "seller", {
      manual: true,
      userId,
      method: "cash",
    });

    const [paidEvent] = await ctx.db
      .select()
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.toStatus, "paid")));
    expect((paidEvent?.payload as { method?: string } | null)?.method).toBe("cash");

    const dto = (await getOrder(ctx, merchantId, order.id)) as {
      events?: { to: string; method: string | null }[];
    };
    const serialized = dto.events?.find((e) => e.to === "paid");
    expect(serialized?.method).toBe("cash");
  });

  test("no method (pre-M6 caller) still works and serializes method as null", async () => {
    const order = await newDraftOrder();

    await markOrderPaid(ctx, merchantId, order.id, "seller", { manual: true, userId });

    const dto = (await getOrder(ctx, merchantId, order.id)) as {
      events?: { to: string; method: string | null }[];
    };
    const serialized = dto.events?.find((e) => e.to === "paid");
    expect(serialized).toBeDefined();
    expect(serialized?.method).toBeNull();
  });
});
