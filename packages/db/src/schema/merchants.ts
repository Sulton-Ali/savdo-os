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
import {
  channelPairingStatusEnum,
  channelStatusEnum,
  channelTypeEnum,
  merchantUserRoleEnum,
} from "./enums";

export const merchants = pgTable("merchants", {
  id: uuid("id").primaryKey().$defaultFn(newId),
  name: text("name").notNull(),
  phone: text("phone"),
  warehouseAddress: text("warehouse_address"),
  warehouseLat: doublePrecision("warehouse_lat"),
  warehouseLng: doublePrecision("warehouse_lng"),
  // transfer card the seller shares with customers in chat — intentionally plain text
  cardNumber: text("card_number"),
  cardHolder: text("card_holder"),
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
    // global uniqueness — self-serve registration (M5); one login phone across the platform
    uniqueIndex("merchant_users_phone_uq").on(t.phone),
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
    // per-channel Telegram secret_token; NULL → fall back to TELEGRAM_WEBHOOK_SECRET (mock/legacy)
    webhookSecret: text("webhook_secret"),
    status: channelStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channels_type_external_uq").on(t.type, t.externalId),
    index("channels_merchant_idx").on(t.merchantId),
  ],
);

/** Mode B pairing dance (ADR-007): pending → started → connected | expired (30-min TTL). */
export const channelPairings = pgTable(
  "channel_pairings",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    code: text("code").notNull(),
    status: channelPairingStatusEnum("status").notNull().default("pending"),
    telegramUserId: text("telegram_user_id"),
    channelId: uuid("channel_id").references(() => channels.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channel_pairings_code_uq").on(t.code),
    index("channel_pairings_merchant_idx").on(t.merchantId),
    index("channel_pairings_telegram_user_idx").on(t.telegramUserId),
  ],
);
