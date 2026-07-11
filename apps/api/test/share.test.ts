import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  channels,
  conversations,
  customers,
  merchants,
  merchantUsers,
  messages,
  products,
  productVariants,
} from "@savdo/db";
import { newId } from "@savdo/shared";
import { and, eq, inArray } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import {
  CardNotSetError,
  deliverOutboundMessage,
  NotFoundError,
  shareCard,
  shareProducts,
} from "../src/modules/inbox/service";

/**
 * Integration test against the local docker stack (postgres :5433, redis :6380).
 * Covers M6 chat-commerce: shareProducts (photo/text kinds, captions, tenant scoping),
 * the sendPhoto delivery branch, and shareCard.
 */

const THREAD_ID = `share-test-${Date.now()}`;
const PHOTO_KEY = "products/share-test/a.jpg";

let ctx: AppCtx;
let merchantId: string;
let conversationId: string;
let productAId: string; // photo + 2 variants
let productBId: string; // photoless + 1 variant
let foreignMerchantId: string;
let foreignProductId: string;
const suffix = Date.now();

beforeAll(async () => {
  ctx = createContext(loadConfig());

  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!channel) throw new Error("seed data missing — run `bun run db:seed` first");
  merchantId = channel.merchantId;

  const [customer] = await ctx.db
    .insert(customers)
    .values({ merchantId, displayName: "Share Test Mijoz" })
    .returning();
  if (!customer) throw new Error("customer insert failed");

  const [conv] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      customerId: customer.id,
      externalThreadId: THREAD_ID,
    })
    .returning();
  if (!conv) throw new Error("conversation insert failed");
  conversationId = conv.id;

  const [productA] = await ctx.db
    .insert(products)
    .values({
      merchantId,
      title: "Share Test Ko'ylak",
      description: "Yumshoq mato, yozgi model",
      photos: [PHOTO_KEY, "products/share-test/a2.jpg"],
    })
    .returning();
  const [productB] = await ctx.db
    .insert(products)
    .values({ merchantId, title: "Share Test Shim", description: null, photos: [] })
    .returning();
  if (!productA || !productB) throw new Error("product insert failed");
  productAId = productA.id;
  productBId = productB.id;

  await ctx.db.insert(productVariants).values([
    {
      productId: productAId,
      merchantId,
      sku: `SHARE-A-M-${suffix}`,
      attrs: { size: "M" },
      price: 25_000_000n, // 250 000 so'm
    },
    {
      productId: productAId,
      merchantId,
      sku: `SHARE-A-L-${suffix}`,
      attrs: { size: "L" },
      price: 27_000_000n, // 270 000 so'm
    },
    {
      productId: productBId,
      merchantId,
      sku: `SHARE-B-${suffix}`,
      attrs: {},
      price: 18_000_000n,
    },
  ]);

  const [foreign] = await ctx.db
    .insert(merchants)
    .values({ name: "Share Test Foreign" })
    .returning();
  if (!foreign) throw new Error("foreign merchant insert failed");
  foreignMerchantId = foreign.id;
  const [foreignProduct] = await ctx.db
    .insert(products)
    .values({ merchantId: foreignMerchantId, title: "Begona mahsulot" })
    .returning();
  if (!foreignProduct) throw new Error("foreign product insert failed");
  foreignProductId = foreignProduct.id;
});

afterAll(async () => {
  await ctx.db.delete(messages).where(eq(messages.conversationId, conversationId));
  await ctx.db.delete(conversations).where(eq(conversations.id, conversationId));
  await ctx.db.delete(customers).where(eq(customers.displayName, "Share Test Mijoz"));
  await ctx.db
    .delete(productVariants)
    .where(inArray(productVariants.productId, [productAId, productBId]));
  await ctx.db
    .delete(products)
    .where(inArray(products.id, [productAId, productBId, foreignProductId]));
  await ctx.db
    .update(merchants)
    .set({ cardNumber: null, cardHolder: null })
    .where(eq(merchants.id, merchantId));
  await ctx.db.delete(merchants).where(eq(merchants.id, foreignMerchantId));
  await Promise.allSettled([
    ctx.queues.telegramIngest.close(),
    ctx.queues.outbound.close(),
    ctx.queues.payments.close(),
    ctx.pub.quit(),
    ctx.closeDb(),
  ]);
});

async function sellerUserId(): Promise<string> {
  const [row] = await ctx.db
    .select({ id: merchantUsers.id })
    .from(merchantUsers)
    .where(eq(merchantUsers.merchantId, merchantId))
    .limit(1);
  if (!row) throw new Error("seeded merchant user missing");
  return row.id;
}

