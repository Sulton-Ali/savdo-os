import { channelPairings, channels } from "@savdo/db";
import { and, eq, ne } from "drizzle-orm";
import type { AppCtx } from "../../context";
import {
  decryptCredential,
  encryptCredential,
  randomPairingCode,
  randomWebhookSecret,
} from "../../crypto/credentials";
import type { TelegramChannel } from "../../integrations/telegram/adapter";

const PAIRING_TTL_MS = 30 * 60 * 1000;

export class ChannelConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelConflictError";
  }
}

export class ChannelConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelConfigError";
  }
}

export class PairingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairingError";
  }
}

function telegram(ctx: AppCtx): TelegramChannel {
  return ctx.messaging as TelegramChannel;
}

function serializeChannel(row: typeof channels.$inferSelect) {
  return {
    id: row.id,
    type: row.type,
    externalId: row.externalId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listChannels(ctx: AppCtx, merchantId: string) {
  const rows = await ctx.db.select().from(channels).where(eq(channels.merchantId, merchantId));
  return rows.map(serializeChannel);
}

/**
 * Mode A: seller pastes a BotFather token → getMe → encrypt → setWebhook → channel row.
 */
export async function connectOwnBot(ctx: AppCtx, merchantId: string, token: string) {
  const trimmed = token.trim();
  const me = await telegram(ctx).getMe(trimmed);
  const externalId = String(me.id);

  const [existing] = await ctx.db
    .select()
    .from(channels)
    .where(and(eq(channels.type, "telegram_bot"), eq(channels.externalId, externalId)));
  if (existing && existing.status === "active" && existing.merchantId !== merchantId) {
    throw new ChannelConflictError("bot_already_connected");
  }
  if (existing && existing.status === "active" && existing.merchantId === merchantId) {
    return serializeChannel(existing);
  }

  const webhookSecret = randomWebhookSecret();
  const credentialsEncrypted = encryptCredential(trimmed, ctx.config.encryptionKey);
  const webhookUrl = `${ctx.config.PUBLIC_API_URL.replace(/\/$/, "")}/webhooks/telegram/${externalId}`;

  await telegram(ctx).setWebhook(trimmed, webhookUrl, webhookSecret);

  if (existing && existing.merchantId === merchantId) {
    const [updated] = await ctx.db
      .update(channels)
      .set({
        credentialsEncrypted,
        webhookSecret,
        status: "active",
      })
      .where(eq(channels.id, existing.id))
      .returning();
    if (!updated) throw new Error("channel reconnect failed");
    return serializeChannel(updated);
  }

  const [row] = await ctx.db
    .insert(channels)
    .values({
      merchantId,
      type: "telegram_bot",
      externalId,
      credentialsEncrypted,
      webhookSecret,
      status: "active",
    })
    .returning();
  if (!row) throw new Error("channel insert failed");
  return serializeChannel(row);
}

export async function disconnectChannel(ctx: AppCtx, merchantId: string, channelId: string) {
  const [row] = await ctx.db
    .select()
    .from(channels)
    .where(and(eq(channels.id, channelId), eq(channels.merchantId, merchantId)));
  if (!row) return null;
  if (row.status === "disconnected") return serializeChannel(row);

  if (row.type === "telegram_bot" && row.credentialsEncrypted) {
    try {
      const token = decryptCredential(row.credentialsEncrypted, ctx.config.encryptionKey);
      await telegram(ctx).deleteWebhook(token);
    } catch {
      // best-effort — still mark disconnected so the seller can reconnect
    }
  }

  const [updated] = await ctx.db
    .update(channels)
    .set({ status: "disconnected" })
    .where(eq(channels.id, row.id))
    .returning();
  return updated ? serializeChannel(updated) : null;
}

/** Resolve decrypted token (+ optional business_connection_id) for outbound sends. */
export function channelRefForSend(
  ctx: AppCtx,
  channel: typeof channels.$inferSelect,
): { id: string; token: string; businessConnectionId?: string } {
  if (channel.type === "telegram_business") {
    const platformToken = ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN;
    if (!platformToken) throw new ChannelConfigError("platform_bot_not_configured");
    return {
      id: channel.id,
      token: platformToken,
      businessConnectionId: channel.externalId,
    };
  }
  if (!channel.credentialsEncrypted) {
    // seeded mock channel — telegram-mock accepts any token
    return { id: channel.id, token: "mock-token" };
  }
  return {
    id: channel.id,
    token: decryptCredential(channel.credentialsEncrypted, ctx.config.encryptionKey),
  };
}

/**
 * Mode B: issue a pairing code + deep link. Seller opens t.me/<bot>?start=<code>.
 */
export async function startBusinessPairing(ctx: AppCtx, merchantId: string) {
  const platformToken = ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN;
  if (!platformToken) throw new ChannelConfigError("platform_bot_not_configured");

  const me = await telegram(ctx).getMe(platformToken);
  if (!me.username) throw new ChannelConfigError("platform_bot_missing_username");

  // expire any prior open pairings for this merchant
  await ctx.db
    .update(channelPairings)
    .set({ status: "expired", updatedAt: new Date() })
    .where(
      and(
        eq(channelPairings.merchantId, merchantId),
        ne(channelPairings.status, "connected"),
        ne(channelPairings.status, "expired"),
      ),
    );

  const code = randomPairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  const [pairing] = await ctx.db
    .insert(channelPairings)
    .values({ merchantId, code, status: "pending", expiresAt })
    .returning();
  if (!pairing) throw new Error("pairing insert failed");

  return {
    id: pairing.id,
    code: pairing.code,
    status: pairing.status,
    expiresAt: pairing.expiresAt.toISOString(),
    deepLink: `https://t.me/${me.username}?start=${pairing.code}`,
  };
}

export async function getPairing(ctx: AppCtx, merchantId: string, pairingId: string) {
  const [pairing] = await ctx.db
    .select()
    .from(channelPairings)
    .where(and(eq(channelPairings.id, pairingId), eq(channelPairings.merchantId, merchantId)));
  if (!pairing) return null;

  let status = pairing.status;
  if ((status === "pending" || status === "started") && pairing.expiresAt.getTime() < Date.now()) {
    await ctx.db
      .update(channelPairings)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(channelPairings.id, pairing.id));
    status = "expired";
  }

  return {
    id: pairing.id,
    code: pairing.code,
    status,
    expiresAt: pairing.expiresAt.toISOString(),
    channelId: pairing.channelId,
  };
}

/** Platform bot /start <code> — bind seller's Telegram user id (pending → started). */
export async function advancePairingOnStart(
  ctx: AppCtx,
  code: string,
  telegramUserId: string,
  chatId: number,
): Promise<void> {
  const [pairing] = await ctx.db
    .select()
    .from(channelPairings)
    .where(eq(channelPairings.code, code));
  if (!pairing) {
    await telegram(ctx).sendPlatformText(
      ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN,
      chatId,
      "Kod topilmadi yoki muddati o'tgan. Ilovada yangi ulashni boshlang.",
    );
    return;
  }
  if (pairing.expiresAt.getTime() < Date.now() || pairing.status === "expired") {
    await ctx.db
      .update(channelPairings)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(channelPairings.id, pairing.id));
    await telegram(ctx).sendPlatformText(
      ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN,
      chatId,
      "Kod muddati o'tgan. Ilovada yangi ulashni boshlang.",
    );
    return;
  }
  if (pairing.status === "connected") {
    await telegram(ctx).sendPlatformText(
      ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN,
      chatId,
      "Bu akkaunt allaqachon ulangan.",
    );
    return;
  }

  await ctx.db
    .update(channelPairings)
    .set({
      status: "started",
      telegramUserId,
      updatedAt: new Date(),
    })
    .where(eq(channelPairings.id, pairing.id));

  await telegram(ctx).sendPlatformText(
    ctx.config.PLATFORM_TELEGRAM_BOT_TOKEN,
    chatId,
    "Kod qabul qilindi. Endi Telegram → Settings → Telegram Business → Chatbots bo'limidan ushbu botni qo'shing.",
  );
}

