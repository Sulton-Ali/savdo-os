import {
  channels,
  conversations,
  customerAddresses,
  customers,
  merchants,
  messages,
  products,
  productVariants,
  webhookEvents,
} from "@savdo/db";
import { formatSom } from "@savdo/shared";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { type AppCtx, publishEvent, QUEUE_OUTBOUND } from "../../context";
import { type TgMessage, type TgUpdate, tgUpdateSchema } from "../../integrations/telegram/types";
import type { Storage } from "../../storage";
import {
  advancePairingOnStart,
  channelRefForSend,
  completePairingOnBusinessConnection,
} from "../channels/service";

/**
 * Processes one persisted telegram webhook event (called by the BullMQ worker).
 * Idempotent: replaying the same update is a logged no-op thanks to the
 * (conversation_id, external_message_id) unique index.
 */
export async function processTelegramWebhookEvent(
  ctx: AppCtx,
  webhookEventId: string,
): Promise<void> {
  const [event] = await ctx.db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, webhookEventId));
  if (!event) throw new Error(`webhook_event ${webhookEventId} not found`);
  if (event.processedAt) return; // replay of an already-processed event

  try {
    const update = tgUpdateSchema.parse(event.payload);
    const channelKey = event.headers?.["x-savdo-channel"] ?? "mock-bot-001";

    if (channelKey === "platform") {
      await processPlatformUpdate(ctx, update);
    } else {
      const tgMessage = update.message ?? update.business_message;
      if (tgMessage) {
        // Mode B business_message may also arrive on a dedicated path in tests;
        // prefer business_connection_id when present so routing matches the channel row.
        const channelExternalId =
          tgMessage.business_connection_id && update.business_message
            ? tgMessage.business_connection_id
            : channelKey;
        await ingestMessage(ctx, channelExternalId, tgMessage);
      }
    }

    await ctx.db
      .update(webhookEvents)
      .set({ processedAt: new Date(), error: null })
      .where(eq(webhookEvents.id, webhookEventId));
  } catch (err) {
    await ctx.db
      .update(webhookEvents)
      .set({ error: err instanceof Error ? err.message : String(err) })
      .where(eq(webhookEvents.id, webhookEventId));
    throw err;
  }
}

async function ingestMessage(ctx: AppCtx, channelExternalId: string, tg: TgMessage): Promise<void> {
  const [channel] = await ctx.db
    .select()
    .from(channels)
    .where(eq(channels.externalId, channelExternalId));
  if (!channel) throw new Error(`no channel with external_id ${channelExternalId}`);

  const threadId = String(tg.chat.id);
  const senderName =
    [tg.from?.first_name, tg.from?.last_name].filter(Boolean).join(" ") ||
    tg.from?.username ||
    `Telegram ${threadId}`;

  const result = await ctx.db.transaction(async (tx) => {
    // find-or-create conversation for this thread
    let [conversation] = await tx
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.channelId, channel.id), eq(conversations.externalThreadId, threadId)),
      );

    let customerId = conversation?.customerId ?? null;
    if (!customerId) {
      // auto-create customer profile on first message (ROADMAP Phase 1)
      const [customer] = await tx
        .insert(customers)
        .values({ merchantId: channel.merchantId, displayName: senderName })
        .returning();
      if (!customer) throw new Error("customer insert failed");
      customerId = customer.id;
    }

    if (!conversation) {
      [conversation] = await tx
        .insert(conversations)
        .values({
          merchantId: channel.merchantId,
          channelId: channel.id,
          customerId,
          externalThreadId: threadId,
        })
        .returning();
    } else if (!conversation.customerId) {
      await tx
        .update(conversations)
        .set({ customerId })
        .where(eq(conversations.id, conversation.id));
    }
    if (!conversation) throw new Error("conversation upsert failed");

    // customer shared their own phone via contact button
    if (tg.contact && (!tg.contact.user_id || tg.contact.user_id === tg.from?.id)) {
      // check-first instead of relying on the unique index: a violation would abort the tx
      const [phoneOwner] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.merchantId, channel.merchantId),
            eq(customers.phone, tg.contact.phone_number),
          ),
        );
      if (!phoneOwner) {
        await tx
          .update(customers)
          .set({ phone: tg.contact.phone_number })
          .where(and(eq(customers.id, customerId), sql`${customers.phone} is null`));
      }
      // else: phone already belongs to another customer — manual merge UI (Phase 5)
    }

    // location pin → stored as an address on the customer profile
    if (tg.location) {
      await tx.insert(customerAddresses).values({
        customerId,
        label: "Telegram lokatsiya",
        lat: tg.location.latitude,
        lng: tg.location.longitude,
        lastUsedAt: new Date(),
      });
    }

    const kind = tg.photo ? "photo" : tg.location ? "location" : "text";
    const body =
      tg.text ??
      tg.caption ??
      (tg.location ? `${tg.location.latitude},${tg.location.longitude}` : null) ??
      (tg.contact ? `📱 ${tg.contact.phone_number}` : null);
    const largestPhoto = tg.photo?.at(-1);

    const inserted = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        direction: "inbound",
        kind,
        body,
        mediaUrl: largestPhoto?.file_id ?? null,
        externalMessageId: String(tg.message_id),
        createdAt: new Date(tg.date * 1000),
      })
      .onConflictDoNothing()
      .returning();

    const message = inserted[0];
    if (!message) return null; // duplicate delivery — logged no-op

    await tx
      .update(conversations)
      .set({
        lastMessageAt: message.createdAt,
        unreadCount: sql`${conversations.unreadCount} + 1`,
        status: "open",
      })
      .where(eq(conversations.id, conversation.id));

    return { conversation, message };
  });

  if (result) {
    await publishEvent(ctx, channel.merchantId, {
      type: "message.new",
      payload: {
        conversationId: result.conversation.id,
        message: serializeMessage(result.message),
      },
    });
  }
}

