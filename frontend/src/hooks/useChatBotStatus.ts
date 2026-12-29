/**
 * Whether the backend serves the chat bot, and whether this account is linked.
 *
 * "configured" gates the settings row ("חיבור לבוט"): it stays hidden while no
 * channel can answer. "linked" gates the robot in the goals card: it shows only
 * until one channel is connected, then it disappears for good.
 *
 * Both answers are cached so the menu does not flicker on the next load, and a
 * failed request keeps the cached value instead of flashing the UI in.
 */
import { useEffect, useState } from "react";
import { fetchWhatsAppLink } from "../services/whatsappApi";
import { fetchTelegramLink } from "../services/telegramApi";

const CONFIGURED_KEY = "chatbot:configured:v1";
const LINKED_KEY = "chatbot:linked:v1";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

export interface ChatBotStatus {
  configured: boolean;
  linked: boolean;
}

export function useChatBotStatus(enabled: boolean): ChatBotStatus {
  const [configured, setConfigured] = useState<boolean>(() => readFlag(CONFIGURED_KEY));
  const [linked, setLinked] = useState<boolean>(() => readFlag(LINKED_KEY));

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // One rejected channel must not hide the other one.
    Promise.allSettled([fetchTelegramLink(), fetchWhatsAppLink()])
      .then(([tg, wa]) => {
        if (cancelled) return;
        if (tg.status === "rejected" && wa.status === "rejected") {
          return; // both failed: keep the cached answers
        }
        const anyConfigured =
          (tg.status === "fulfilled" && tg.value.configured) ||
          (wa.status === "fulfilled" && wa.value.configured);
        const anyLinked =
          (tg.status === "fulfilled" && tg.value.linked) ||
          (wa.status === "fulfilled" && wa.value.linked);
        setConfigured(anyConfigured);
        setLinked(anyLinked);
        writeFlag(CONFIGURED_KEY, anyConfigured);
        writeFlag(LINKED_KEY, anyLinked);
      })
      .catch(() => {
        /* keep the cached answers */
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { configured, linked };
}