/**
 * business_connection update: match by telegram user id → create telegram_business channel.
 */
export async function completePairingOnBusinessConnection(
  ctx: AppCtx,
  args: {
    userId: string;
    connectionId: string;
    isEnabled: boolean;
  },
): Promise<void> {
  if (!args.isEnabled) {
    // seller disabled the bot — disconnect any channel with this connection id
    await ctx.db
      .update(channels)
      .set({ status: "disconnected" })
      .where(
        and(eq(channels.type, "telegram_business"), eq(channels.externalId, args.connectionId)),
      );
    return;
  }

  const open = await ctx.db
    .select()
    .from(channelPairings)
    .where(
      and(eq(channelPairings.telegramUserId, args.userId), eq(channelPairings.status, "started")),
    );
  const pairing = open.find((p) => p.expiresAt.getTime() >= Date.now());
  if (!pairing) return;

  const [existing] = await ctx.db
    .select()
    .from(channels)
    .where(and(eq(channels.type, "telegram_business"), eq(channels.externalId, args.connectionId)));
  if (existing && existing.merchantId !== pairing.merchantId) {
    throw new ChannelConflictError("business_connection_taken");
  }

  let channelId = existing?.id;
  if (existing) {
    await ctx.db.update(channels).set({ status: "active" }).where(eq(channels.id, existing.id));
  } else {
    const [row] = await ctx.db
      .insert(channels)
      .values({
        merchantId: pairing.merchantId,
        type: "telegram_business",
        externalId: args.connectionId,
        status: "active",
        // Mode B uses the platform token at send time — no per-channel credentials
        credentialsEncrypted: null,
        webhookSecret: null,
      })
      .returning();
    if (!row) throw new Error("business channel insert failed");
    channelId = row.id;
  }

  await ctx.db
    .update(channelPairings)
    .set({
      status: "connected",
      channelId: channelId ?? null,
      updatedAt: new Date(),
    })
    .where(eq(channelPairings.id, pairing.id));
}
