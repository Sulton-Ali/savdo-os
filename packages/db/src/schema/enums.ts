import {
  CHANNEL_PAIRING_STATUSES,
  CHANNEL_STATUSES,
  CHANNEL_TYPES,
  CONVERSATION_STATUSES,
  DELIVERY_STATUSES,
  INVOICE_STATUSES,
  MERCHANT_USER_ROLES,
  MESSAGE_DIRECTIONS,
  MESSAGE_KINDS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  STOCK_MOVEMENT_TYPES,
  WEBHOOK_SOURCES,
} from "@savdo/shared";
import { pgEnum } from "drizzle-orm/pg-core";

// pg enums mirror the closed unions in @savdo/shared — one source of truth for values.
export const channelTypeEnum = pgEnum("channel_type", CHANNEL_TYPES);
export const channelStatusEnum = pgEnum("channel_status", CHANNEL_STATUSES);
export const channelPairingStatusEnum = pgEnum("channel_pairing_status", CHANNEL_PAIRING_STATUSES);
export const merchantUserRoleEnum = pgEnum("merchant_user_role", MERCHANT_USER_ROLES);
export const conversationStatusEnum = pgEnum("conversation_status", CONVERSATION_STATUSES);
export const messageDirectionEnum = pgEnum("message_direction", MESSAGE_DIRECTIONS);
export const messageKindEnum = pgEnum("message_kind", MESSAGE_KINDS);
export const stockMovementTypeEnum = pgEnum("stock_movement_type", STOCK_MOVEMENT_TYPES);
export const orderStatusEnum = pgEnum("order_status", ORDER_STATUSES);
export const invoiceStatusEnum = pgEnum("invoice_status", INVOICE_STATUSES);
export const paymentStatusEnum = pgEnum("payment_status", PAYMENT_STATUSES);
export const deliveryStatusEnum = pgEnum("delivery_status", DELIVERY_STATUSES);
export const webhookSourceEnum = pgEnum("webhook_source", WEBHOOK_SOURCES);
