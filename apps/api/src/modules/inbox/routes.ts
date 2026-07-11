import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";
import {
  CardNotSetError,
  listConversations,
  listMessages,
  markConversationRead,
  NotFoundError,
  sendSellerReply,
  shareCard,
  shareProducts,
} from "./service";

const sendSchema = z.object({ body: z.string().min(1).max(4096) });
const shareProductsSchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(10),
});
const idParam = z.object({ id: z.string().uuid() });

export function registerInboxRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get("/conversations", { preHandler: [app.authenticate] }, async (req) => {
    return listConversations(ctx, req.auth.merchantId);
  });

  app.get("/conversations/:id/messages", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await listMessages(ctx, req.auth.merchantId, params.data.id);
    } catch (err) {
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
      throw err;
    }
  });

  app.post(
    "/conversations/:id/messages",
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const params = idParam.safeParse(req.params);
      const body = sendSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: "invalid_request" });
      }
      try {
        return await sendSellerReply(ctx, {
          merchantId: req.auth.merchantId,
          userId: req.auth.userId,
          conversationId: params.data.id,
          body: body.data.body,
        });
      } catch (err) {
        if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
        throw err;
      }
    },
  );

  app.post(
    "/conversations/:id/share-products",
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const params = idParam.safeParse(req.params);
      const body = shareProductsSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: "invalid_request" });
      }
      try {
        return await shareProducts(ctx, {
          merchantId: req.auth.merchantId,
          userId: req.auth.userId,
          conversationId: params.data.id,
          productIds: body.data.productIds,
        });
      } catch (err) {
        if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
        throw err;
      }
    },
  );

  app.post(
    "/conversations/:id/share-card",
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const params = idParam.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: "invalid_id" });
      try {
        return await shareCard(ctx, {
          merchantId: req.auth.merchantId,
          userId: req.auth.userId,
          conversationId: params.data.id,
        });
      } catch (err) {
        if (err instanceof CardNotSetError) return reply.code(409).send({ error: "card_not_set" });
        if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found" });
        throw err;
      }
    },
  );

  app.post("/conversations/:id/read", { preHandler: [app.authenticate] }, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_id" });
    await markConversationRead(ctx, req.auth.merchantId, params.data.id);
    return { ok: true };
  });
}
