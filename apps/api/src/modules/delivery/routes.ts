import { merchants } from "@savdo/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";
import { MockYandexProvider } from "../../integrations/mockyandex/adapter";
import { NotFoundError } from "../inbox/service";
import { DeliveryError, dispatchOrder, getOrderDelivery, quoteDelivery } from "./service";

const idParam = z.object({ id: z.string().uuid() });
const dispatchInput = z.object({
  simulate: z.enum(["no_courier", "cancel_midway"]).optional(),
});
const settingsInput = z.object({
  warehouseAddress: z.string().min(1).max(300).optional(),
  warehouseLat: z.number().min(-90).max(90).optional(),
  warehouseLng: z.number().min(-180).max(180).optional(),
  // transfer card shared with customers in chat (Humo/Uzcard) — stored as 16 plain digits
  cardNumber: z
    .string()
    .transform((s) => s.replace(/\s/g, ""))
    .pipe(z.string().regex(/^\d{16}$/, "16 digits expected"))
    .optional(),
  cardHolder: z.string().min(1).max(100).optional(),
});

export function registerDeliveryRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post("/orders/:id/delivery/quote", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await quoteDelivery(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      return deliveryErrorReply(reply, err);
    }
  });

  app.post("/orders/:id/dispatch", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = dispatchInput.safeParse(req.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ error: "invalid_request" });
    try {
      return await dispatchOrder(ctx, req.auth.merchantId, params.data.id, {
        ...(body.data.simulate ? { simulate: body.data.simulate } : {}),
      });
    } catch (err) {
      return deliveryErrorReply(reply, err);
    }
  });

  app.get("/orders/:id/delivery", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    return (await getOrderDelivery(ctx, req.auth.merchantId, params.data.id)) ?? { status: null };
  });

  // ── merchant settings (warehouse geo for courier claims) ─────────────────────
  app.get("/merchant/settings", { preHandler: [app.authenticate] }, async (req) => {
    const [m] = await ctx.db.select().from(merchants).where(eq(merchants.id, req.auth.merchantId));
    return {
      name: m?.name,
      warehouseAddress: m?.warehouseAddress ?? null,
      warehouseLat: m?.warehouseLat ?? null,
      warehouseLng: m?.warehouseLng ?? null,
      cardNumber: m?.cardNumber ?? null,
      cardHolder: m?.cardHolder ?? null,
    };
  });

  app.patch("/merchant/settings", { preHandler: [app.authenticate] }, async (req, reply) => {
    const parsed = settingsInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });
    await ctx.db.update(merchants).set(parsed.data).where(eq(merchants.id, req.auth.merchantId));
    return { ok: true };
  });

  // ── mock tracking page (what the customer's tracking link opens) ─────────────
  app.get<{ Params: { claimId: string } }>("/mock-track/:claimId", async (req, reply) => {
    const provider = ctx.courier;
    const claim =
      provider instanceof MockYandexProvider ? provider.peek(req.params.claimId) : undefined;
    if (!claim) return reply.code(404).type("text/html").send("<h1>Claim topilmadi</h1>");
    const steps: Record<string, string> = {
      created: "🕐 Kuryer qidirilmoqda…",
      performer_found: "🚚 Kuryer yo'lda (olib ketishga)",
      pickuped: "📦 Buyurtma kuryerda — sizga yo'lda",
      delivered: "✅ Yetkazildi",
      cancelled: "❌ Bekor qilindi",
      failed: "⚠️ Kuryer topilmadi",
    };
    return reply.type("text/html").send(
      `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
       <meta http-equiv="refresh" content="5"><title>Yetkazish holati</title></head>
       <body style="font-family:sans-serif;max-width:420px;margin:60px auto;text-align:center">
       <h2>🚚 MockYandex Delivery</h2>
       <h1>${steps[claim.status] ?? claim.status}</h1>
       <p style="color:#888">Kuryer: ${claim.courier.name} · ${claim.courier.phone}</p>
       <p style="color:#bbb;font-size:12px">Sahifa har 5 soniyada yangilanadi</p>
       </body></html>`,
    );
  });
}

function deliveryErrorReply(
  reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  err: unknown,
) {
  if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
  if (err instanceof DeliveryError) return reply.code(422).send({ error: err.message });
  throw err;
}
