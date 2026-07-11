import type { ChannelRef, MessagingChannel, SendTextResult } from "../messaging";

/**
 * Telegram Bot API client. Locally `apiBase` points at the telegram-mock stub
 * (tools/telegram-mock); in staging/production it is https://api.telegram.org.
 */
export class TelegramChannel implements MessagingChannel {
  constructor(private readonly apiBase: string) {}

  async sendText(channel: ChannelRef, chatId: string, text: string): Promise<SendTextResult> {
    const body: Record<string, unknown> = { chat_id: chatId, text };
    if (channel.businessConnectionId) {
      body.business_connection_id = channel.businessConnectionId;
    }
    const res = await fetch(`${this.apiBase}/bot${channel.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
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

  async sendPhoto(
    channel: ChannelRef,
    chatId: string,
    photoUrl: string,
    caption?: string,
  ): Promise<SendTextResult> {
    const body: Record<string, unknown> = { chat_id: chatId, photo: photoUrl };
    if (caption) body.caption = caption;
    if (channel.businessConnectionId) {
      body.business_connection_id = channel.businessConnectionId;
    }
    const result = await this.callApi<{ message_id: number }>(channel.token, "sendPhoto", body);
    return { externalMessageId: String(result.message_id) };
  }

  async getMe(token: string): Promise<{ id: number; username?: string; firstName: string }> {
    const data = await this.callApi<{
      id: number;
      username?: string;
      first_name: string;
    }>(token, "getMe");
    const result: { id: number; username?: string; firstName: string } = {
      id: data.id,
      firstName: data.first_name,
    };
    if (data.username) result.username = data.username;
    return result;
  }

  async setWebhook(token: string, url: string, secretToken: string): Promise<void> {
    await this.callApi(token, "setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ["message", "business_connection", "business_message", "edited_message"],
    });
  }

  async deleteWebhook(token: string): Promise<void> {
    await this.callApi(token, "deleteWebhook", { drop_pending_updates: false });
  }

  /** Send a plain reply from the platform bot (pairing instructions). */
  async sendPlatformText(token: string, chatId: string | number, text: string): Promise<void> {
    await this.callApi(token, "sendMessage", { chat_id: chatId, text });
  }

  private async callApi<T>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetch(`${this.apiBase}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!res.ok) {
      throw new Error(`telegram ${method} failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!data.ok || data.result === undefined) {
      throw new Error(`telegram ${method} rejected: ${data.description ?? JSON.stringify(data)}`);
    }
    return data.result;
  }
}
