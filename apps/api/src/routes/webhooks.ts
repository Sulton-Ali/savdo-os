import { webhookEvents } from "@savdo/db";
import type { FastifyInstance } from "fastify";
import { type AppCtx, QUEUE_TELEGRAM_INGEST } from "../context";

/**
 * Telegram webhook receiver (ARCHITECTURE.md §4.1): verify secret header, persist the raw
 * payload FIRST, enqueue, ack. Processing happens in the telegram-ingest worker.
 * Path carries the channel external id: /webhooks/telegram/:channelExternalId
 * (webhook URLs are registered per bot, so the path identifies the channel).
 */
export function registerWebhookRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post<{ Params: { channelExternalId: string } }>(
    "/webhooks/telegram/:channelExternalId",
    async (req, reply) => {
      const secret = req.headers["x-telegram-bot-api-secret-token"];
      const signatureValid = secret === ctx.config.TELEGRAM_WEBHOOK_SECRET;

      const payload = (req.body ?? {}) as Record<string, unknown>;
      const updateId = typeof payload.update_id === "number" ? String(payload.update_id) : null;

      const [event] = await ctx.db
        .insert(webhookEvents)
        .values({
          source: "telegram",
          externalId: updateId,
          headers: { "x-savdo-channel": req.params.channelExternalId },
          payload,
          signatureValid,
        })
        .returning({ id: webhookEvents.id });

      if (!signatureValid) {
        // stored for audit, never processed
        return reply.code(401).send({ ok: false });
      }
      if (event) {
        await ctx.queues.telegramIngest.add(
          "update",
          { webhookEventId: event.id },
          {
            attempts: 5,
            backoff: { type: "exponential", delay: 2000 },
            removeOnComplete: 1000,
            removeOnFail: false,
          },
        );
      }
      return { ok: true };
    },
  );
}
