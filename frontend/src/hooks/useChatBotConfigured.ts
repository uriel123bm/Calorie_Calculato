/**
 * Whether the backend serves the chat bot on at least one channel.
 *
 * The settings row ("חיבור לבוט") is hidden until this is true, so nobody
 * creates a code for a bot that cannot answer anywhere. The last answer is
 * cached so the menu does not flicker on the next load, and a failed request
 * keeps the cached value instead of flashing the row in.
 */
import { useEffect, useState } from "react";
import { fetchWhatsAppLink } from "../services/whatsappApi";
import { fetchTelegramLink } from "../services/telegramApi";

const CACHE_KEY = "chatbot:configured:v1";

function readCache(): boolean {
  try {
    return localStorage.getItem(CACHE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCache(value: boolean): void {
  try {
    localStorage.setItem(CACHE_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

export function useChatBotConfigured(enabled: boolean): boolean {
  const [configured, setConfigured] = useState<boolean>(readCache);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // One rejected channel must not hide the other one.
    Promise.allSettled([fetchTelegramLink(), fetchWhatsAppLink()])
      .then(([tg, wa]) => {
        if (cancelled) return;
        if (tg.status === "rejected" && wa.status === "rejected") {
          return; // both failed: keep the cached answer
        }
        const anyConfigured =
          (tg.status === "fulfilled" && tg.value.configured) ||
          (wa.status === "fulfilled" && wa.value.configured);
        setConfigured(anyConfigured);
        writeCache(anyConfigured);
      })
      .catch(() => {
        /* keep the cached answer */
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return configured;
}
