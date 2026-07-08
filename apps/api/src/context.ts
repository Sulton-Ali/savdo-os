import { createDb, type Db } from "@savdo/db";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { Config } from "./config";
import type { CourierProvider } from "./integrations/couriers";
import type { MessagingChannel } from "./integrations/messaging";
import { MockPayProvider } from "./integrations/mockpay/adapter";
import { MockYandexProvider } from "./integrations/mockyandex/adapter";
import type { PaymentProvider } from "./integrations/payments";
import { TelegramChannel } from "./integrations/telegram/adapter";
import { createStorage, type Storage } from "./storage";

export const QUEUE_TELEGRAM_INGEST = "telegram-ingest";
export const QUEUE_OUTBOUND = "outbound-messages";
export const QUEUE_PAYMENTS = "payment-webhooks";

/** BullMQ connection options derived from REDIS_URL (bullmq manages its own clients). */
export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    maxRetriesPerRequest: null,
  };
}

export interface AppCtx {
  config: Config;
  db: Db;
  closeDb: () => Promise<void>;
  /** Dedicated publisher connection for realtime events. */
  pub: Redis;
  queues: {
    telegramIngest: Queue;
    outbound: Queue;
    payments: Queue;
  };
  messaging: MessagingChannel;
  storage: Storage;
  /** active payment adapter (ADR-004: swappable; mockpay locally) */
  payments: PaymentProvider;
  /** concrete mock instance — only the mock-checkout routes may touch this */
  mockpay: MockPayProvider;
  /** active courier adapter (mockyandex locally; yandex in production) */
  courier: CourierProvider;
}

export function eventsChannel(merchantId: string): string {
  return `events:${merchantId}`;
}

export interface RealtimeEvent {
  type: "message.new" | "conversation.updated" | "order.updated" | "invoice.updated";
  payload: Record<string, unknown>;
}

export async function publishEvent(
  ctx: AppCtx,
  merchantId: string,
  event: RealtimeEvent,
): Promise<void> {
  await ctx.pub.publish(eventsChannel(merchantId), JSON.stringify(event));
}

export function createContext(config: Config): AppCtx {
  const { db, sql } = createDb(config.DATABASE_URL);
  const pub = new Redis(config.REDIS_URL);
  const connection = redisConnection(config.REDIS_URL);
  const mockpay = new MockPayProvider(config.MOCKPAY_SIGNING_SECRET, config.PUBLIC_API_URL);

  return {
    config,
    db,
    closeDb: async () => {
      await sql.end();
    },
    pub,
    queues: {
      telegramIngest: new Queue(QUEUE_TELEGRAM_INGEST, { connection }),
      outbound: new Queue(QUEUE_OUTBOUND, { connection }),
      payments: new Queue(QUEUE_PAYMENTS, { connection }),
    },
    messaging: new TelegramChannel(config.TELEGRAM_API_BASE),
    storage: createStorage(config),
    payments: mockpay,
    mockpay,
    courier: new MockYandexProvider(config.PUBLIC_API_URL),
  };
}
