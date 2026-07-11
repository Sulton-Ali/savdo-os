import { MANUAL_PAYMENT_METHODS, ORDER_STATUSES, type OrderStatus } from "@savdo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";
import { StockError } from "../catalog/stock";
import { NotFoundError } from "../inbox/service";
import {
  cancelOrder,
  createDraftOrder,
  getOrder,
  listOrders,
  markOrderPaid,
  markOrderStatus,
} from "./service";

const createSchema = z.object({
  conversationId: z.string().uuid(),
  items: z
    .array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1) }))
    .min(1),
  ttlMinutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60)
    .optional(),
});

const idParam = z.object({ id: z.string().uuid() });

// how the manual payment was received; optional keeps pre-M6 empty-body callers working
const markPaidInput = z.object({ method: z.enum(MANUAL_PAYMENT_METHODS).optional() });

export function registerOrderRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get("/orders", { preHandler: [app.authenticate] }, async (req, reply) => {
    const query = req.query as { status?: string };
    let status: OrderStatus | undefined;
    if (query.status) {
      if (!ORDER_STATUSES.includes(query.status as OrderStatus)) {
        return reply.code(400).send({ error: "invalid_status" });
      }
      status = query.status as OrderStatus;
    }
    return listOrders(ctx, req.auth.merchantId, status);
  });

  app.get("/orders/:id", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await getOrder(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      throw err;
    }
  });

  app.post("/orders", { preHandler: [app.authenticate] }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_request", details: parsed.error.issues });
    }
    try {
      const order = await createDraftOrder(ctx, {
        merchantId: req.auth.merchantId,
        userId: req.auth.userId,
        conversationId: parsed.data.conversationId,
        items: parsed.data.items,
        ...(parsed.data.ttlMinutes !== undefined ? { ttlMinutes: parsed.data.ttlMinutes } : {}),
      });
      return reply.code(201).send(await getOrder(ctx, req.auth.merchantId, order.id));
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: err.message });
      if (err instanceof StockError) return reply.code(422).send({ error: err.message });
      throw err;
    }
  });

  app.post("/orders/:id/cancel", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      await cancelOrder(ctx, req.auth.merchantId, params.data.id, "seller", "cancelled by seller");
      return await getOrder(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      // IllegalOrderTransitionError → already terminal / paid
      return reply.code(409).send({ error: err instanceof Error ? err.message : "conflict" });
    }
  });

  // Manual MVP-mode transitions (no payment/courier integration yet).
  // mark-paid converts reservations to sales — same money-truth path M3 webhooks use.
  app.post("/orders/:id/mark-paid", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = markPaidInput.safeParse(req.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ error: "invalid_request" });
    try {
      await markOrderPaid(ctx, req.auth.merchantId, params.data.id, "seller", {
        manual: true,
        userId: req.auth.userId,
        ...(body.data.method ? { method: body.data.method } : {}),
      });
      return await getOrder(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      return reply.code(409).send({ error: err instanceof Error ? err.message : "conflict" });
    }
  });

  for (const target of ["dispatched", "delivered"] as const) {
    app.post(
      `/orders/:id/mark-${target}`,
      { preHandler: [app.authenticate] },
      async (req, reply) => {
        const params = idParam.safeParse(req.params);
        if (!params.success) return reply.code(400).send({ error: "invalid_id" });
        try {
          await markOrderStatus(ctx, req.auth.merchantId, params.data.id, target, "seller");
          return await getOrder(ctx, req.auth.merchantId, params.data.id);
        } catch (err) {
          if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
          return reply.code(409).send({ error: err instanceof Error ? err.message : "conflict" });
        }
      },
    );
  }
}
