import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { channels, conversations } from "@savdo/db";
import { newId } from "@savdo/shared";
import { eq } from "drizzle-orm";
import { Redis } from "ioredis";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext, eventsChannel, type RealtimeEvent } from "../src/context";
import { markConversationRead } from "../src/modules/inbox/service";

/**
 * Integration test against the local docker stack (postgres :5433, redis :6380).
 * Verifies markConversationRead: zeroes the counter, publishes conversation.updated
 * exactly once, repeat calls are no-ops, and foreign merchants cannot clear it.
 */

const THREAD_ID = `read-test-${Date.now()}`;

let ctx: AppCtx;
let sub: Redis;
let merchantId: string;
let conversationId: string;
const received: RealtimeEvent[] = [];

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function unreadCount(): Promise<number | undefined> {
  const [conv] = await ctx.db
    .select({ unreadCount: conversations.unreadCount })
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  return conv?.unreadCount;
}

beforeAll(async () => {
  ctx = createContext(loadConfig());

  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!channel) throw new Error("seed data missing — run `bun run db:seed` first");
  merchantId = channel.merchantId;

  const [conv] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      externalThreadId: THREAD_ID,
      unreadCount: 3,
    })
    .returning({ id: conversations.id });
  if (!conv) throw new Error("failed to insert conversation");
  conversationId = conv.id;

  sub = new Redis(ctx.config.REDIS_URL);
  await sub.subscribe(eventsChannel(merchantId));
  sub.on("message", (_channel, raw) => {
    received.push(JSON.parse(raw) as RealtimeEvent);
  });
});

afterAll(async () => {
  await ctx.db.delete(conversations).where(eq(conversations.id, conversationId));
  await Promise.allSettled([
    sub.quit(),
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.queues.payments.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

describe("markConversationRead", () => {
  test("zeroes unread count and publishes conversation.updated", async () => {
    await markConversationRead(ctx, merchantId, conversationId);

    expect(await unreadCount()).toBe(0);

    await waitFor(() => received.length > 0);
    const events = received.filter(
      (e) => e.type === "conversation.updated" && e.payload.conversationId === conversationId,
    );
    expect(events.length).toBe(1);
    expect(events[0]?.payload.unreadCount).toBe(0);
  });

  test("repeat call is an idempotent no-op — no extra event", async () => {
    const before = received.length;

    await markConversationRead(ctx, merchantId, conversationId);

    expect(await unreadCount()).toBe(0);
    await new Promise((r) => setTimeout(r, 200));
    expect(received.length).toBe(before);
  });

  test("foreign merchant cannot clear another tenant's unread count", async () => {
    await ctx.db
      .update(conversations)
      .set({ unreadCount: 3 })
      .where(eq(conversations.id, conversationId));
    const before = received.length;

    await markConversationRead(ctx, newId(), conversationId);

    expect(await unreadCount()).toBe(3);
    await new Promise((r) => setTimeout(r, 200));
    expect(received.length).toBe(before);
  });
});
