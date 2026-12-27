/**
 * Whether the backend reports the WhatsApp bot as configured.
 *
 * The settings row is hidden until this is true, so nobody creates a code for a
 * bot that cannot answer. The last answer is cached so the menu does not flicker
 * on the next load, and a failed request keeps the cached value instead of
 * flashing the row in.
 */
import { useEffect, useState } from "react";
import { fetchWhatsAppLink } from "../services/whatsappApi";

const CACHE_KEY = "whatsapp:configured:v1";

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

export function useWhatsAppConfigured(enabled: boolean): boolean {
  const [configured, setConfigured] = useState<boolean>(readCache);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchWhatsAppLink()
      .then((status) => {
        if (cancelled) return;
        setConfigured(status.configured);
        writeCache(status.configured);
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
