import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  channels,
  conversations,
  customers,
  invoices,
  merchantUsers,
  messages,
  orderEvents,
  orderItems,
  orders,
  payments,
  products,
  productVariants,
  stockMovements,
  webhookEvents,
} from "@savdo/db";
import { eq, inArray } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import type { PaymentWebhook } from "../src/integrations/payments";
import { cancelOrder, createDraftOrder, markOrderPaid } from "../src/modules/orders/service";
import { createInvoiceForOrder, processPaymentWebhookEvent } from "../src/modules/payments/service";

/**
 * ⚠ Money path — adversarial cases from ROADMAP Phase 3 + QA invariants 2 & 3:
 * happy path, double webhook (replay), amount mismatch (partial/tampered payment),
 * payment after order cancellation, bad signature.
 */

let ctx: AppCtx;
let merchantId: string;
let userId: string;
let variantId: string;
let productId: string;
let customerId: string;
let conversationId: string;
const orderIds: string[] = [];
const eventIds: string[] = [];

async function makeOrder(quantity = 1) {
  const order = await createDraftOrder(ctx, {
    merchantId,
    userId,
    conversationId,
    items: [{ variantId, quantity }],
  });
  orderIds.push(order.id);
  return order;
}

/** simulates the provider POSTing a signed webhook: persists the event like the route does */
async function injectWebhook(w: PaymentWebhook, signature?: string): Promise<string> {
  const sig = signature ?? ctx.mockpay.sign(w);
  const [event] = await ctx.db
    .insert(webhookEvents)
    .values({
      source: "mockpay",
      externalId: w.providerTxnId,
      payload: {
        provider_invoice_id: w.providerInvoiceId,
        txn_id: w.providerTxnId,
        amount: w.amount.toString(),
        outcome: w.outcome,
        signature: sig,
      },
      signatureValid: true,
    })
    .returning({ id: webhookEvents.id });
  if (!event) throw new Error("event insert failed");
  eventIds.push(event.id);
  return event.id;
}

async function orderStatus(orderId: string) {
  const [o] = await ctx.db.select().from(orders).where(eq(orders.id, orderId));
  return o?.status;
}

beforeAll(async () => {
  ctx = createContext(loadConfig());
  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!channel) throw new Error("seed the database first");
  merchantId = channel.merchantId;
  const [user] = await ctx.db
    .select()
    .from(merchantUsers)
    .where(eq(merchantUsers.merchantId, merchantId));
  if (!user) throw new Error("seed first");
  userId = user.id;

  const [product] = await ctx.db
    .insert(products)
    .values({ merchantId, title: "PAYTEST product" })
    .returning();
  if (!product) throw new Error("insert failed");
  productId = product.id;
  const [variant] = await ctx.db
    .insert(productVariants)
    .values({
      productId,
      merchantId,
      sku: `PAYTEST-${Date.now()}`,
      price: 500_000n,
      quantityOnHand: 50,
    })
    .returning();
  if (!variant) throw new Error("insert failed");
  variantId = variant.id;
  await ctx.db.insert(stockMovements).values({
    merchantId,
    variantId,
    type: "received",
    quantity: 50,
    reason: "test seed",
  });

  const [customer] = await ctx.db
    .insert(customers)
    .values({ merchantId, displayName: "PAYTEST customer" })
    .returning();
  if (!customer) throw new Error("insert failed");
  customerId = customer.id;
  const [conversation] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      customerId,
      externalThreadId: `paytest-${Date.now()}`,
    })
    .returning();
  if (!conversation) throw new Error("insert failed");
  conversationId = conversation.id;
});

