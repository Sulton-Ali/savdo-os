import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { channelPairings, channels, merchants, merchantUsers, webhookEvents } from "@savdo/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import { processTelegramWebhookEvent } from "../src/modules/inbox/service";

/**
 * M5 self-serve onboarding: register → Mode A bot connect → per-channel webhook secret;
 * Mode B pairing via platform webhook.
 * Spawns telegram-mock on a dedicated port so CI does not need the default :3010 stub.
 */

const MOCK_PORT = 3019;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const PHONE = `+99890${String(Date.now()).slice(-7)}`;
const BOT_ID = String(500_000 + (Date.now() % 400_000));
const BOT_TOKEN = `${BOT_ID}:AA-test-token-${Date.now()}`;
const PLATFORM_TOKEN = "999:platform-mock-token";
const PLATFORM_SECRET = "test-platform-webhook-secret";

let ctx: AppCtx;
let app: FastifyInstance;
let mockProc: ReturnType<typeof Bun.spawn> | null = null;
let authToken = "";
let connectedBotId = "";
let channelWebhookSecret = "";

async function waitForMock(ms = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const r = await fetch(`${MOCK_BASE}/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await Bun.sleep(100);
  }
  throw new Error("telegram-mock did not become healthy");
}

async function drainTelegramWebhooks(limit = 10): Promise<void> {
  const pending = await ctx.db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.source, "telegram"))
    .orderBy(desc(webhookEvents.createdAt))
    .limit(limit);
  for (const ev of pending) {
    if (!ev.processedAt && ev.signatureValid) {
      await processTelegramWebhookEvent(ctx, ev.id);
    }
  }
}

async function cleanup(): Promise<void> {
  const { conversations, customers, messages } = await import("@savdo/db");
  const { inArray } = await import("drizzle-orm");
  const users = await ctx.db.select().from(merchantUsers).where(eq(merchantUsers.phone, PHONE));
  for (const u of users) {
    const convs = await ctx.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.merchantId, u.merchantId));
    const convIds = convs.map((c) => c.id);
    if (convIds.length > 0) {
      await ctx.db.delete(messages).where(inArray(messages.conversationId, convIds));
      await ctx.db.delete(conversations).where(inArray(conversations.id, convIds));
    }
    await ctx.db.delete(customers).where(eq(customers.merchantId, u.merchantId));
    await ctx.db.delete(channelPairings).where(eq(channelPairings.merchantId, u.merchantId));
    await ctx.db.delete(channels).where(eq(channels.merchantId, u.merchantId));
    await ctx.db.delete(merchantUsers).where(eq(merchantUsers.id, u.id));
    await ctx.db.delete(merchants).where(eq(merchants.id, u.merchantId));
  }
  // orphan Mode A bots from prior failed cleanups
  await ctx.db.delete(channels).where(eq(channels.externalId, BOT_ID));
}

beforeAll(async () => {
  mockProc = Bun.spawn(["bun", "run", "src/mock-server.ts"], {
    cwd: `${import.meta.dir}/../../../tools/simulator`,
    env: { ...process.env, TELEGRAM_MOCK_PORT: String(MOCK_PORT) },
    stdout: "ignore",
    stderr: "ignore",
  });
  await waitForMock();

  ctx = createContext(
    loadConfig({
      ...process.env,
      TELEGRAM_API_BASE: MOCK_BASE,
      PLATFORM_TELEGRAM_BOT_TOKEN: PLATFORM_TOKEN,
      PLATFORM_TELEGRAM_WEBHOOK_SECRET: PLATFORM_SECRET,
      PUBLIC_API_URL: "http://localhost:3100",
    }),
  );
  app = await buildApp(ctx);
  await ctx.pub.del("ratelimit:register:127.0.0.1");
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await app.close();
  await Promise.allSettled([
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.queues.payments.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
  mockProc?.kill();
});

describe("M5 onboarding", () => {
  test("POST /auth/register creates merchant + issues JWT", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/auth/register",
      remoteAddress: `10.66.${Date.now() % 250}.${Date.now() % 250}`,
      payload: { phone: PHONE, password: "secret12", shopName: "Test Do'kon" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { token: string; user: { merchantId: string } };
    expect(body.token.length).toBeGreaterThan(20);
    authToken = body.token;

    const again = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { phone: PHONE, password: "secret12", shopName: "Dup" },
    });
    expect(again.statusCode).toBe(409);
  });

  test("Mode A: connect own bot + per-channel webhook secret", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/channels/telegram/bot",
      headers: { authorization: `Bearer ${authToken}` },
      payload: { token: BOT_TOKEN },
    });
    expect(res.statusCode).toBe(201);
    const ch = res.json() as { id: string; externalId: string; type: string; status: string };
    expect(ch.type).toBe("telegram_bot");
    expect(ch.status).toBe("active");
    connectedBotId = ch.externalId;

    const [row] = await ctx.db.select().from(channels).where(eq(channels.id, ch.id));
    expect(row?.webhookSecret).toBeTruthy();
    expect(row?.credentialsEncrypted?.startsWith("v1.")).toBe(true);
    channelWebhookSecret = row!.webhookSecret!;

    const bad = await app.inject({
      method: "POST",
      url: `/webhooks/telegram/${connectedBotId}`,
      headers: { "x-telegram-bot-api-secret-token": "wrong-secret" },
      payload: {
        update_id: 900001,
        message: {
          message_id: 1,
          chat: { id: 1, type: "private" },
          date: 1,
          text: "x",
        },
      },
    });
    expect(bad.statusCode).toBe(401);

    const good = await app.inject({
      method: "POST",
      url: `/webhooks/telegram/${connectedBotId}`,
      headers: { "x-telegram-bot-api-secret-token": channelWebhookSecret },
      payload: {
        update_id: 900002,
        message: {
          message_id: 2,
          from: { id: 555, first_name: "Mijoz" },
          chat: { id: 555, type: "private" },
          date: Math.floor(Date.now() / 1000),
          text: "Salom from Mode A",
        },
      },
    });
    expect(good.statusCode).toBe(200);
  });

  test("Mode B: pairing start → /start → business_connection", async () => {
    const start = await app.inject({
      method: "POST",
      url: "/channels/telegram/business/pair",
      headers: { authorization: `Bearer ${authToken}` },
    });
    expect(start.statusCode).toBe(201);
    const pairing = start.json() as { id: string; code: string; deepLink: string; status: string };
    expect(pairing.status).toBe("pending");
    expect(pairing.deepLink).toContain("start=");

    const sellerTgId = 777001;
    const startWh = await app.inject({
      method: "POST",
      url: "/webhooks/telegram/platform",
      headers: { "x-telegram-bot-api-secret-token": PLATFORM_SECRET },
      payload: {
        update_id: 900010,
        message: {
          message_id: 10,
          from: { id: sellerTgId, first_name: "Seller" },
          chat: { id: sellerTgId, type: "private" },
          date: Math.floor(Date.now() / 1000),
          text: `/start ${pairing.code}`,
        },
      },
    });
    expect(startWh.statusCode).toBe(200);
    await drainTelegramWebhooks();

    const mid = await app.inject({
      method: "GET",
      url: `/channels/telegram/business/pair/${pairing.id}`,
      headers: { authorization: `Bearer ${authToken}` },
    });
    expect(mid.json()).toMatchObject({ status: "started" });

    const connId = `biz-conn-${Date.now()}`;
    const bcWh = await app.inject({
      method: "POST",
      url: "/webhooks/telegram/platform",
      headers: { "x-telegram-bot-api-secret-token": PLATFORM_SECRET },
      payload: {
        update_id: 900011,
        business_connection: {
          id: connId,
          user: { id: sellerTgId, first_name: "Seller" },
          user_chat_id: sellerTgId,
          date: Math.floor(Date.now() / 1000),
          is_enabled: true,
        },
      },
    });
    expect(bcWh.statusCode).toBe(200);
    await drainTelegramWebhooks();

    const done = await app.inject({
      method: "GET",
      url: `/channels/telegram/business/pair/${pairing.id}`,
      headers: { authorization: `Bearer ${authToken}` },
    });
    expect(done.json()).toMatchObject({ status: "connected" });

    const list = await app.inject({
      method: "GET",
      url: "/channels",
      headers: { authorization: `Bearer ${authToken}` },
    });
    const rows = list.json() as { type: string; externalId: string; status: string }[];
    expect(rows.some((r) => r.type === "telegram_business" && r.externalId === connId)).toBe(true);
  });
});