/** Seller reply: persist as outbound, enqueue provider send, fan out realtime event. */
export async function sendSellerReply(
  ctx: AppCtx,
  args: { merchantId: string; userId: string; conversationId: string; body: string },
): Promise<Record<string, unknown>> {
  const [conversation] = await ctx.db
    .select()
    .from(conversations)
    .where(
      and(eq(conversations.id, args.conversationId), eq(conversations.merchantId, args.merchantId)),
    );
  if (!conversation) throw new NotFoundError("conversation not found");

  const [message] = await ctx.db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      direction: "outbound",
      kind: "text",
      body: args.body,
      sentBy: args.userId,
    })
    .returning();
  if (!message) throw new Error("message insert failed");

  await ctx.db
    .update(conversations)
    .set({ lastMessageAt: message.createdAt })
    .where(eq(conversations.id, conversation.id));

  await ctx.queues.outbound.add(
    "send",
    { messageId: message.id },
    { attempts: 5, backoff: { type: "exponential", delay: 1000 } },
  );

  const dto = serializeMessage(message, ctx.storage);
  await publishEvent(ctx, args.merchantId, {
    type: "message.new",
    payload: { conversationId: conversation.id, message: dto },
  });
  return dto;
}

/** Telegram caption hard limit; body is truncated before persisting so DB matches the wire. */
const TG_CAPTION_LIMIT = 1024;

function truncateCaption(text: string): string {
  return text.length <= TG_CAPTION_LIMIT ? text : `${text.slice(0, TG_CAPTION_LIMIT - 1)}…`;
}

function composeProductCaption(
  product: { title: string; description: string | null },
  variants: { attrs: Record<string, string>; price: bigint }[],
): string {
  const lines: string[] = [`🛍 ${product.title}`];

  if (variants.length > 0) {
    const prices = variants.map((v) => v.price);
    let min = prices[0] as bigint;
    let max = prices[0] as bigint;
    for (const p of prices) {
      if (p < min) min = p;
      if (p > max) max = p;
    }
    lines.push(min === max ? `💰 ${formatSom(min)}` : `💰 ${formatSom(min)} – ${formatSom(max)}`);

    const withAttrs = variants.filter((v) => Object.keys(v.attrs).length > 0).slice(0, 6);
    for (const v of withAttrs) {
      lines.push(`• ${Object.values(v.attrs).join(" / ")} — ${formatSom(v.price)}`);
    }
  }

  if (product.description) lines.push("", product.description);
  return truncateCaption(lines.join("\n"));
}

