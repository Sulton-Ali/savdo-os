import { invoices, orders, payments, webhookEvents } from "@savdo/db";
import { newId, toTiyin } from "@savdo/shared";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { type AppCtx, publishEvent } from "../../context";
import type { PaymentWebhook } from "../../integrations/payments";
import { NotFoundError } from "../inbox/service";
import { markOrderPaidInTx, sendCustomerText, transitionOrder } from "../orders/service";

/**
 * ⚠ Money path (protected — AI-AGENT-SDLC §4). Invariants enforced here:
 *  2. an order reaches `paid` only via a verified, previously-unseen provider_txn_id
 *  3. invoices.amount == orders.total at creation; a webhook amount mismatch is
 *     flagged for reconciliation, never auto-paid
 */

export async function createInvoiceForOrder(
  ctx: AppCtx,
  merchantId: string,
  orderId: string,
  userId: string,
) {
  const [order] = await ctx.db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)));
  if (!order) throw new NotFoundError("order not found");
  if (order.status !== "draft" && order.status !== "awaiting_payment") {
    throw new InvoiceStateError(`cannot invoice an order in status ${order.status}`);
  }

  const pendingInvoiceFor = () =>
    ctx.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.orderId, orderId),
          eq(invoices.merchantId, merchantId),
          eq(invoices.status, "pending"),
        ),
      );
  const [existing] = await pendingInvoiceFor();
  if (existing) return serializeInvoice(existing);

  // id generated up front — the provider bakes it into the checkout URL
  const invoiceId = newId();
  const created = await ctx.payments.createInvoice({
    invoiceId,
    amount: order.total,
    description: `SavdoOS buyurtma ${order.id.slice(-8)}`,
  });

  let invoice: typeof invoices.$inferSelect;
  try {
    invoice = await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(invoices)
        .values({
          id: invoiceId,
          merchantId,
          orderId,
          provider: ctx.payments.name,
          providerInvoiceId: created.providerInvoiceId,
          amount: order.total, // invariant 3: equals orders.total at creation
          url: created.url,
          status: "pending",
          // invoice lifetime aligned with the stock-reservation TTL (INTEGRATIONS.md §2)
          expiresAt: order.reservationExpiresAt,
        })
        .returning();
      if (!row) throw new Error("invoice insert failed");
      if (order.status === "draft") {
        await transitionOrder(tx, order, "awaiting_payment", "seller", { userId, invoice: row.id });
      }
      return row;
    });
  } catch (err) {
    // concurrent create lost the invoices_order_pending_uq race — return the winner
    if (errorMentions(err, "invoices_order_pending_uq")) {
      const [winner] = await pendingInvoiceFor();
      if (winner) return serializeInvoice(winner);
    }
    throw err;
  }

  await publishEvent(ctx, merchantId, {
    type: "order.updated",
    payload: { orderId, status: "awaiting_payment" },
  });
  await publishEvent(ctx, merchantId, {
    type: "invoice.updated",
    payload: { invoiceId: invoice.id, status: invoice.status },
  });
  if (order.conversationId) {
    await sendCustomerText(
      ctx,
      merchantId,
      order.conversationId,
      `💳 To'lov havolasi:\n${invoice.url}\n\nTo'lovni amalga oshirsangiz, buyurtmangiz tasdiqlanadi.`,
    );
  }
  return serializeInvoice(invoice);
}

export const mockpayWebhookSchema = z.object({
  provider_invoice_id: z.string(),
  txn_id: z.string(),
  amount: z.string().regex(/^\d+$/),
  outcome: z.enum(["paid", "failed"]),
  signature: z.string(),
});

/** Terminal state of one consumer run; side effects (events, chat) happen post-commit. */
type WebhookOutcome =
  | { kind: "duplicate" }
  | { kind: "rejected" }
  | { kind: "flagged"; merchantId: string; invoiceStatus: string; reason: string }
  | { kind: "paid"; merchantId: string; conversationId: string | null };

/**
 * Webhook consumer (BullMQ). The route has already persisted the raw event and verified
 * the signature; this re-checks everything anyway (defense in depth) and is idempotent:
 * duplicate provider_txn_id → logged no-op.
 *
 * All money writes happen in ONE transaction under the order+invoice row locks
 * (protected-path review 2026-07-08): the txn-id claim commits atomically with the
 * invoice/order effects it guards, so a crash-retry can never mistake a half-applied
 * payment for a duplicate, and two txns racing on one invoice serialize — the loser
 * sees a non-pending invoice and gets flagged instead of double-confirming.
 */
