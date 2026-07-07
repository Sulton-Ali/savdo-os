import type { ChannelRef, MessagingChannel, SendTextResult } from "../messaging";

/**
 * Telegram Bot API client. Locally `apiBase` points at the telegram-mock stub
 * (tools/telegram-mock); in staging/production it is https://api.telegram.org.
 */
export class TelegramChannel implements MessagingChannel {
  constructor(private readonly apiBase: string) {}

  async sendText(channel: ChannelRef, chatId: string, text: string): Promise<SendTextResult> {
    const res = await fetch(`${this.apiBase}/bot${channel.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!res.ok) {
      throw new Error(`telegram sendMessage failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as { ok: boolean; result?: { message_id: number } };
    if (!data.ok || !data.result) {
      throw new Error(`telegram sendMessage rejected: ${JSON.stringify(data)}`);
    }
    return { externalMessageId: String(data.result.message_id) };
  }
}
