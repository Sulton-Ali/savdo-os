import { Queue, Worker } from "bullmq";
import {
  type AppCtx,
  QUEUE_OUTBOUND,
  QUEUE_PAYMENTS,
  QUEUE_TELEGRAM_INGEST,
  redisConnection,
} from "../context";
import { pollActiveDeliveries } from "../modules/delivery/service";
import { deliverOutboundMessage, processTelegramWebhookEvent } from "../modules/inbox/service";
import { releaseExpiredReservations } from "../modules/orders/service";
import { processPaymentWebhookEvent } from "../modules/payments/service";

const QUEUE_HOUSEKEEPING = "housekeeping";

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

  const paymentWebhooks = new Worker<{ webhookEventId: string }>(
    QUEUE_PAYMENTS,
    async (job) => {
      await processPaymentWebhookEvent(ctx, job.data.webhookEventId);
    },
    { connection, concurrency: 2 },
  );

  // reservation-expiry sweep every 60s (ROADMAP Phase 2: auto-release unpaid holds)
  // + delivery claim polling every 8s (INTEGRATIONS.md §3: poll the claims journal)
  const housekeepingQueue = new Queue(QUEUE_HOUSEKEEPING, { connection });
  void housekeepingQueue.upsertJobScheduler("reservation-expiry", { every: 60_000 });
  void housekeepingQueue.upsertJobScheduler("delivery-poll", { every: 8_000 });
  const housekeeping = new Worker(
    QUEUE_HOUSEKEEPING,
    async (job) => {
      if (job.name === "delivery-poll") await pollActiveDeliveries(ctx);
      else await releaseExpiredReservations(ctx);
    },
    { connection },
  );

  const workers = [ingest, outbound, paymentWebhooks, housekeeping];
  for (const w of workers) {
    w.on("failed", (job, err) => {
      console.error(`[worker:${w.name}] job ${job?.id} failed:`, err.message);
    });
  }
  return workers;
}
