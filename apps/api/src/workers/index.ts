import { Worker } from "bullmq";
import { type AppCtx, QUEUE_OUTBOUND, QUEUE_TELEGRAM_INGEST, redisConnection } from "../context";
import { deliverOutboundMessage, processTelegramWebhookEvent } from "../modules/inbox/service";

/** Starts BullMQ workers in-process (single-node topology, ARCHITECTURE.md). */
export function startWorkers(ctx: AppCtx): Worker[] {
  const connection = redisConnection(ctx.config.REDIS_URL);

  const ingest = new Worker<{ webhookEventId: string }>(
    QUEUE_TELEGRAM_INGEST,
    async (job) => {
      await processTelegramWebhookEvent(ctx, job.data.webhookEventId);
    },
    { connection, concurrency: 4 },
  );

  const outbound = new Worker<{ messageId: string }>(
    QUEUE_OUTBOUND,
    async (job) => {
      await deliverOutboundMessage(ctx, job.data.messageId);
    },
    {
      connection,
      concurrency: 4,
      // Telegram global cap is ~30 msg/s; stay well under it (per-chat pacing is
      // naturally coarse at pilot scale)
      limiter: { max: 20, duration: 1000 },
    },
  );

  for (const w of [ingest, outbound]) {
    w.on("failed", (job, err) => {
      console.error(`[worker:${w.name}] job ${job?.id} failed:`, err.message);
    });
  }
  return [ingest, outbound];
}
