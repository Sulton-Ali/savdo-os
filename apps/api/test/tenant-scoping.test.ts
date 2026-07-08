import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  channels,
  conversations,
  customers,
  merchants,
  merchantUsers,
  orders,
  products,
} from "@savdo/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";

/**
 * QA invariant 5 (docs/DATA-MODEL.md): no tenant data reachable without a matching
 * merchant_id. A second, empty merchant ("intruder") must see nothing of the demo
 * merchant through any read endpoint, and direct-id access must 404 — not 403, which
 * would leak existence.
 */

let ctx: AppCtx;
let app: FastifyInstance;
let intruderToken: string;
let intruderId: string;
let victimConversationId: string | null = null;
let victimOrderId: string | null = null;
let victimVariantId: string | null = null;

beforeAll(async () => {
  ctx = createContext(loadConfig());
  app = await buildApp(ctx);

  const [victimChannel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!victimChannel) throw new Error("seed the database first");
  const victimId = victimChannel.merchantId;

  // grab some victim resources to probe by direct id
  const [conv] = await ctx.db
    .select()
    .from(conversations)
    .where(eq(conversations.merchantId, victimId))
    .orderBy(desc(conversations.createdAt));
  victimConversationId = conv?.id ?? null;
  const [order] = await ctx.db
    .select()
    .from(orders)
    .where(eq(orders.merchantId, victimId))
    .orderBy(desc(orders.createdAt));
  victimOrderId = order?.id ?? null;
  const [product] = await ctx.db.select().from(products).where(eq(products.merchantId, victimId));
  victimVariantId = product?.id ?? null;

  const [intruder] = await ctx.db
    .insert(merchants)
    .values({ name: "INTRUDER shop (test)", phone: `+99890${Date.now() % 10000000}` })
    .returning();
  if (!intruder) throw new Error("insert failed");
  intruderId = intruder.id;
  const [user] = await ctx.db
    .insert(merchantUsers)
    .values({
      merchantId: intruderId,
      phone: `+99899${Date.now() % 10000000}`,
      displayName: "Intruder",
      passwordHash: await Bun.password.hash("x"),
    })
    .returning();
  if (!user) throw new Error("insert failed");
  intruderToken = app.jwt.sign({ merchantId: intruderId, userId: user.id });
});

afterAll(async () => {
  await ctx.db.delete(customers).where(eq(customers.merchantId, intruderId));
  await ctx.db.delete(merchantUsers).where(eq(merchantUsers.merchantId, intruderId));
  await ctx.db.delete(merchants).where(eq(merchants.id, intruderId));
  await app.close();
  await Promise.allSettled([
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.queues.payments.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

const get = (url: string) =>
  app.inject({ method: "GET", url, headers: { authorization: `Bearer ${intruderToken}` } });

describe("tenant isolation (invariant 5)", () => {
  test("list endpoints return empty for a fresh merchant", async () => {
    for (const url of ["/conversations", "/products", "/orders", "/invoices"]) {
      const res = await get(url);
      expect(res.statusCode).toBe(200);
      expect(res.json<unknown[]>()).toEqual([]);
    }
  });

  test("direct-id access to another merchant's resources is 404", async () => {
    if (victimConversationId) {
      expect((await get(`/conversations/${victimConversationId}/messages`)).statusCode).toBe(404);
      const send = await app.inject({
        method: "POST",
        url: `/conversations/${victimConversationId}/messages`,
        headers: {
          authorization: `Bearer ${intruderToken}`,
          "content-type": "application/json",
        },
        payload: { body: "leak attempt" },
      });
      expect(send.statusCode).toBe(404);
    }
    if (victimOrderId) {
      expect((await get(`/orders/${victimOrderId}`)).statusCode).toBe(404);
      for (const action of ["cancel", "mark-paid", "mark-dispatched", "invoice", "dispatch"]) {
        const res = await app.inject({
          method: "POST",
          url: `/orders/${victimOrderId}/${action}`,
          headers: {
            authorization: `Bearer ${intruderToken}`,
            "content-type": "application/json",
          },
          payload: {},
        });
        expect(res.statusCode).toBe(404);
      }
    }
  });

  test("unauthenticated requests are rejected", async () => {
    for (const url of ["/conversations", "/products", "/orders", "/invoices"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(401);
    }
  });
});
