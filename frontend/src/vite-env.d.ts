/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SENTRY_ENVIRONMENT?: string;
  readonly VITE_SENTRY_TRACES_SAMPLE_RATE?: string;
  /** PostHog project API key (optional — analytics off if unset) */
  readonly VITE_POSTHOG_KEY?: string;
  /** PostHog API host, e.g. https://eu.i.posthog.com or self-hosted URL */
  readonly VITE_POSTHOG_HOST?: string;
  /** WhatsApp bot number in international format, e.g. 972501234567 (optional) */
  readonly VITE_WHATSAPP_NUMBER?: string;
  /** Telegram bot @username, e.g. calorie_uriel_bot (optional) */
  readonly VITE_TELEGRAM_BOT_USERNAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
