import { newId } from "@savdo/shared";
import { sql } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { customers } from "./customers";
import { conversationStatusEnum, messageDirectionEnum, messageKindEnum } from "./enums";
import { channels, merchants, merchantUsers } from "./merchants";

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channels.id),
    // nullable until the customer is identified / merged
    customerId: uuid("customer_id").references(() => customers.id),
    externalThreadId: text("external_thread_id").notNull(),
    status: conversationStatusEnum("status").notNull().default("open"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    unreadCount: integer("unread_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("conversations_channel_thread_uq").on(t.channelId, t.externalThreadId),
    index("conversations_merchant_last_msg_idx").on(t.merchantId, t.lastMessageAt),
    index("conversations_customer_idx").on(t.customerId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    direction: messageDirectionEnum("direction").notNull(),
    kind: messageKindEnum("kind").notNull().default("text"),
    body: text("body"),
    // object-storage key, not a full URL
    mediaUrl: text("media_url"),
    // provider id — idempotent ingest key, unique per conversation
    externalMessageId: text("external_message_id"),
    sentBy: uuid("sent_by").references(() => merchantUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messages_conversation_external_uq")
      .on(t.conversationId, t.externalMessageId)
      .where(sql`${t.externalMessageId} is not null`),
    index("messages_conversation_created_idx").on(t.conversationId, t.createdAt),
  ],
);
