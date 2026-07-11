import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  channels,
  conversations,
  customers,
  merchants,
  merchantUsers,
  messages,
  orderEvents,
  orderItems,
  orders,
  products,
  productVariants,
  stockMovements,
} from "@savdo/db";
import { eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";
import { type AppCtx, createContext } from "../src/context";
import { cancelOrder, createDraftOrder } from "../src/modules/orders/service";

/**
 * M7 catalog edit/archive + low-stock:
 *  - PATCH product/variant, POST add-variant, DELETE = archive (order_items/
 *    stock_movements FK the variants, so hard delete is impossible)
 *  - archive guards: reserved stock, last active variant
 *  - partial sku uniqueness (archived variants free their sku)
 *  - server-computed lowStock flag
 *  - tenant isolation on every new route
 */

let ctx: AppCtx;
let app: FastifyInstance;
let token: string;
let merchantId: string;
let userId: string;
let customerId: string;
let conversationId: string;
let intruderToken: string;
let intruderId: string;

const ts = Date.now();
const productIds: string[] = [];
const variantIds: string[] = [];
const orderIds: string[] = [];

// product 1: main edit target, variants A + B
let p1: string;
let variantA: string;
let variantB: string;
// product 2: single variant C — last-variant + archive-cascade target
let p2: string;
let variantC: string;
// product 3: photo removal target
let p3: string;

async function insertProduct(title: string, photos: string[] = []) {
  const [row] = await ctx.db.insert(products).values({ merchantId, title, photos }).returning();
  if (!row) throw new Error("insert failed");
  productIds.push(row.id);
  return row.id;
}

async function insertVariant(productId: string, sku: string, price = 100_000n) {
  const [row] = await ctx.db
    .insert(productVariants)
    .values({ productId, merchantId, sku, price })
    .returning();
  if (!row) throw new Error("insert failed");
  variantIds.push(row.id);
  return row.id;
}

beforeAll(async () => {
  ctx = createContext(loadConfig());
  app = await buildApp(ctx);

  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, "mock-bot-001"));
  if (!channel) throw new Error("seed the database first (bun run db:seed)");
  merchantId = channel.merchantId;
  const [user] = await ctx.db
    .select()
    .from(merchantUsers)
    .where(eq(merchantUsers.merchantId, merchantId));
  if (!user) throw new Error("seed the database first (bun run db:seed)");
  userId = user.id;
  token = app.jwt.sign({ merchantId, userId });

  p1 = await insertProduct("TEST M7 edit target (auto-deleted)");
  variantA = await insertVariant(p1, `M7A-${ts}`);
  variantB = await insertVariant(p1, `M7B-${ts}`);
  p2 = await insertProduct("TEST M7 archive target (auto-deleted)");
  variantC = await insertVariant(p2, `M7C-${ts}`);
  p3 = await insertProduct("TEST M7 photo target (auto-deleted)", [
    `products/test/${ts}-k1.jpg`,
    `products/test/${ts}-k2.jpg`,
  ]);

  const [customer] = await ctx.db
    .insert(customers)
    .values({ merchantId, displayName: "TEST M7 customer" })
    .returning();
  if (!customer) throw new Error("insert failed");
  customerId = customer.id;
  const [conversation] = await ctx.db
    .insert(conversations)
    .values({
      merchantId,
      channelId: channel.id,
      customerId,
      externalThreadId: `test-m7-thread-${ts}`,
    })
    .returning();
  if (!conversation) throw new Error("insert failed");
  conversationId = conversation.id;

  const [intruder] = await ctx.db
    .insert(merchants)
    .values({ name: "INTRUDER shop (test)", phone: `+99891${ts % 10000000}` })
    .returning();
  if (!intruder) throw new Error("insert failed");
  intruderId = intruder.id;
  const [intruderUser] = await ctx.db
    .insert(merchantUsers)
    .values({
      merchantId: intruderId,
      phone: `+99892${ts % 10000000}`,
      displayName: "Intruder",
      passwordHash: await Bun.password.hash("x"),
    })
    .returning();
  if (!intruderUser) throw new Error("insert failed");
  intruderToken = app.jwt.sign({ merchantId: intruderId, userId: intruderUser.id });
});

