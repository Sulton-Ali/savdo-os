/** Shared closed enums mirrored by packages/db pg enums — keep the two in sync via tests. */

export const CHANNEL_TYPES = ["telegram_bot", "telegram_business", "instagram"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const CHANNEL_STATUSES = ["active", "disconnected", "error"] as const;
export type ChannelStatus = (typeof CHANNEL_STATUSES)[number];

/** Mode B Telegram Business pairing state machine (ADR-007). */
export const CHANNEL_PAIRING_STATUSES = ["pending", "started", "connected", "expired"] as const;
export type ChannelPairingStatus = (typeof CHANNEL_PAIRING_STATUSES)[number];

export const MESSAGE_DIRECTIONS = ["inbound", "outbound"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_KINDS = ["text", "photo", "location", "system"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const CONVERSATION_STATUSES = ["open", "archived"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const STOCK_MOVEMENT_TYPES = [
  "received",
  "reserved",
  "released",
  "sold",
  "adjusted",
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const INVOICE_STATUSES = ["pending", "paid", "expired", "cancelled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_STATUSES = ["confirmed", "rejected", "flagged"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const DELIVERY_STATUSES = [
  "quote",
  "created",
  "performer_found",
  "pickuped",
  "delivered",
  "cancelled",
  "failed",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const WEBHOOK_SOURCES = [
  "telegram",
  "payme",
  "click",
  "mockpay",
  "yandex",
  "instagram",
] as const;
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number];

/** How a manually confirmed payment was received (stored in order_events.payload.method). */
export const MANUAL_PAYMENT_METHODS = ["cash", "card_transfer", "other"] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const MERCHANT_USER_ROLES = ["owner", "operator"] as const;
export type MerchantUserRole = (typeof MERCHANT_USER_ROLES)[number];
