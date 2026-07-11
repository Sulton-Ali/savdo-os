import { newId } from "@savdo/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { merchants } from "./merchants";

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    title: text("title").notNull(),
    description: text("description"),
    // array of object-storage keys
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    status: text("status", { enum: ["active", "archived"] })
      .notNull()
      .default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("products_merchant_idx").on(t.merchantId)],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    // denormalized for per-merchant sku uniqueness + tenant scoping
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    sku: text("sku").notNull(),
    attrs: jsonb("attrs").$type<Record<string, string>>().notNull().default({}),
    price: bigint("price", { mode: "bigint" }).notNull(),
    // materialized from stock_movements inside the same transaction —
    // the ledger is the truth, these columns are the fast read (DATA-MODEL.md)
    quantityOnHand: integer("quantity_on_hand").notNull().default(0),
    quantityReserved: integer("quantity_reserved").notNull().default(0),
    status: text("status", { enum: ["active", "archived"] })
      .notNull()
      .default("active"),
    // quantity_on_hand at or below this flags "low stock"; 0 disables the flag
    lowStockThreshold: integer("low_stock_threshold").notNull().default(2),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // partial: archived variants free their SKU for reuse
    uniqueIndex("product_variants_merchant_sku_uq")
      .on(t.merchantId, t.sku)
      .where(sql`${t.status} = 'active'`),
    index("product_variants_product_idx").on(t.productId),
  ],
);
