import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { channels, conversations, customers, messages, webhookEvents } from "@savdo/db";
import { and, eq, inArray } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import { processTelegramWebhookEvent } from "../src/modules/inbox/service";

/**
 * Integration test against the local docker stack (postgres :5433, redis :6380).
 * Verifies the ingest worker's core guarantees: customer/conversation auto-creation
 * and idempotent replay of the same telegram update.
 */

const TEST_CHAT_ID = 987_654_321; // unlikely to collide with simulator sessions

let ctx: AppCtx;

async function insertWebhookEvent(updateId: number, messageId: number, text: string) {
  const [event] = await ctx.db
    .insert(webhookEvents)
    .values({
      source: "telegram",
      externalId: String(updateId),
      headers: { "x-savdo-channel": "mock-bot-001" },
      payload: {
        update_id: updateId,
        message: {
          message_id: messageId,
          from: { id: TEST_CHAT_ID, first_name: "TestUser" },
          chat: { id: TEST_CHAT_ID, type: "private" },
          date: Math.floor(Date.now() / 1000),
          text,
        },
      },
      signatureValid: true,
    })
    .returning({ id: webhookEvents.id });
  if (!event) throw new Error("failed to insert webhook event");
  return event.id;
}

async function cleanup() {
  const convs = await ctx.db
    .select({ id: conversations.id, customerId: conversations.customerId })
    .from(conversations)
    .where(eq(conversations.externalThreadId, String(TEST_CHAT_ID)));
  const convIds = convs.map((c) => c.id);
  if (convIds.length > 0) {
    await ctx.db.delete(messages).where(inArray(messages.conversationId, convIds));
    await ctx.db.delete(conversations).where(inArray(conversations.id, convIds));
    const customerIds = convs.map((c) => c.customerId).filter((id): id is string => id !== null);
    if (customerIds.length > 0) {
      await ctx.db.delete(customers).where(inArray(customers.id, customerIds));
    }
  }
  await ctx.db
    .delete(webhookEvents)
    .where(
      and(eq(webhookEvents.source, "telegram"), inArray(webhookEvents.externalId, ["777001"])),
    );
}

beforeAll(async () => {
  ctx = createContext(loadConfig());
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await Promise.allSettled([
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

describe("telegram ingest", () => {
  test("first message auto-creates customer + conversation; replay is a no-op", async () => {
    const eventId = await insertWebhookEvent(777001, 555001, "Test xabar");

    await processTelegramWebhookEvent(ctx, eventId);

    const [conv] = await ctx.db
      .select()
      .from(conversations)
      .where(eq(conversations.externalThreadId, String(TEST_CHAT_ID)));
    expect(conv).toBeDefined();
    expect(conv?.customerId).not.toBeNull();
    expect(conv?.unreadCount).toBe(1);

    const [channel] = await ctx.db
      .select()
      .from(channels)
      .where(eq(channels.externalId, "mock-bot-001"));
    expect(conv?.merchantId).toBe(channel?.merchantId as string);

    // processed event replayed (e.g. via replay tooling) → no duplicates
    await processTelegramWebhookEvent(ctx, eventId);
    // same update delivered again as a NEW webhook event (provider retry) → also no dup
    const retryEventId = await insertWebhookEvent(777001, 555001, "Test xabar");
    await processTelegramWebhookEvent(ctx, retryEventId);

    const rows = await ctx.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, (conv as { id: string }).id));
    expect(rows.length).toBe(1);

    const [convAfter] = await ctx.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, (conv as { id: string }).id));
    expect(convAfter?.unreadCount).toBe(1);
  });
});