export async function processPaymentWebhookEvent(
  ctx: AppCtx,
  webhookEventId: string,
): Promise<void> {
  const [event] = await ctx.db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, webhookEventId));
  if (!event) throw new Error(`webhook_event ${webhookEventId} not found`);
  if (event.processedAt) return;

  const finish = (error: string | null) =>
    ctx.db
      .update(webhookEvents)
      .set({ processedAt: new Date(), error })
      .where(eq(webhookEvents.id, webhookEventId));

  const parsed = mockpayWebhookSchema.safeParse(event.payload);
  if (!parsed.success) {
    await finish("malformed payload");
    return;
  }
  const w: PaymentWebhook = {
    providerInvoiceId: parsed.data.provider_invoice_id,
    providerTxnId: parsed.data.txn_id,
    amount: toTiyin(parsed.data.amount),
    outcome: parsed.data.outcome,
  };

  if (!ctx.payments.verifySignature(w, parsed.data.signature)) {
    await finish("invalid signature");
    return;
  }

  const [ref] = await ctx.db
    .select({ id: invoices.id, orderId: invoices.orderId })
    .from(invoices)
    .where(
      and(
        eq(invoices.provider, ctx.payments.name),
        eq(invoices.providerInvoiceId, w.providerInvoiceId),
      ),
    );
  if (!ref) {
    await finish(`unknown provider_invoice_id ${w.providerInvoiceId}`);
    return;
  }

  const outcome = await ctx.db.transaction(async (tx): Promise<WebhookOutcome> => {
    // lock order first, then invoice — same order as cancelOrder/markOrderPaid,
    // so concurrent cancel/pay/webhook can't deadlock
    const [order] = await tx.select().from(orders).where(eq(orders.id, ref.orderId)).for("update");
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, ref.id)).for("update");
    if (!invoice) throw new Error(`invoice ${ref.id} not found`);

    // idempotency: previously-seen txn is a logged no-op (invariant 2); the row's
    // existence implies its effects committed, because they share this transaction
    const inserted = await tx
      .insert(payments)
      .values({
        invoiceId: invoice.id,
        providerTxnId: w.providerTxnId,
        amount: w.amount,
        status: "confirmed", // provisional; downgraded to flagged/rejected below
        rawPayload: event.payload,
      })
      .onConflictDoNothing()
      .returning();
    const payment = inserted[0];
    if (!payment) return { kind: "duplicate" };

    if (w.outcome === "failed") {
      await tx.update(payments).set({ status: "rejected" }).where(eq(payments.id, payment.id));
      return { kind: "rejected" };
    }

    const flag = async (reason: string): Promise<WebhookOutcome> => {
      await tx.update(payments).set({ status: "flagged" }).where(eq(payments.id, payment.id));
      return {
        kind: "flagged",
        merchantId: invoice.merchantId,
        invoiceStatus: invoice.status,
        reason,
      };
    };
    // amount must match exactly, in tiyin (partial/over-payment → reconciliation)
    if (w.amount !== invoice.amount) {
      return flag(`amount mismatch: got ${w.amount}, expected ${invoice.amount}`);
    }
    if (invoice.status !== "pending") {
      return flag(`invoice not pending (${invoice.status})`);
    }
    // payment after reservation expiry / order cancellation
    if (!order || (order.status !== "awaiting_payment" && order.status !== "draft")) {
      return flag(`order not payable (${order?.status ?? "missing"})`);
    }

    await tx
      .update(invoices)
      .set({ status: "paid", paidAt: new Date() })
      .where(eq(invoices.id, invoice.id));
    const { conversationId } = await markOrderPaidInTx(tx, order, `webhook:${ctx.payments.name}`, {
      providerTxnId: w.providerTxnId,
      invoiceId: invoice.id,
    });
    return { kind: "paid", merchantId: invoice.merchantId, conversationId };
  });

  switch (outcome.kind) {
    case "duplicate":
    case "rejected":
      await finish(null);
      return;
    case "flagged":
      await publishEvent(ctx, outcome.merchantId, {
        type: "invoice.updated",
        payload: { invoiceId: ref.id, status: outcome.invoiceStatus, flag: outcome.reason },
      });
      await finish(`flagged: ${outcome.reason}`);
      return;
    case "paid":
      await publishEvent(ctx, outcome.merchantId, {
        type: "order.updated",
        payload: { orderId: ref.orderId, status: "paid" },
      });
      await publishEvent(ctx, outcome.merchantId, {
        type: "invoice.updated",
        payload: { invoiceId: ref.id, status: "paid" },
      });
      if (outcome.conversationId) {
        await sendCustomerText(
          ctx,
          outcome.merchantId,
          outcome.conversationId,
          "✅ To'lovingiz qabul qilindi. Rahmat!",
        );
      }
      await finish(null);
      return;
  }
}

/** True if the error (or its cause chain) mentions the given constraint/text. */
function errorMentions(err: unknown, needle: string): boolean {
  let e: unknown = err;
  for (let depth = 0; depth < 5 && e instanceof Error; depth++) {
    if (e.message.includes(needle)) return true;
    e = e.cause;
  }
  return false;
}

/** Reconciliation list: invoices with their live provider status. */
export async function listInvoices(ctx: AppCtx, merchantId: string) {
  const rows = await ctx.db
    .select()
    .from(invoices)
    .where(eq(invoices.merchantId, merchantId))
    .orderBy(desc(invoices.createdAt));
  return rows.map(serializeInvoice);
}

export async function recheckInvoice(ctx: AppCtx, merchantId: string, invoiceId: string) {
  const [invoice] = await ctx.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.merchantId, merchantId)));
  if (!invoice) throw new NotFoundError("invoice not found");
  const providerStatus = await ctx.payments.queryStatus(invoice.providerInvoiceId);
  return { ...serializeInvoice(invoice), providerStatus };
}

export function serializeInvoice(i: typeof invoices.$inferSelect) {
  return {
    id: i.id,
    orderId: i.orderId,
    provider: i.provider,
    providerInvoiceId: i.providerInvoiceId,
    amount: i.amount.toString(),
    url: i.url,
    status: i.status,
    expiresAt: i.expiresAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
  };
}

export class InvoiceStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceStateError";
  }
}
