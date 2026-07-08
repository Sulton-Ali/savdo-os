import { newId } from "@savdo/shared";
import { sql } from "drizzle-orm";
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
import { invoiceStatusEnum, paymentStatusEnum } from "./enums";
import { merchants } from "./merchants";
import { orders } from "./orders";

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    // 'payme' | 'click' | 'aggregator:<name>' | 'mockpay'
    provider: text("provider").notNull(),
    providerInvoiceId: text("provider_invoice_id").notNull(),
    // must equal orders.total at creation (QA invariant 3)
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    url: text("url").notNull(),
    status: invoiceStatusEnum("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("invoices_provider_invoice_uq").on(t.provider, t.providerInvoiceId),
    // at most one open payment link per order — concurrent creates race on this
    uniqueIndex("invoices_order_pending_uq").on(t.orderId).where(sql`${t.status} = 'pending'`),
    index("invoices_order_idx").on(t.orderId),
    index("invoices_merchant_status_idx").on(t.merchantId, t.status),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    // idempotency key — an order reaches `paid` only via a previously-unseen txn id (QA invariant 2)
    providerTxnId: text("provider_txn_id").notNull(),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    status: paymentStatusEnum("status").notNull(),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payments_provider_txn_uq").on(t.providerTxnId),
    index("payments_invoice_idx").on(t.invoiceId),
  ],
);
