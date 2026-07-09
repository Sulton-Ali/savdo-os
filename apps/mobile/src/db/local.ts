import * as SQLite from "expo-sqlite";
import type { ConversationDto, MessageDto } from "../api/client";

/**
 * Local-first cache (ADR-002): SQLite mirror of conversations/messages so the inbox
 * opens instantly with last-known state, offline. Server stays authoritative — this
 * layer is written on every successful fetch/WS event, read before network.
 */

const db = SQLite.openDatabaseSync("savdoos.db");

db.execSync(`
  create table if not exists conversations (
    id text primary key,
    customer_name text,
    customer_phone text,
    status text,
    unread_count integer,
    last_message_at text,
    last_message_body text
  );
  create table if not exists messages (
    id text primary key,
    conversation_id text,
    direction text,
    kind text,
    body text,
    media_url text,
    created_at text
  );
  create index if not exists messages_conv_idx on messages(conversation_id, created_at);
`);

export function cacheConversations(items: ConversationDto[]): void {
  db.withTransactionSync(() => {
    for (const c of items) {
      db.runSync(
        `insert or replace into conversations
         (id, customer_name, customer_phone, status, unread_count, last_message_at, last_message_body)
         values (?, ?, ?, ?, ?, ?, ?)`,
        [
          c.id,
          c.customerName,
          c.customerPhone,
          c.status,
          c.unreadCount,
          c.lastMessageAt,
          c.lastMessageBody,
        ],
      );
    }
  });
}

export function readConversations(): ConversationDto[] {
  const rows = db.getAllSync<{
    id: string;
    customer_name: string;
    customer_phone: string | null;
    status: string;
    unread_count: number;
    last_message_at: string | null;
    last_message_body: string | null;
  }>("select * from conversations order by last_message_at desc");
  return rows.map((r) => ({
    id: r.id,
    customerId: null,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    status: r.status,
    unreadCount: r.unread_count,
    lastMessageAt: r.last_message_at,
    lastMessageBody: r.last_message_body,
  }));
}

/** Optimistic read-state: zero the cached badge before the server round-trip lands. */
export function clearUnreadLocal(conversationId: string): void {
  db.runSync("update conversations set unread_count = 0 where id = ?", [conversationId]);
}

export function cacheMessages(items: MessageDto[]): void {
  db.withTransactionSync(() => {
    for (const m of items) {
      db.runSync(
        `insert or replace into messages
         (id, conversation_id, direction, kind, body, media_url, created_at)
         values (?, ?, ?, ?, ?, ?, ?)`,
        [m.id, m.conversationId, m.direction, m.kind, m.body, m.mediaUrl, m.createdAt],
      );
    }
  });
}

export function readMessages(conversationId: string): MessageDto[] {
  const rows = db.getAllSync<{
    id: string;
    conversation_id: string;
    direction: "inbound" | "outbound";
    kind: string;
    body: string | null;
    media_url: string | null;
    created_at: string;
  }>("select * from messages where conversation_id = ? order by created_at", [conversationId]);
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    direction: r.direction,
    kind: r.kind,
    body: r.body,
    mediaUrl: r.media_url,
    createdAt: r.created_at,
  }));
}
