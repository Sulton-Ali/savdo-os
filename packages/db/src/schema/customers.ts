import { newId } from "@savdo/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { merchants } from "./merchants";

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    // customer identity is per-merchant — no cross-merchant identity (DATA-MODEL.md)
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    phone: text("phone"),
    displayName: text("display_name"),
    lifetimeValue: bigint("lifetime_value", { mode: "bigint" }).notNull().default(sql`0`),
    ordersCount: integer("orders_count").notNull().default(0),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("customers_merchant_phone_uq")
      .on(t.merchantId, t.phone)
      .where(sql`${t.phone} is not null`),
    index("customers_merchant_idx").on(t.merchantId),
  ],
);

export const customerAddresses = pgTable(
  "customer_addresses",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    label: text("label"),
    addressText: text("address_text"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    entrance: text("entrance"),
    floor: text("floor"),
    apartment: text("apartment"),
    comment: text("comment"),
    isDefault: boolean("is_default").notNull().default(false),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("customer_addresses_customer_idx").on(t.customerId)],
);