describe("shareProducts", () => {
  test("shares photo product + photoless product with composed captions", async () => {
    const userId = await sellerUserId();
    const dtos = await shareProducts(ctx, {
      merchantId,
      userId,
      conversationId,
      productIds: [productAId, productBId],
    });

    expect(dtos.length).toBe(2);

    // product A: photo kind, DB stores the raw key, DTO resolves to a public URL
    const [rowA] = await ctx.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.kind, "photo")));
    expect(rowA?.mediaUrl).toBe(PHOTO_KEY);
    expect(rowA?.direction).toBe("outbound");
    expect(rowA?.body).toContain("Share Test Ko'ylak");
    expect(rowA?.body).toContain("250 000 so'm – 270 000 so'm");
    expect(rowA?.body).toContain("• M — 250 000 so'm");
    expect(rowA?.body).toContain("Yumshoq mato");
    expect(dtos[0]?.mediaUrl).toBe(ctx.storage.publicUrl(PHOTO_KEY));

    // product B: text fallback, no media
    const dtoB = dtos[1];
    expect(dtoB?.kind).toBe("text");
    expect(dtoB?.mediaUrl).toBeNull();
    expect(String(dtoB?.body)).toContain("180 000 so'm");

    // conversation bumped
    const [conv] = await ctx.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    expect(conv?.lastMessageAt?.toISOString()).toBe(String(dtoB?.createdAt));
  });

  test("delivery uses sendPhoto with resolved URL for photo kind and sendText otherwise", async () => {
    const sent: { method: string; args: unknown[] }[] = [];
    const fakeCtx: AppCtx = {
      ...ctx,
      messaging: {
        async sendText(...args) {
          sent.push({ method: "sendText", args });
          return { externalMessageId: `tg-text-${sent.length}` };
        },
        async sendPhoto(...args) {
          sent.push({ method: "sendPhoto", args });
          return { externalMessageId: `tg-photo-${sent.length}` };
        },
      },
    };

    const rows = await ctx.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.direction, "outbound")))
      .orderBy(messages.createdAt);
    const photoMsg = rows.find((r) => r.kind === "photo");
    const textMsg = rows.find((r) => r.kind === "text");
    if (!photoMsg || !textMsg) throw new Error("expected outbound photo + text fixtures");

    await deliverOutboundMessage(fakeCtx, photoMsg.id);
    await deliverOutboundMessage(fakeCtx, textMsg.id);

    expect(sent[0]?.method).toBe("sendPhoto");
    expect(sent[0]?.args[1]).toBe(THREAD_ID);
    expect(sent[0]?.args[2]).toBe(ctx.storage.publicUrl(PHOTO_KEY));
    expect(String(sent[0]?.args[3]).length).toBeLessThanOrEqual(1024);
    expect(sent[1]?.method).toBe("sendText");

    // externalMessageId persisted; replay is a no-op
    const [after] = await ctx.db.select().from(messages).where(eq(messages.id, photoMsg.id));
    expect(after?.externalMessageId).toBe("tg-photo-1");
    await deliverOutboundMessage(fakeCtx, photoMsg.id);
    expect(sent.length).toBe(2);
  });

  test("rejects when any product is foreign or unknown — nothing inserted", async () => {
    const userId = await sellerUserId();
    const before = await ctx.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId));

    expect(
      shareProducts(ctx, {
        merchantId,
        userId,
        conversationId,
        productIds: [productAId, foreignProductId],
      }),
    ).rejects.toThrow(NotFoundError);
    expect(
      shareProducts(ctx, { merchantId, userId, conversationId, productIds: [newId()] }),
    ).rejects.toThrow(NotFoundError);

    const after = await ctx.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
    expect(after.length).toBe(before.length);
  });

  test("truncates long captions to 1024 chars", async () => {
    const userId = await sellerUserId();
    const [longProduct] = await ctx.db
      .insert(products)
      .values({ merchantId, title: "Uzun tavsif", description: "x".repeat(2000) })
      .returning();
    if (!longProduct) throw new Error("insert failed");

    try {
      const [dto] = await shareProducts(ctx, {
        merchantId,
        userId,
        conversationId,
        productIds: [longProduct.id],
      });
      const body = String(dto?.body);
      expect(body.length).toBeLessThanOrEqual(1024);
      expect(body.endsWith("…")).toBe(true);
    } finally {
      await ctx.db.delete(products).where(eq(products.id, longProduct.id));
    }
  });
});

describe("shareCard", () => {
  test("rejects when merchant has no card configured", async () => {
    const userId = await sellerUserId();
    expect(shareCard(ctx, { merchantId, userId, conversationId })).rejects.toThrow(CardNotSetError);
  });

  test("sends formatted card message once card is set", async () => {
    const userId = await sellerUserId();
    await ctx.db
      .update(merchants)
      .set({ cardNumber: "8600123456789012", cardHolder: "Test Seller" })
      .where(eq(merchants.id, merchantId));

    const dto = await shareCard(ctx, { merchantId, userId, conversationId });
    expect(dto.kind).toBe("text");
    expect(String(dto.body)).toContain("8600 1234 5678 9012");
    expect(String(dto.body)).toContain("Egasi: Test Seller");

    const [row] = await ctx.db
      .select()
      .from(messages)
      .where(eq(messages.id, String(dto.id)));
    expect(row?.direction).toBe("outbound");
  });
});