/**
 * Seller shares catalog products into the chat: one outbound message per product —
 * photo + caption when the product has a photo, plain text otherwise. mediaUrl stores
 * the object-storage KEY; delivery and serialization resolve it to a public URL.
 */
export async function shareProducts(
  ctx: AppCtx,
  args: { merchantId: string; userId: string; conversationId: string; productIds: string[] },
): Promise<Record<string, unknown>[]> {
  const [conversation] = await ctx.db
    .select()
    .from(conversations)
    .where(
      and(eq(conversations.id, args.conversationId), eq(conversations.merchantId, args.merchantId)),
    );
  if (!conversation) throw new NotFoundError("conversation not found");

  const rows = await ctx.db
    .select({ product: products, variant: productVariants })
    .from(products)
    .leftJoin(
      productVariants,
      and(eq(productVariants.productId, products.id), eq(productVariants.status, "active")),
    )
    .where(
      and(
        inArray(products.id, args.productIds),
        eq(products.merchantId, args.merchantId),
        eq(products.status, "active"),
      ),
    );

  const byId = new Map<
    string,
    { product: typeof products.$inferSelect; variants: (typeof productVariants.$inferSelect)[] }
  >();
  for (const row of rows) {
    const entry = byId.get(row.product.id) ?? { product: row.product, variants: [] };
    if (row.variant) entry.variants.push(row.variant);
    byId.set(row.product.id, entry);
  }
  // any requested id missing → cross-tenant, inactive, or unknown; share nothing
  if (args.productIds.some((id) => !byId.has(id))) {
    throw new NotFoundError("product not found");
  }

  const dtos: Record<string, unknown>[] = [];
  let lastCreatedAt: Date | null = null;
  for (const productId of args.productIds) {
    const entry = byId.get(productId);
    if (!entry) continue; // unreachable — guarded above
    const caption = composeProductCaption(entry.product, entry.variants);
    const photoKey = entry.product.photos?.[0] ?? null;

    const [message] = await ctx.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        direction: "outbound",
        kind: photoKey ? "photo" : "text",
        body: caption,
        mediaUrl: photoKey,
        sentBy: args.userId,
      })
      .returning();
    if (!message) throw new Error("message insert failed");
    lastCreatedAt = message.createdAt;

    await ctx.queues.outbound.add(
      "send",
      { messageId: message.id },
      { attempts: 5, backoff: { type: "exponential", delay: 1000 } },
    );

    const dto = serializeMessage(message, ctx.storage);
    await publishEvent(ctx, args.merchantId, {
      type: "message.new",
      payload: { conversationId: conversation.id, message: dto },
    });
    dtos.push(dto);
  }

  if (lastCreatedAt) {
    await ctx.db
      .update(conversations)
      .set({ lastMessageAt: lastCreatedAt })
      .where(eq(conversations.id, conversation.id));
  }
  return dtos;
}

/** Seller shares their transfer card into the chat as a formatted text message. */
export async function shareCard(
  ctx: AppCtx,
  args: { merchantId: string; userId: string; conversationId: string },
): Promise<Record<string, unknown>> {
  const [merchant] = await ctx.db.select().from(merchants).where(eq(merchants.id, args.merchantId));
  if (!merchant?.cardNumber) throw new CardNotSetError("card not configured");

  const grouped = merchant.cardNumber.replace(/(\d{4})(?=\d)/g, "$1 ");
  const body = [
    "💳 To'lov uchun karta:",
    grouped,
    ...(merchant.cardHolder ? [`Egasi: ${merchant.cardHolder}`] : []),
    "",
    "To'lovni amalga oshirgach, shu yerga yozib qoldiring.",
  ].join("\n");
  return sendSellerReply(ctx, { ...args, body });
}