afterAll(async () => {
  if (orderIds.length > 0) {
    await ctx.db.delete(orderEvents).where(inArray(orderEvents.orderId, orderIds));
    await ctx.db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
  }
  if (variantIds.length > 0) {
    await ctx.db.delete(stockMovements).where(inArray(stockMovements.variantId, variantIds));
  }
  if (orderIds.length > 0) await ctx.db.delete(orders).where(inArray(orders.id, orderIds));
  await ctx.db.delete(messages).where(eq(messages.conversationId, conversationId));
  await ctx.db.delete(conversations).where(eq(conversations.id, conversationId));
  await ctx.db.delete(customers).where(eq(customers.id, customerId));
  if (productIds.length > 0) {
    await ctx.db.delete(productVariants).where(inArray(productVariants.productId, productIds));
    await ctx.db.delete(products).where(inArray(products.id, productIds));
  }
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

// content-type only with a body — Fastify 400s an empty JSON body
function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) {
  return app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {}),
  });
}

type ProductDto = {
  id: string;
  title: string;
  description: string | null;
  photos: string[];
  variants: {
    id: string;
    sku: string;
    price: string;
    quantityOnHand: number;
    lowStockThreshold: number;
    lowStock: boolean;
  }[];
};

async function fetchProduct(id: string) {
  const res = await call("GET", "/products");
  expect(res.statusCode).toBe(200);
  return res.json<ProductDto[]>().find((p) => p.id === id);
}

/** invariant 1: net ledger total must equal on_hand + reserved */
async function assertLedgerMatchesMaterialized(vId: string) {
  const [row] = await ctx.db
    .select({
      net: sql<string>`coalesce(sum(
        case
          when type in ('received', 'adjusted') then quantity
          when type = 'sold' then -quantity
          else 0
        end), 0)`,
    })
    .from(stockMovements)
    .where(eq(stockMovements.variantId, vId));
  const [v] = await ctx.db.select().from(productVariants).where(eq(productVariants.id, vId));
  if (!v) throw new Error("variant vanished");
  expect(Number(row?.net)).toBe(v.quantityOnHand + v.quantityReserved);
}

describe("product edit", () => {
  test("PATCH updates title and description, reflected in GET", async () => {
    const res = await call("PATCH", `/products/${p1}`, {
      title: "TEST M7 renamed",
      description: "yangilangan tavsif",
    });
    expect(res.statusCode).toBe(200);
    const product = await fetchProduct(p1);
    expect(product?.title).toBe("TEST M7 renamed");
    expect(product?.description).toBe("yangilangan tavsif");
  });

  test("empty patch is rejected", async () => {
    expect((await call("PATCH", `/products/${p1}`, {})).statusCode).toBe(400);
  });
});

