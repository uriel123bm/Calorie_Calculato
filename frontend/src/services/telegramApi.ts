/**
 * Telegram bot linking API.
 *
 * The bot is the same food bot the app already has on WhatsApp; a Telegram chat
 * is linked to the account with the same one-time 6-digit code, so the code is
 * created through the WhatsApp link-code endpoint and sent to the bot here.
 */
import { client } from "./api";

export interface TelegramLinkStatus {
  linked: boolean;
  /** Last digits of the linked chat id, e.g. "••••7727" */
  chat: string | null;
  /** False while the backend lacks TELEGRAM_BOT_TOKEN / TELEGRAM_WEBHOOK_SECRET. */
  configured: boolean;
}

export async function fetchTelegramLink(): Promise<TelegramLinkStatus> {
  const { data } = await client.get<TelegramLinkStatus>("/telegram/link");
  return data;
}

export async function unlinkTelegram(): Promise<TelegramLinkStatus> {
  const { data } = await client.delete<TelegramLinkStatus>("/telegram/link");
  return data;
}

/** Fallback when VITE_TELEGRAM_BOT_USERNAME is not set in the build. */
const DEFAULT_BOT_USERNAME = "calorie_uriel_bot";

/** The bot's @username from VITE_TELEGRAM_BOT_USERNAME, with a default. */
export function telegramBotUsername(): string {
  const raw = ((import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined) ?? "")
    .trim()
    .replace(/^@/, "");
  return raw.length > 2 ? raw : DEFAULT_BOT_USERNAME;
}

/** t.me link to the bot. */
export function telegramLink(): string {
  return `https://t.me/${telegramBotUsername()}`;
}

/**
 * Deep link that opens the bot with the code already carried: Telegram sends
 * the bot "/start <code>", so linking is one tap and no copy-paste.
 */
export function telegramLinkForCode(code: string): string {
  return `${telegramLink()}?start=${encodeURIComponent(code)}`;
}
