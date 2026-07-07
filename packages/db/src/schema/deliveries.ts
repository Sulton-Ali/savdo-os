import { newId } from "@savdo/shared";
import {
  bigint,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { deliveryStatusEnum } from "./enums";
import { merchants } from "./merchants";
import { orders } from "./orders";

export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    // 'yandex' (later 'uzum') | 'mockyandex' locally
    provider: text("provider").notNull(),
    // nullable at quote stage; unique once the claim exists
    claimId: text("claim_id"),
    status: deliveryStatusEnum("status").notNull().default("quote"),
    courierFee: bigint("courier_fee", { mode: "bigint" }),
    trackingUrl: text("tracking_url"),
    courierName: text("courier_name"),
    courierPhone: text("courier_phone"),
    rawLastPayload: jsonb("raw_last_payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("deliveries_provider_claim_uq").on(t.provider, t.claimId),
    index("deliveries_order_idx").on(t.orderId),
    index("deliveries_merchant_status_idx").on(t.merchantId, t.status),
  ],
);
