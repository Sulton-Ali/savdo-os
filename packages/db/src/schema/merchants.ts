import { newId } from "@savdo/shared";
import {
  doublePrecision,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { channelStatusEnum, channelTypeEnum, merchantUserRoleEnum } from "./enums";

export const merchants = pgTable("merchants", {
  id: uuid("id").primaryKey().$defaultFn(newId),
  name: text("name").notNull(),
  phone: text("phone"),
  warehouseAddress: text("warehouse_address"),
  warehouseLat: doublePrecision("warehouse_lat"),
  warehouseLng: doublePrecision("warehouse_lng"),
  defaultLocale: text("default_locale").notNull().default("uz"),
  status: text("status", { enum: ["active", "suspended"] })
    .notNull()
    .default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const merchantUsers = pgTable(
  "merchant_users",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    phone: text("phone").notNull(),
    displayName: text("display_name").notNull(),
    role: merchantUserRoleEnum("role").notNull().default("owner"),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("merchant_users_merchant_phone_uq").on(t.merchantId, t.phone),
    index("merchant_users_merchant_idx").on(t.merchantId),
  ],
);

export const channels = pgTable(
  "channels",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    type: channelTypeEnum("type").notNull(),
    externalId: text("external_id").notNull(),
    // provider token encrypted at rest (AES-GCM, key held outside the DB)
    credentialsEncrypted: text("credentials_encrypted"),
    status: channelStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channels_type_external_uq").on(t.type, t.externalId),
    index("channels_merchant_idx").on(t.merchantId),
  ],
);