/** Outbound worker body: deliver a persisted outbound message through the channel adapter. */
export async function deliverOutboundMessage(ctx: AppCtx, messageId: string): Promise<void> {
  const [row] = await ctx.db
    .select({ message: messages, conversation: conversations, channel: channels })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .where(eq(messages.id, messageId));
  if (!row) throw new Error(`message ${messageId} not found`);
  if (row.message.externalMessageId) return; // already delivered (retry replay)

  const ref = channelRefForSend(ctx, row.channel);
  const threadId = row.conversation.externalThreadId;
  const { externalMessageId } =
    row.message.kind === "photo" && row.message.mediaUrl
      ? await ctx.messaging.sendPhoto(
          ref,
          threadId,
          ctx.storage.publicUrl(row.message.mediaUrl),
          row.message.body ?? undefined,
        )
      : await ctx.messaging.sendText(ref, threadId, row.message.body ?? "");
  await ctx.db.update(messages).set({ externalMessageId }).where(eq(messages.id, messageId));
}

async function processPlatformUpdate(ctx: AppCtx, update: TgUpdate): Promise<void> {
  if (update.business_connection) {
    const bc = update.business_connection;
    await completePairingOnBusinessConnection(ctx, {
      userId: String(bc.user.id),
      connectionId: bc.id,
      isEnabled: bc.is_enabled,
    });
    return;
  }

  const msg = update.message;
  if (msg?.text?.startsWith("/start")) {
    const parts = msg.text.trim().split(/\s+/);
    const code = parts[1];
    if (code && msg.from) {
      await advancePairingOnStart(ctx, code, String(msg.from.id), msg.chat.id);
    }
    return;
  }

  const biz = update.business_message;
  if (biz?.business_connection_id) {
    await ingestMessage(ctx, biz.business_connection_id, biz);
  }
}

export async function listConversations(ctx: AppCtx, merchantId: string) {
  const rows = await ctx.db
    .select({
      conversation: conversations,
      customerName: customers.displayName,
      customerPhone: customers.phone,
      lastMessageBody: sql<string | null>`(
        select m.body from messages m
        where m.conversation_id = ${conversations.id}
        order by m.created_at desc limit 1
      )`,
    })
    .from(conversations)
    .leftJoin(customers, eq(conversations.customerId, customers.id))
    .where(eq(conversations.merchantId, merchantId))
    .orderBy(desc(conversations.lastMessageAt));

  return rows.map((r) => ({
    id: r.conversation.id,
    customerId: r.conversation.customerId,
    customerName: r.customerName ?? "Noma'lum mijoz",
    customerPhone: r.customerPhone,
    status: r.conversation.status,
    unreadCount: r.conversation.unreadCount,
    lastMessageAt: r.conversation.lastMessageAt?.toISOString() ?? null,
    lastMessageBody: r.lastMessageBody,
  }));
}

export async function listMessages(ctx: AppCtx, merchantId: string, conversationId: string) {
  const [conversation] = await ctx.db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.merchantId, merchantId)));
  if (!conversation) throw new NotFoundError("conversation not found");

  const rows = await ctx.db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(messages.createdAt);
  return rows.map((m) => serializeMessage(m, ctx.storage));
}

export async function markConversationRead(
  ctx: AppCtx,
  merchantId: string,
  conversationId: string,
): Promise<void> {
  // gt guard keeps repeat reads idempotent: no row touched, no event published
  const updated = await ctx.db
    .update(conversations)
    .set({ unreadCount: 0 })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.merchantId, merchantId),
        gt(conversations.unreadCount, 0),
      ),
    )
    .returning({ id: conversations.id });

  if (updated.length > 0) {
    await publishEvent(ctx, merchantId, {
      type: "conversation.updated",
      payload: { conversationId, unreadCount: 0 },
    });
  }
}

function serializeMessage(
  m: typeof messages.$inferSelect,
  storage?: Storage,
): Record<string, unknown> {
  // outbound photo mediaUrl holds an object-storage KEY → resolve for the app;
  // inbound photos hold a Telegram file_id and pass through unchanged
  const mediaUrl =
    m.direction === "outbound" && m.kind === "photo" && m.mediaUrl && storage
      ? storage.publicUrl(m.mediaUrl)
      : m.mediaUrl;
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    kind: m.kind,
    body: m.body,
    mediaUrl,
    createdAt: m.createdAt.toISOString(),
  };
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class CardNotSetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CardNotSetError";
  }
}
