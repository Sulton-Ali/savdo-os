import { invoices, webhookEvents } from "@savdo/db";
import { toTiyin } from "@savdo/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isMockPayEnabled } from "../../config";
import type { AppCtx } from "../../context";
import type { PaymentWebhook } from "../../integrations/payments";
import { NotFoundError } from "../inbox/service";
import {
  createInvoiceForOrder,
  InvoiceStateError,
  listInvoices,
  mockpayWebhookSchema,
  recheckInvoice,
} from "./service";

const idParam = z.object({ id: z.string().uuid() });

export function registerPaymentRoutes(app: FastifyInstance, ctx: AppCtx): void {
  // MockPay is the only implemented provider; its endpoints (and therefore online
  // invoicing as a whole) must never be reachable in real production — the mock checkout
  // is unauthenticated by design. Manual mark-paid mode is unaffected by this gate.
  // MOCKPAY_ENABLED overrides explicitly (staging: NODE_ENV=production + mock payments).
  const mockPayEnabled = isMockPayEnabled(ctx.config);

  // ── seller-facing ────────────────────────────────────────────────────────────
  app.post("/orders/:id/invoice", { preHandler: [app.authenticate] }, async (req, reply) => {
    if (!mockPayEnabled) return reply.code(503).send({ error: "payment_provider_not_configured" });
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await createInvoiceForOrder(ctx, req.auth.merchantId, params.data.id, req.auth.userId);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      if (err instanceof InvoiceStateError) return reply.code(409).send({ error: err.message });
      throw err;
    }
  });

  app.get("/invoices", { preHandler: [app.authenticate] }, async (req) => {
    return listInvoices(ctx, req.auth.merchantId);
  });

  app.post("/invoices/:id/recheck", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await recheckInvoice(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      throw err;
    }
  });

  // ── provider webhook (persist first, ack fast, process async) ────────────────
  app.post("/webhooks/mockpay", async (req, reply) => {
    if (!mockPayEnabled) return reply.code(404).send({ ok: false });
    const payload = (req.body ?? {}) as Record<string, unknown>;
    const parsed = mockpayWebhookSchema.safeParse(payload);

    // signature verified at the edge for the audit flag; the worker re-verifies
    const signatureValid = parsed.success
      ? ctx.payments.verifySignature(
          {
            providerInvoiceId: parsed.data.provider_invoice_id,
            providerTxnId: parsed.data.txn_id,
            amount: toTiyin(parsed.data.amount),
            outcome: parsed.data.outcome,
          },
          parsed.data.signature,
        )
      : false;

    const [event] = await ctx.db
      .insert(webhookEvents)
      .values({
        source: "mockpay",
        externalId: parsed.success ? parsed.data.txn_id : null,
        payload,
        signatureValid,
      })
      .returning({ id: webhookEvents.id });

    if (!signatureValid) return reply.code(401).send({ ok: false });
    if (event) {
      await ctx.queues.payments.add(
        "webhook",
        { webhookEventId: event.id },
        { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 1000 },
      );
    }
    return { ok: true };
  });

  // ── mock provider's "hosted checkout page" (local dev only) ──────────────────
  app.get<{ Params: { invoiceId: string } }>("/mock-checkout/:invoiceId", async (req, reply) => {
    if (!mockPayEnabled) return reply.code(404).type("text/html").send("<h1>Not found</h1>");
    const [invoice] = await ctx.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, req.params.invoiceId));
    if (!invoice) return reply.code(404).type("text/html").send("<h1>Invoice topilmadi</h1>");
    return reply.type("text/html").send(checkoutHtml(invoice));
  });

  app.post<{ Params: { invoiceId: string }; Body: { outcome?: string } }>(
    "/mock-checkout/:invoiceId/complete",
    async (req, reply) => {
      if (!mockPayEnabled) return reply.code(404).send({ error: "not_found" });
      const [invoice] = await ctx.db
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.invoiceId));
      if (!invoice) return reply.code(404).send({ error: "not_found" });

      const outcome = req.body?.outcome === "failed" ? "failed" : "paid";
      // "wrong_amount" simulates a tampered/partial payment for reconciliation testing
      const amount = req.body?.outcome === "wrong_amount" ? invoice.amount - 1000n : invoice.amount;

      const webhook: PaymentWebhook = {
        providerInvoiceId: invoice.providerInvoiceId,
        providerTxnId: `txn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount,
        outcome: outcome as "paid" | "failed",
      };
      ctx.mockpay.recordOutcome(invoice.providerInvoiceId, webhook.outcome);

      // fire the signed webhook back into our own receiver over real HTTP
      const res = await fetch(`${ctx.config.PUBLIC_API_URL}/webhooks/mockpay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider_invoice_id: webhook.providerInvoiceId,
          txn_id: webhook.providerTxnId,
          amount: webhook.amount.toString(),
          outcome: webhook.outcome,
          signature: ctx.mockpay.sign(webhook),
        }),
      });
      return reply.type("text/html").send(
        `<html><body style="font-family:sans-serif;text-align:center;padding-top:80px">
           <h1>${outcome === "paid" ? "✅ To'lov qabul qilindi" : "❌ To'lov amalga oshmadi"}</h1>
           <p>webhook: ${res.status}</p><p>Bu oynani yopishingiz mumkin.</p></body></html>`,
      );
    },
  );
}

function checkoutHtml(invoice: { id: string; amount: bigint }): string {
  const uzs = (invoice.amount / 100n).toLocaleString("en-US").replace(/,/g, " ");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MockPay Checkout</title></head>
<body style="font-family:sans-serif;max-width:420px;margin:60px auto;text-align:center">
  <h2>🏦 MockPay</h2>
  <p style="color:#666">SavdoOS buyurtmasi uchun to'lov</p>
  <h1>${uzs} UZS</h1>
  <form method="post" action="/mock-checkout/${invoice.id}/complete">
    <button name="outcome" value="paid" style="width:100%;padding:14px;font-size:16px;background:#1a73e8;color:#fff;border:0;border-radius:10px;margin-bottom:8px">To'lash</button>
    <button name="outcome" value="failed" style="width:100%;padding:10px;background:#eee;border:0;border-radius:10px;margin-bottom:8px">Bekor qilish</button>
    <button name="outcome" value="wrong_amount" style="width:100%;padding:10px;background:#fff3e0;border:0;border-radius:10px;color:#b26a00">[test] Noto'g'ri summa yuborish</button>
  </form>
</body></html>`;
}
