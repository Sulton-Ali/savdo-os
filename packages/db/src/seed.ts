/**
 * Local/staging seed: one demo merchant, one seller login, sample catalog with stock,
 * two customers. Idempotent — safe to re-run; existing demo merchant short-circuits.
 *
 * Login for the Expo app:  phone +998901234567  ·  password demo1234
 */

import { uzsToTiyin } from "@savdo/shared";
import { eq } from "drizzle-orm";
import { createDb } from "./client";
import {
  channels,
  customers,
  merchants,
  merchantUsers,
  products,
  productVariants,
  stockMovements,
} from "./schema";

const DEMO_PHONE = "+998901234567";

const url = process.env.DATABASE_URL ?? "postgres://savdo:savdo_local@localhost:5433/savdoos";
const { db, sql } = createDb(url);

const existing = await db.select().from(merchants).where(eq(merchants.phone, DEMO_PHONE));
if (existing.length > 0) {
  console.log("Seed: demo merchant already present, nothing to do.");
  await sql.end();
  process.exit(0);
}

await db.transaction(async (tx) => {
  const [merchant] = await tx
    .insert(merchants)
    .values({
      name: "Demo Do'kon",
      phone: DEMO_PHONE,
      warehouseAddress: "Toshkent, Chilonzor tumani, Bunyodkor ko'chasi 12",
      warehouseLat: 41.2856,
      warehouseLng: 69.2034,
      defaultLocale: "uz",
    })
    .returning();
  if (!merchant) throw new Error("merchant insert failed");

  await tx.insert(merchantUsers).values({
    merchantId: merchant.id,
    phone: DEMO_PHONE,
    displayName: "Sultonali (demo)",
    role: "owner",
    passwordHash: await Bun.password.hash("demo1234"),
  });

  await tx.insert(channels).values({
    merchantId: merchant.id,
    type: "telegram_bot",
    externalId: "mock-bot-001",
    status: "active",
  });

  await tx.insert(customers).values([
    { merchantId: merchant.id, phone: "+998935550101", displayName: "Aziza Karimova" },
    { merchantId: merchant.id, displayName: "Bekzod (telegram)" },
  ]);

  const catalog: {
    title: string;
    description: string;
    variants: { sku: string; attrs: Record<string, string>; priceUzs: string; qty: number }[];
  }[] = [
    {
      title: "Ayollar sumkasi",
      description: "Charm ayollar sumkasi, 3 rangda",
      variants: [
        { sku: "BAG-BLK", attrs: { color: "qora" }, priceUzs: "350000", qty: 5 },
        { sku: "BAG-BRN", attrs: { color: "jigarrang" }, priceUzs: "350000", qty: 3 },
      ],
    },
    {
      title: "Erkaklar krossovkasi",
      description: "Yengil sport poyabzal",
      variants: [
        { sku: "SNK-42", attrs: { size: "42" }, priceUzs: "450000", qty: 4 },
        { sku: "SNK-43", attrs: { size: "43" }, priceUzs: "450000", qty: 2 },
      ],
    },
    {
      title: "Atir — Sauvage 100ml",
      description: "Original atir, yopiq quti",
      variants: [{ sku: "PRF-100", attrs: { volume: "100ml" }, priceUzs: "1200000", qty: 6 }],
    },
  ];

  for (const p of catalog) {
    const [product] = await tx
      .insert(products)
      .values({ merchantId: merchant.id, title: p.title, description: p.description })
      .returning();
    if (!product) throw new Error("product insert failed");

    for (const v of p.variants) {
      const [variant] = await tx
        .insert(productVariants)
        .values({
          productId: product.id,
          merchantId: merchant.id,
          sku: v.sku,
          attrs: v.attrs,
          price: uzsToTiyin(v.priceUzs),
          quantityOnHand: v.qty,
          quantityReserved: 0,
        })
        .returning();
      if (!variant) throw new Error("variant insert failed");

      // ledger row backing the materialized quantity (invariant 1)
      await tx.insert(stockMovements).values({
        merchantId: merchant.id,
        variantId: variant.id,
        type: "received",
        quantity: v.qty,
        reason: "seed: initial stock",
        actor: "system",
      });
    }
  }
});

console.log("Seed complete. App login: +998901234567 / demo1234");
await sql.end();