afterAll(async () => {
  if (orderIds.length > 0) {
    const invRows = await ctx.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(inArray(invoices.orderId, orderIds));
    const invIds = invRows.map((r) => r.id);
    if (invIds.length > 0) {
      await ctx.db.delete(payments).where(inArray(payments.invoiceId, invIds));
      await ctx.db.delete(invoices).where(inArray(invoices.id, invIds));
    }
    await ctx.db.delete(orderEvents).where(inArray(orderEvents.orderId, orderIds));
    await ctx.db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
  }
  await ctx.db.delete(stockMovements).where(eq(stockMovements.variantId, variantId));
  if (orderIds.length > 0) await ctx.db.delete(orders).where(inArray(orders.id, orderIds));
  if (eventIds.length > 0)
    await ctx.db.delete(webhookEvents).where(inArray(webhookEvents.id, eventIds));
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

describe("payment engine (mock provider)", () => {
  test("invoice creation: amount == order.total, order → awaiting_payment", async () => {
    const order = await makeOrder(2);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    expect(invoice.amount).toBe(order.total.toString()); // invariant 3
    expect(invoice.status).toBe("pending");
    expect(await orderStatus(order.id)).toBe("awaiting_payment");
    // second call is idempotent — returns the same pending invoice
    const again = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    expect(again.id).toBe(invoice.id);
  });

  test("happy path + double webhook: paid once, replay is a no-op", async () => {
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    const w: PaymentWebhook = {
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_happy_${Date.now()}`,
      amount: BigInt(invoice.amount),
      outcome: "paid",
    };
    await processPaymentWebhookEvent(ctx, await injectWebhook(w));
    expect(await orderStatus(order.id)).toBe("paid");

    // exact same txn delivered again (provider retry)
    await processPaymentWebhookEvent(ctx, await injectWebhook(w));
    const paymentRows = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.providerTxnId, w.providerTxnId));
    expect(paymentRows.length).toBe(1); // invariant 2: one txn, one payment

    // stock sold exactly once
    const sold = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.orderId, order.id));
    expect(sold.filter((m) => m.type === "sold").length).toBe(1);
  });

  test("amount mismatch (partial payment) → flagged, order NOT paid", async () => {
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    const w: PaymentWebhook = {
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_partial_${Date.now()}`,
      amount: BigInt(invoice.amount) - 1000n,
      outcome: "paid",
    };
    await processPaymentWebhookEvent(ctx, await injectWebhook(w));
    expect(await orderStatus(order.id)).toBe("awaiting_payment");
    const [payment] = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.providerTxnId, w.providerTxnId));
    expect(payment?.status).toBe("flagged");
  });

  test("payment after order cancellation → flagged, stays cancelled", async () => {
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    await cancelOrder(ctx, merchantId, order.id, "system", "reservation expired");

    const w: PaymentWebhook = {
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_late_${Date.now()}`,
      amount: BigInt(invoice.amount),
      outcome: "paid",
    };
    await processPaymentWebhookEvent(ctx, await injectWebhook(w));
    expect(await orderStatus(order.id)).toBe("cancelled");
    const [payment] = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.providerTxnId, w.providerTxnId));
    expect(payment?.status).toBe("flagged");
  });

  test("double payment race: two distinct txns → one confirmed, one flagged, sold once", async () => {
    // regression (protected-path review 2026-07-08): two legitimate webhooks with
    // different txn ids racing on one invoice must serialize on the row locks —
    // the loser is flagged for refund, never silently confirmed
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    const mk = (tag: string): PaymentWebhook => ({
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_race_${tag}_${Date.now()}`,
      amount: BigInt(invoice.amount),
      outcome: "paid",
    });
    const [e1, e2] = await Promise.all([injectWebhook(mk("a")), injectWebhook(mk("b"))]);
    await Promise.all([processPaymentWebhookEvent(ctx, e1), processPaymentWebhookEvent(ctx, e2)]);

    expect(await orderStatus(order.id)).toBe("paid");
    const rows = await ctx.db.select().from(payments).where(eq(payments.invoiceId, invoice.id));
    expect(rows.map((r) => r.status).sort()).toEqual(["confirmed", "flagged"]);
    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.orderId, order.id));
    expect(movements.filter((m) => m.type === "sold").length).toBe(1);
  });

  test("webhook after manual mark-paid → flagged, invoice link dead, no double sale", async () => {
    // regression: seller presses "to'lovni qabul qildim" while a payment link is open;
    // the pending invoice is cancelled with the manual paid, a late webhook is flagged
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    await markOrderPaid(ctx, merchantId, order.id, "seller", { manual: true });

    const [invoiceRow] = await ctx.db.select().from(invoices).where(eq(invoices.id, invoice.id));
    expect(invoiceRow?.status).toBe("cancelled");

    const w: PaymentWebhook = {
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_manual_${Date.now()}`,
      amount: BigInt(invoice.amount),
      outcome: "paid",
    };
    await processPaymentWebhookEvent(ctx, await injectWebhook(w));
    expect(await orderStatus(order.id)).toBe("paid");
    const [payment] = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.providerTxnId, w.providerTxnId));
    expect(payment?.status).toBe("flagged");
    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.orderId, order.id));
    expect(movements.filter((m) => m.type === "sold").length).toBe(1);
  });

  test("concurrent invoice creation → both callers get the same pending invoice", async () => {
    // regression: invoices_order_pending_uq closes the check-then-insert race
    const order = await makeOrder(1);
    const [a, b] = await Promise.all([
      createInvoiceForOrder(ctx, merchantId, order.id, userId),
      createInvoiceForOrder(ctx, merchantId, order.id, userId),
    ]);
    expect(a.id).toBe(b.id);
    const pending = await ctx.db.select().from(invoices).where(eq(invoices.orderId, order.id));
    expect(pending.filter((i) => i.status === "pending").length).toBe(1);
  });

  test("tampered signature → event recorded, nothing processed", async () => {
    const order = await makeOrder(1);
    const invoice = await createInvoiceForOrder(ctx, merchantId, order.id, userId);
    const w: PaymentWebhook = {
      providerInvoiceId: invoice.providerInvoiceId,
      providerTxnId: `txn_forged_${Date.now()}`,
      amount: BigInt(invoice.amount),
      outcome: "paid",
    };
    const eventId = await injectWebhook(w, "deadbeef".repeat(8));
    await processPaymentWebhookEvent(ctx, eventId);
    expect(await orderStatus(order.id)).toBe("awaiting_payment");
    const [event] = await ctx.db.select().from(webhookEvents).where(eq(webhookEvents.id, eventId));
    expect(event?.error).toBe("invalid signature");
    const paymentRows = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.providerTxnId, w.providerTxnId));
    expect(paymentRows.length).toBe(0);
  });
});
