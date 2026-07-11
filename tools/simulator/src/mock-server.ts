/**
 * telegram-mock: local stand-in for api.telegram.org (Bun.serve, port 3010).
 * The API's TelegramChannel adapter posts here; the simulator CLI polls /outbox
 * to "receive" what the seller sent. Also stubs getMe / setWebhook / deleteWebhook
 * so Mode A connect flows are testable without a real BotFather token.
 */

interface OutboxEntry {
  seq: number;
  chatId: string;
  text: string;
  messageId: number;
  at: string;
  businessConnectionId?: string;
  // sendPhoto entries; text mirrors the caption so CLI printing stays uniform
  photoUrl?: string;
  caption?: string;
}

interface WebhookReg {
  url: string;
  secretToken: string;
}

const outbox: OutboxEntry[] = [];
const webhooks = new Map<string, WebhookReg>();
let nextMessageId = 100_000;
let nextSeq = 1;

const PORT = Number(process.env.TELEGRAM_MOCK_PORT ?? 3010);

function botTokenFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/bot([^/]+)\/([a-zA-Z]+)$/);
  return m?.[1] ?? null;
}

function methodFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/bot[^/]+\/([a-zA-Z]+)$/);
  return m?.[1] ?? null;
}

/** Bot id derived from token: `123456:SECRET` → 123456, else hash of token. */
function botIdFromToken(token: string): number {
  const before = token.split(":")[0];
  const n = Number(before);
  if (Number.isFinite(n) && n > 0) return n;
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) >>> 0;
  return 1_000_000 + (h % 9_000_000);
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const token = botTokenFromPath(url.pathname);
    const method = methodFromPath(url.pathname);

    if (req.method === "POST" && token && method === "sendMessage") {
      const body = (await req.json()) as {
        chat_id: string | number;
        text: string;
        business_connection_id?: string;
      };
      const entry: OutboxEntry = {
        seq: nextSeq++,
        chatId: String(body.chat_id),
        text: body.text,
        messageId: nextMessageId++,
        at: new Date().toISOString(),
        ...(body.business_connection_id
          ? { businessConnectionId: body.business_connection_id }
          : {}),
      };
      outbox.push(entry);
      console.log(
        `[telegram-mock] → chat ${entry.chatId}` +
          (entry.businessConnectionId ? ` (biz ${entry.businessConnectionId})` : "") +
          `: ${entry.text}`,
      );
      return Response.json({ ok: true, result: { message_id: entry.messageId } });
    }

    if (req.method === "POST" && token && method === "sendPhoto") {
      const body = (await req.json()) as {
        chat_id: string | number;
        photo: string;
        caption?: string;
        business_connection_id?: string;
      };
      const entry: OutboxEntry = {
        seq: nextSeq++,
        chatId: String(body.chat_id),
        text: body.caption ?? "",
        photoUrl: body.photo,
        messageId: nextMessageId++,
        at: new Date().toISOString(),
        ...(body.caption ? { caption: body.caption } : {}),
        ...(body.business_connection_id
          ? { businessConnectionId: body.business_connection_id }
          : {}),
      };
      outbox.push(entry);
      console.log(
        `[telegram-mock] → chat ${entry.chatId}` +
          (entry.businessConnectionId ? ` (biz ${entry.businessConnectionId})` : "") +
          `: 🖼 ${entry.photoUrl}${entry.caption ? ` — ${entry.caption.split("\n")[0]}` : ""}`,
      );
      return Response.json({ ok: true, result: { message_id: entry.messageId } });
    }

    if (req.method === "POST" && token && method === "getMe") {
      const id = botIdFromToken(token);
      const username =
        token.startsWith("999:") || token.includes("platform") ? "SavdoOSPlatformBot" : `bot_${id}`;
      return Response.json({
        ok: true,
        result: { id, is_bot: true, first_name: username, username },
      });
    }

    if (req.method === "POST" && token && method === "setWebhook") {
      const body = (await req.json()) as { url: string; secret_token?: string };
      webhooks.set(token, { url: body.url, secretToken: body.secret_token ?? "" });
      console.log(`[telegram-mock] setWebhook ${botIdFromToken(token)} → ${body.url}`);
      return Response.json({ ok: true, result: true });
    }

    if (req.method === "POST" && token && method === "deleteWebhook") {
      webhooks.delete(token);
      return Response.json({ ok: true, result: true });
    }

    if (req.method === "GET" && url.pathname === "/outbox") {
      const since = Number(url.searchParams.get("since") ?? 0);
      const chatId = url.searchParams.get("chat_id");
      const entries = outbox.filter(
        (e) => e.seq > since && (chatId === null || e.chatId === chatId),
      );
      return Response.json({ entries });
    }

    if (req.method === "GET" && url.pathname === "/webhooks") {
      return Response.json({
        webhooks: [...webhooks.entries()].map(([t, w]) => ({
          botId: botIdFromToken(t),
          ...w,
        })),
      });
    }

    if (url.pathname === "/health") return Response.json({ ok: true, service: "telegram-mock" });
    return new Response("not found", { status: 404 });
  },
});

console.log(`[telegram-mock] Bot API stub listening on :${PORT}`);
