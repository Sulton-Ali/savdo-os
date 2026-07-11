/**
 * Channel adapter boundary (ARCHITECTURE.md §4.2): domain code sends messages through
 * this interface only — never through a vendor client directly. Implementations:
 * TelegramChannel (real Bot API or the local telegram-mock stub), later InstagramChannel.
 */

export interface ChannelRef {
  /** channels.id */
  id: string;
  /** decrypted provider token; mock channels use a placeholder */
  token: string;
  /** Mode B: Telegram Business connection id passed to sendMessage */
  businessConnectionId?: string;
}

export interface SendTextResult {
  externalMessageId: string;
}

export interface MessagingChannel {
  sendText(channel: ChannelRef, chatId: string, text: string): Promise<SendTextResult>;
}
