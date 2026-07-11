import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppCtx } from "../../context";
import {
  ChannelConfigError,
  ChannelConflictError,
  connectOwnBot,
  disconnectChannel,
  getPairing,
  listChannels,
  startBusinessPairing,
} from "./service";

const botTokenSchema = z.object({
  token: z.string().min(20).max(200),
});

export function registerChannelRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get("/channels", { preHandler: app.authenticate }, async (req) => {
    return listChannels(ctx, req.auth.merchantId);
  });

  app.post("/channels/telegram/bot", { preHandler: app.authenticate }, async (req, reply) => {
    const parsed = botTokenSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });
    try {
      const channel = await connectOwnBot(ctx, req.auth.merchantId, parsed.data.token);
      return reply.code(201).send(channel);
    } catch (err) {
      if (err instanceof ChannelConflictError) {
        return reply.code(409).send({ error: err.message });
      }
      req.log.error(err);
      return reply.code(502).send({ error: "telegram_api_failed" });
    }
  });

  app.delete<{ Params: { id: string } }>(
    "/channels/:id",
    { preHandler: app.authenticate },
    async (req, reply) => {
      const channel = await disconnectChannel(ctx, req.auth.merchantId, req.params.id);
      if (!channel) return reply.code(404).send({ error: "not_found" });
      return channel;
    },
  );

  app.post(
    "/channels/telegram/business/pair",
    { preHandler: app.authenticate },
    async (req, reply) => {
      try {
        const pairing = await startBusinessPairing(ctx, req.auth.merchantId);
        return reply.code(201).send(pairing);
      } catch (err) {
        if (err instanceof ChannelConfigError) {
          return reply.code(503).send({ error: err.message });
        }
        req.log.error(err);
        return reply.code(502).send({ error: "telegram_api_failed" });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    "/channels/telegram/business/pair/:id",
    { preHandler: app.authenticate },
    async (req, reply) => {
      const pairing = await getPairing(ctx, req.auth.merchantId, req.params.id);
      if (!pairing) return reply.code(404).send({ error: "not_found" });
      return pairing;
    },
  );
}
