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
import { eq, inArray, sql } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import { applyStockMovement, StockError } from "../src/modules/catalog/stock";
import {
  cancelOrder,
  createDraftOrder,
  markOrderPaid,
  markOrderStatus,
} from "../src/modules/orders/service";

/**
 * QA invariants 1 & 4 (docs/DATA-MODEL.md):
 *  1. ledger sums == materialized quantity columns
 *  4. reservation release happens exactly once — no double release
 */

let ctx: AppCtx;
let merchantId: string;
let variantId: string;
let productId: string;
let customerId: string;
let conversationId: string;
let userId: string;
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
    .values({ merchantId, title: "TEST product (auto-deleted)" })
    .returning();
  if (!product) throw new Error("insert failed");
  productId = product.id;

  const [variant] = await ctx.db
    .insert(productVariants)
    .values({
      productId,
      merchantId,
      sku: `TEST-${Date.now()}`,
      price: 100_000n,
    })
    .returning();
  if (!variant) throw new Error("insert failed");
  variantId = variant.id;

  const [customer] = await ctx.db
    .insert(customers)
    .values({ merchantId, displayName: "TEST customer" })
    .returning();
  if (!customer) throw new Error("insert failed");
  customerId = customer.id;

  const [conversation] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      customerId,
      externalThreadId: `test-thread-${Date.now()}`,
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
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

async function readVariant() {
  const [v] = await ctx.db.select().from(productVariants).where(eq(productVariants.id, variantId));
  if (!v) throw new Error("variant vanished");
  return v;
}

/** invariant 1: net ledger total (received+adjusted−sold) must equal on_hand + reserved */
async function assertLedgerMatchesMaterialized() {
  const [row] = await ctx.db
    .select({
      net: sql<string>`coalesce(sum(
        case
          when type in ('received', 'adjusted') then quantity
          when type = 'sold' then -quantity
          else 0
        end), 0)`,
    })
    .from(stockMovements)
    .where(eq(stockMovements.variantId, variantId));
  const v = await readVariant();
  expect(Number(row?.net)).toBe(v.quantityOnHand + v.quantityReserved);
}

describe("stock ledger", () => {
  test("movements update materialized columns and keep invariant 1", async () => {
    await ctx.db.transaction(async (tx) => {
      await applyStockMovement(tx, { merchantId, variantId, type: "received", quantity: 10 });
    });
    let v = await readVariant();
    expect(v.quantityOnHand).toBe(10);

    await ctx.db.transaction(async (tx) => {
      await applyStockMovement(tx, { merchantId, variantId, type: "reserved", quantity: 4 });
      await applyStockMovement(tx, { merchantId, variantId, type: "released", quantity: 1 });
      await applyStockMovement(tx, { merchantId, variantId, type: "sold", quantity: 3 });
      await applyStockMovement(tx, { merchantId, variantId, type: "adjusted", quantity: -2 });
    });
    v = await readVariant();
    expect(v.quantityOnHand).toBe(5); // 10 -4 +1 -2
    expect(v.quantityReserved).toBe(0); // +4 -1 -3
    await assertLedgerMatchesMaterialized();
  });

  test("overdraw is rejected and nothing is written", async () => {
    const before = await readVariant();
    await expect(
      ctx.db.transaction(async (tx) => {
        await applyStockMovement(tx, { merchantId, variantId, type: "reserved", quantity: 999 });
      }),
    ).rejects.toThrow(StockError);
    const after = await readVariant();
    expect(after.quantityOnHand).toBe(before.quantityOnHand);
    await assertLedgerMatchesMaterialized();
  });
});

describe("draft order reservations (invariant 4)", () => {
  test("draft reserves; cancel releases exactly once", async () => {
    const before = await readVariant();

    const order = await createDraftOrder(ctx, {
      merchantId,
      userId,
      conversationId,
      items: [{ variantId, quantity: 2 }],
    });
    orderIds.push(order.id);

    let v = await readVariant();
    expect(v.quantityOnHand).toBe(before.quantityOnHand - 2);
    expect(v.quantityReserved).toBe(before.quantityReserved + 2);
    expect(order.total).toBe(200_000n);

    await cancelOrder(ctx, merchantId, order.id, "seller", "test cancel");
    v = await readVariant();
    expect(v.quantityOnHand).toBe(before.quantityOnHand);
    expect(v.quantityReserved).toBe(before.quantityReserved);

    // second cancel must be an illegal transition — and must NOT release again
    await expect(cancelOrder(ctx, merchantId, order.id, "seller", "double")).rejects.toThrow();
    v = await readVariant();
    expect(v.quantityOnHand).toBe(before.quantityOnHand);
    await assertLedgerMatchesMaterialized();
  });
});

describe("manual paid/dispatched/delivered lifecycle (money path)", () => {
  test("mark-paid converts reservation to sale and rolls up customer LTV", async () => {
    const before = await readVariant();
    const [customerBefore] = await ctx.db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId));

    const order = await createDraftOrder(ctx, {
      merchantId,
      userId,
      conversationId,
      items: [{ variantId, quantity: 2 }],
    });
    orderIds.push(order.id);

    await markOrderPaid(ctx, merchantId, order.id, "seller", { manual: true });

    const v = await readVariant();
    // on_hand dropped by 2 at reservation; sale consumes the reservation, on_hand unchanged
    expect(v.quantityOnHand).toBe(before.quantityOnHand - 2);
    expect(v.quantityReserved).toBe(before.quantityReserved);
    await assertLedgerMatchesMaterialized();

    const [customerAfter] = await ctx.db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId));
    expect(customerAfter?.lifetimeValue).toBe((customerBefore?.lifetimeValue ?? 0n) + order.total);
    expect(customerAfter?.ordersCount).toBe((customerBefore?.ordersCount ?? 0) + 1);

    // double mark-paid must fail (paid → paid illegal), no extra sale
    await expect(markOrderPaid(ctx, merchantId, order.id, "seller")).rejects.toThrow();
    await assertLedgerMatchesMaterialized();

    // manual courier-less flow to terminal state
    await markOrderStatus(ctx, merchantId, order.id, "dispatched", "seller");
    await markOrderStatus(ctx, merchantId, order.id, "delivered", "seller");
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, order.id));
    expect(row?.status).toBe("delivered");

    // cancel after delivery is illegal
    await expect(cancelOrder(ctx, merchantId, order.id, "seller", "late")).rejects.toThrow();
  });
});
