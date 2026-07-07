import { newId } from "@savdo/shared";
import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { webhookSourceEnum } from "./enums";

/**
 * Global inbound-webhook audit: every inbound webhook is stored BEFORE processing
 * (ARCHITECTURE.md §4.1). Replay tooling reads from here; `processed_at`/`error`
 * track worker outcomes and feed the dead-letter view.
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    source: webhookSourceEnum("source").notNull(),
    // provider-side id (telegram update_id, provider txn/claim id) for idempotency checks
    externalId: text("external_id"),
    headers: jsonb("headers").$type<Record<string, string>>(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    signatureValid: boolean("signature_valid").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("webhook_events_source_external_idx").on(t.source, t.externalId),
    index("webhook_events_unprocessed_idx").on(t.processedAt, t.createdAt),
  ],
);