describe("variant edit + low stock", () => {
  test("PATCH price and threshold; lowStock is server-computed", async () => {
    const res = await call("PATCH", `/variants/${variantA}`, {
      price: "250000",
      lowStockThreshold: 5,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ price: string; lowStockThreshold: number; lowStock: boolean }>();
    expect(body.price).toBe("250000");
    expect(body.lowStockThreshold).toBe(5);
    expect(body.lowStock).toBe(true); // onHand 0 <= 5
  });

  test("threshold 0 disables the flag", async () => {
    const res = await call("PATCH", `/variants/${variantA}`, { lowStockThreshold: 0 });
    expect(res.json<{ lowStock: boolean }>().lowStock).toBe(false);
  });

  test("stock above threshold clears the flag", async () => {
    await call("PATCH", `/variants/${variantA}`, { lowStockThreshold: 2 });
    const res = await call("POST", `/variants/${variantA}/stock`, {
      type: "received",
      quantity: 10,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ lowStock: boolean }>().lowStock).toBe(false);
  });

  test("sku conflict with an active variant is 409", async () => {
    const res = await call("PATCH", `/variants/${variantB}`, { sku: `M7A-${ts}` });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe("sku_already_exists");
  });
});

describe("add variant", () => {
  test("POST with initial quantity writes a ledger movement", async () => {
    const res = await call("POST", `/products/${p1}/variants`, {
      sku: `M7D-${ts}`,
      price: "150000",
      initialQuantity: 5,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ id: string; quantityOnHand: number }>();
    expect(body.quantityOnHand).toBe(5);
    variantIds.push(body.id);
    await assertLedgerMatchesMaterialized(body.id);
  });

  test("duplicate sku is 409", async () => {
    const res = await call("POST", `/products/${p1}/variants`, {
      sku: `M7D-${ts}`,
      price: "150000",
    });
    expect(res.statusCode).toBe(409);
  });
});

describe("variant archive", () => {
  test("archive removes it from GET and is idempotent", async () => {
    expect((await call("DELETE", `/variants/${variantB}`)).statusCode).toBe(200);
    const product = await fetchProduct(p1);
    expect(product?.variants.some((v) => v.id === variantB)).toBe(false);
    expect((await call("DELETE", `/variants/${variantB}`)).statusCode).toBe(200);
  });

  test("archived sku is reusable (partial unique index)", async () => {
    const res = await call("POST", `/products/${p1}/variants`, {
      sku: `M7B-${ts}`, // variantB's sku, just archived
      price: "100000",
    });
    expect(res.statusCode).toBe(201);
    variantIds.push(res.json<{ id: string }>().id);
  });

  test("last active variant cannot be archived", async () => {
    const res = await call("DELETE", `/variants/${variantC}`);
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe("last_active_variant");
  });

  test("reserved stock blocks variant and product archive until released", async () => {
    const order = await createDraftOrder(ctx, {
      merchantId,
      userId,
      conversationId,
      items: [{ variantId: variantA, quantity: 2 }],
    });
    orderIds.push(order.id);

    let res = await call("DELETE", `/variants/${variantA}`);
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe("has_reserved_stock");
    res = await call("DELETE", `/products/${p1}`);
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe("has_reserved_stock");

    await cancelOrder(ctx, merchantId, order.id, "seller", "test cleanup");
    expect((await call("DELETE", `/variants/${variantA}`)).statusCode).toBe(200);
    await assertLedgerMatchesMaterialized(variantA);
  });
});

describe("product archive", () => {
  test("archives the product and its variants; draft orders reject them", async () => {
    expect((await call("DELETE", `/products/${p2}`)).statusCode).toBe(200);
    expect(await fetchProduct(p2)).toBeUndefined();

    const [c] = await ctx.db.select().from(productVariants).where(eq(productVariants.id, variantC));
    expect(c?.status).toBe("archived");

    // regression: createDraftOrder must not reserve archived variants
    await expect(
      createDraftOrder(ctx, {
        merchantId,
        userId,
        conversationId,
        items: [{ variantId: variantC, quantity: 1 }],
      }),
    ).rejects.toThrow("not found");

    // idempotent
    expect((await call("DELETE", `/products/${p2}`)).statusCode).toBe(200);
  });

  test("archived product cannot be edited", async () => {
    expect((await call("PATCH", `/products/${p2}`, { title: "zombi" })).statusCode).toBe(404);
    expect(
      (await call("POST", `/products/${p2}/variants`, { sku: `M7X-${ts}`, price: "1" })).statusCode,
    ).toBe(404);
  });
});

describe("photo removal", () => {
  test("removes by index and returns remaining urls", async () => {
    const res = await call("DELETE", `/products/${p3}/photos/0`);
    expect(res.statusCode).toBe(200);
    const body = res.json<{ photos: string[] }>();
    expect(body.photos).toHaveLength(1);
    expect(body.photos[0]).toContain(`${ts}-k2.jpg`);
  });

  test("out-of-range index is 400", async () => {
    const res = await call("DELETE", `/products/${p3}/photos/9`);
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe("invalid_index");
  });
});

describe("tenant isolation on new routes", () => {
  test("intruder gets 404 on every mutation of another merchant's catalog", async () => {
    const intruderCall = (method: "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
      app.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${intruderToken}`,
          ...(payload !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {}),
      });

    expect((await intruderCall("PATCH", `/products/${p1}`, { title: "hack" })).statusCode).toBe(
      404,
    );
    expect((await intruderCall("DELETE", `/products/${p1}`)).statusCode).toBe(404);
    expect((await intruderCall("PATCH", `/variants/${variantA}`, { price: "1" })).statusCode).toBe(
      404,
    );
    expect((await intruderCall("DELETE", `/variants/${variantA}`)).statusCode).toBe(404);
    expect(
      (await intruderCall("POST", `/products/${p1}/variants`, { sku: "HACK", price: "1" }))
        .statusCode,
    ).toBe(404);
    expect((await intruderCall("DELETE", `/products/${p3}/photos/0`)).statusCode).toBe(404);
  });
});
