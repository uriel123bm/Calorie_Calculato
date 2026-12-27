/**
 * WhatsApp bot linking API.
 *
 * A user links their WhatsApp number to their account by sending the bot a
 * one-time 6-digit code created here. The backend stores only an HMAC of the
 * code, so it is shown to the user exactly once, at creation.
 */
import { client } from "./api";

export interface WhatsAppLinkStatus {
  linked: boolean;
  /** Last four digits only, e.g. "••••7727" */
  phone: string | null;
  code_expires_at: string | null;
  /** False while the backend lacks the WhatsApp env vars — the app hides the row. */
  configured: boolean;
}

export interface WhatsAppLinkCode {
  code: string;
  expires_at: string;
}

export async function fetchWhatsAppLink(): Promise<WhatsAppLinkStatus> {
  const { data } = await client.get<WhatsAppLinkStatus>("/whatsapp/link");
  return data;
}

export async function createWhatsAppLinkCode(): Promise<WhatsAppLinkCode> {
  const { data } = await client.post<WhatsAppLinkCode>("/whatsapp/link-code");
  return data;
}

export async function unlinkWhatsApp(): Promise<WhatsAppLinkStatus> {
  const { data } = await client.delete<WhatsAppLinkStatus>("/whatsapp/link");
  return data;
}

/** The bot's number from VITE_WHATSAPP_NUMBER, digits only (null when unset). */
export function botNumberDigits(): string | null {
  const raw = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined) ?? "";
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 8 ? digits : null;
}

/** wa.me link with the code prefilled, or null when the number is not configured. */
export function whatsAppLinkForCode(code: string): string | null {
  const digits = botNumberDigits();
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(code)}`;
}
