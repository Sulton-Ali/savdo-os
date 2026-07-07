/**
 * telegram-mock: local stand-in for api.telegram.org (Bun.serve, port 3010).
 * The API's TelegramChannel adapter posts sendMessage here; the simulator CLI
 * polls /outbox to "receive" what the seller sent. Swapping to the real Bot API
 * is just TELEGRAM_API_BASE=https://api.telegram.org + a real token.
 */

interface OutboxEntry {
  seq: number;
  chatId: string;
  text: string;
  messageId: number;
  at: string;
}

const outbox: OutboxEntry[] = [];
let nextMessageId = 100_000;
let nextSeq = 1;

const PORT = Number(process.env.TELEGRAM_MOCK_PORT ?? 3010);

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    const sendMatch = url.pathname.match(/^\/bot[^/]+\/sendMessage$/);
    if (req.method === "POST" && sendMatch) {
      const body = (await req.json()) as { chat_id: string | number; text: string };
      const entry: OutboxEntry = {
        seq: nextSeq++,
        chatId: String(body.chat_id),
        text: body.text,
        messageId: nextMessageId++,
        at: new Date().toISOString(),
      };
      outbox.push(entry);
      console.log(`[telegram-mock] → chat ${entry.chatId}: ${entry.text}`);
      return Response.json({ ok: true, result: { message_id: entry.messageId } });
    }

    if (req.method === "GET" && url.pathname === "/outbox") {
      const since = Number(url.searchParams.get("since") ?? 0);
      const chatId = url.searchParams.get("chat_id");
      const entries = outbox.filter(
        (e) => e.seq > since && (chatId === null || e.chatId === chatId),
      );
      return Response.json({ entries });
    }

    if (url.pathname === "/health") return Response.json({ ok: true, service: "telegram-mock" });
    return new Response("not found", { status: 404 });
  },
});

console.log(`[telegram-mock] Bot API stub listening on :${PORT}`);
