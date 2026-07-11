import { channels, webhookEvents } from "@savdo/db";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type AppCtx, QUEUE_TELEGRAM_INGEST } from "../context";
import { timingSafeEqualString } from "../crypto/credentials";

/**
 * Telegram webhook receiver (ARCHITECTURE.md §4.1): verify secret header, persist the raw
 * payload FIRST, enqueue, ack. Processing happens in the telegram-ingest worker.
 *
 * Paths:
 * - `/webhooks/telegram/platform` — Mode B platform bot (pairing + business_message)
 * - `/webhooks/telegram/:channelExternalId` — Mode A per-bot webhook (bot id)
 *
 * Secret verification (ADR-007): per-channel `channels.webhook_secret` with constant-time
 * compare; global `TELEGRAM_WEBHOOK_SECRET` only as fallback for NULL-secret (mock/legacy)
 * channels. Platform path uses `PLATFORM_TELEGRAM_WEBHOOK_SECRET`.
 */
export function registerWebhookRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post("/webhooks/telegram/platform", async (req, reply) => {
    const header = req.headers["x-telegram-bot-api-secret-token"];
    const expected = ctx.config.PLATFORM_TELEGRAM_WEBHOOK_SECRET;
    const signatureValid =
      typeof header === "string" && expected.length > 0 && timingSafeEqualString(header, expected);

    return persistAndEnqueue(ctx, reply, {
      channelKey: "platform",
      payload: (req.body ?? {}) as Record<string, unknown>,
      signatureValid,
    });
  });

  app.post<{ Params: { channelExternalId: string } }>(
    "/webhooks/telegram/:channelExternalId",
    async (req, reply) => {
      const channelExternalId = req.params.channelExternalId;
      // reserved path — handled above; Fastify won't double-match but belt-and-braces
      if (channelExternalId === "platform") {
        return reply.code(404).send({ ok: false });
      }

      const header = req.headers["x-telegram-bot-api-secret-token"];
      const [channel] = await ctx.db
        .select({ webhookSecret: channels.webhookSecret })
        .from(channels)
        .where(and(eq(channels.externalId, channelExternalId), eq(channels.status, "active")));

      let signatureValid = false;
      if (typeof header === "string") {
        if (channel?.webhookSecret) {
          signatureValid = timingSafeEqualString(header, channel.webhookSecret);
        } else {
          // legacy/mock: no per-channel secret stored
          signatureValid = timingSafeEqualString(header, ctx.config.TELEGRAM_WEBHOOK_SECRET);
        }
      }

      return persistAndEnqueue(ctx, reply, {
        channelKey: channelExternalId,
        payload: (req.body ?? {}) as Record<string, unknown>,
        signatureValid,
      });
    },
  );
}

async function persistAndEnqueue(
  ctx: AppCtx,
  reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  args: {
    channelKey: string;
    payload: Record<string, unknown>;
    signatureValid: boolean;
  },
) {
  const updateId =
    typeof args.payload.update_id === "number" ? String(args.payload.update_id) : null;

  const [event] = await ctx.db
    .insert(webhookEvents)
    .values({
      source: "telegram",
      externalId: updateId,
      headers: { "x-savdo-channel": args.channelKey },
      payload: args.payload,
      signatureValid: args.signatureValid,
    })
    .returning({ id: webhookEvents.id });

  if (!args.signatureValid) {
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
}
