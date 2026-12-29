/**
 * ChatLinkSheet — settings → "חיבור לבוט".
 *
 * The bot answers on more than one chat channel (Telegram now, WhatsApp once the
 * backend has its Cloud API env vars). The sheet lists the channels that are
 * actually configured, shows whether this account is linked on each, and creates
 * one 6-digit code that links whichever channel the user sends it from first.
 * The code is displayed once: the backend keeps only a hash of it.
 */
import { useCallback, useEffect, useState } from "react";
import {
  createWhatsAppLinkCode,
  fetchWhatsAppLink,
  unlinkWhatsApp,
  whatsAppLinkForCode,
  type WhatsAppLinkStatus,
} from "../services/whatsappApi";
import {
  fetchTelegramLink,
  telegramLinkForCode,
  unlinkTelegram,
  type TelegramLinkStatus,
} from "../services/telegramApi";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface ChannelRow {
  key: "telegram" | "whatsapp";
  label: string;
  linked: boolean;
  identity: string | null;
  unlinkLabel: string;
  onUnlink: () => Promise<unknown>;
}

export function ChatLinkSheet({ open, onClose }: Props) {
  const [telegram, setTelegram] = useState<TelegramLinkStatus | null>(null);
  const [whatsapp, setWhatsapp] = useState<WhatsAppLinkStatus | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    setCode(null);
    setCopied(false);
    // A channel the backend does not serve yet must not break the sheet.
    Promise.allSettled([fetchTelegramLink(), fetchWhatsAppLink()]).then(([tg, wa]) => {
      if (cancelled) return;
      setTelegram(tg.status === "fulfilled" ? tg.value : null);
      setWhatsapp(wa.status === "fulfilled" ? wa.value : null);
      if (tg.status === "rejected" && wa.status === "rejected") {
        setError("לא הצלחתי לקרוא את מצב החיבור. נסה שוב.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const createCode = useCallback(async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const created = await createWhatsAppLinkCode();
      setCode(created.code);
      setExpiresAt(created.expires_at);
    } catch {
      setError("לא הצלחתי ליצור קוד. נסה שוב.");
    } finally {
      setBusy(false);
    }
  }, []);

  const copyCode = useCallback(async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [code]);

  const runUnlink = useCallback(
    async (row: ChannelRow) => {
      if (!window.confirm(`${row.unlinkLabel}? הבוט יפסיק לרשום לחשבון הזה בערוץ הזה.`)) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await row.onUnlink();
        if (row.key === "telegram") setTelegram(await fetchTelegramLink());
        else setWhatsapp(await fetchWhatsAppLink());
        setCode(null);
      } catch {
        setError("לא הצלחתי לנתק. נסה שוב.");
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  if (!open) return null;

  const channels: ChannelRow[] = [];
  if (telegram?.configured) {
    channels.push({
      key: "telegram",
      label: "טלגרם",
      linked: telegram.linked,
      identity: telegram.chat,
      unlinkLabel: "נתק את טלגרם",
      onUnlink: unlinkTelegram,
    });
  }
  if (whatsapp?.configured) {
    channels.push({
      key: "whatsapp",
      label: "וואטסאפ",
      linked: whatsapp.linked,
      identity: whatsapp.phone,
      unlinkLabel: "נתק את וואטסאפ",
      onUnlink: unlinkWhatsApp,
    });
  }

  const telegramUrl = code && telegram?.configured ? telegramLinkForCode(code) : null;
  const waUrl = code && whatsapp?.configured ? whatsAppLinkForCode(code) : null;
  const expiresLabel = expiresAt
    ? new Date(expiresAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div
      className="reminder-sheet-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="reminder-sheet" role="dialog" aria-modal="true" aria-label="חיבור לבוט">
        <div className="reminder-sheet-head">
          <h3 className="reminder-sheet-title">חיבור לבוט</h3>
          <button
            type="button"
            className="ghost reminder-sheet-close"
            onClick={onClose}
            aria-label="סגור"
            title="סגור"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <p style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5 }}>
          אפשר לרשום אוכל בהודעת צ'אט במקום לפתוח את האפליקציה. הקוד שלמטה מחבר את
          החשבון הזה לבוט, בערוץ שממנו תשלח אותו.
        </p>

        {channels.length === 0 ? (
          <p style={{ margin: "0 0 12px", fontSize: 14 }}>
            הבוט עוד לא מוגדר. נסה שוב מאוחר יותר.
          </p>
        ) : (
          <>
          <ul style={{ listStyle: "none", margin: "0 0 14px", padding: 0 }}>
            {channels.map((row) => (
              <li
                key={row.key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 0",
                  borderBottom: "1px solid var(--border, #e6e9e8)",
                }}
              >
                <span style={{ fontWeight: 700, minWidth: 64 }}>{row.label}</span>
                <span style={{ flex: 1, fontSize: 14, opacity: row.linked ? 1 : 0.7 }}>
                  {row.linked ? `מחובר ${row.identity ?? ""}`.trim() : "לא מחובר"}
                </span>
                {row.linked && (
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    onClick={() => void runUnlink(row)}
                  >
                    {row.unlinkLabel}
                  </button>
                )}
              </li>
            ))}
          </ul>

        {code ? (
          <>
            <p style={{ margin: "0 0 6px", fontSize: 14 }}>
              {telegram?.configured
                ? "שלח את הקוד לבוט בטלגרם:"
                : "שלח את הקוד לבוט בערוץ שממנו אתה כותב:"}
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 10px" }}>
              <code
                style={{
                  fontSize: 30,
                  fontWeight: 800,
                  letterSpacing: 6,
                  padding: "8px 14px",
                  borderRadius: 14,
                  background: "var(--surface-2, #f2f4f3)",
                }}
              >
                {code}
              </code>
              <button type="button" className="ghost" onClick={copyCode}>
                {copied ? "הועתק ✓" : "העתק"}
              </button>
            </div>
            <p style={{ margin: "0 0 12px", fontSize: 13, opacity: 0.8 }}>
              הקוד חד־פעמי{expiresLabel ? ` ותקף עד ${expiresLabel}` : ""}. אפשר להשתמש בו
              בערוץ אחד — הראשון ששולח אותו. אחרי שהבוט יאשר, פשוט תכתוב לו מה אכלת.
            </p>
            {telegramUrl && (
              <a
                href={telegramUrl}
                target="_blank"
                rel="noreferrer"
                className="primary"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  textDecoration: "none",
                  padding: "10px 16px",
                  borderRadius: 999,
                  marginInlineEnd: 8,
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                  open_in_new
                </span>
                פתח את טלגרם עם הקוד
              </a>
            )}
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className="primary"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  textDecoration: "none",
                  padding: "10px 16px",
                  borderRadius: 999,
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                  open_in_new
                </span>
                פתח את וואטסאפ עם הקוד
              </a>
            )}
          </>
        ) : (
          <>
            <p style={{ margin: "0 0 12px", fontSize: 14 }}>
              צור קוד חד־פעמי ושלח אותו לבוט בטלגרם. הקוד מחבר את הערוץ ששלח אותו
              לחשבון הזה, ופג תוקף אחרי כמה דקות.
            </p>
            <button type="button" className="primary" disabled={busy} onClick={createCode}>
              {busy ? "יוצר קוד…" : "צור קוד"}
            </button>
          </>
        )}

          </>
        )}

        {error && (
          <p role="alert" style={{ margin: "12px 0 0", fontSize: 13, color: "var(--danger)" }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
