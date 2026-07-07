import { newId } from "@savdo/shared";
import { sql } from "drizzle-orm";
import { bigint, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { productVariants } from "./catalog";
import { customerAddresses, customers } from "./customers";
import { orderStatusEnum, stockMovementTypeEnum } from "./enums";
import { merchants } from "./merchants";
import { conversations } from "./messaging";

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    // the conversation where the order was born
    conversationId: uuid("conversation_id").references(() => conversations.id),
    status: orderStatusEnum("status").notNull().default("draft"),
    subtotal: bigint("subtotal", { mode: "bigint" }).notNull().default(sql`0`),
    deliveryFee: bigint("delivery_fee", { mode: "bigint" }).notNull().default(sql`0`),
    total: bigint("total", { mode: "bigint" }).notNull().default(sql`0`),
    deliveryAddressId: uuid("delivery_address_id").references(() => customerAddresses.id),
    // TTL for auto-release of reserved stock
    reservationExpiresAt: timestamp("reservation_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("orders_merchant_status_idx").on(t.merchantId, t.status),
    index("orders_customer_idx").on(t.customerId),
    index("orders_reservation_expiry_idx").on(t.reservationExpiresAt),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    // snapshots — later catalog edits never mutate historical orders
    titleSnapshot: text("title_snapshot").notNull(),
    attrsSnapshot: jsonb("attrs_snapshot").$type<Record<string, string>>().notNull().default({}),
    unitPriceSnapshot: bigint("unit_price_snapshot", { mode: "bigint" }).notNull(),
    quantity: integer("quantity").notNull(),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    fromStatus: orderStatusEnum("from_status"),
    toStatus: orderStatusEnum("to_status").notNull(),
    // 'seller' | 'system' | 'webhook:mockpay' | ...
    actor: text("actor").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.createdAt)],
);

/**
 * Append-only stock ledger. Signed-quantity convention:
 * received/released/adjusted-up are positive against on-hand; reserved moves on-hand → reserved;
 * sold consumes reserved. The materialized quantity columns on product_variants are updated
 * in the same transaction as the ledger insert — never independently.
 */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    type: stockMovementTypeEnum("type").notNull(),
    quantity: integer("quantity").notNull(),
    orderId: uuid("order_id").references(() => orders.id),
    reason: text("reason"),
    actor: text("actor"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stock_movements_variant_idx").on(t.variantId, t.createdAt),
    index("stock_movements_order_idx").on(t.orderId),
  ],
);
