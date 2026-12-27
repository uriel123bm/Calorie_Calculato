/**
 * WhatsAppLinkSheet — settings → "חיבור לוואטסאפ".
 *
 * Shows whether the account is linked to a WhatsApp number, and lets the user
 * create a one-time code to send to the bot (or unlink an existing number).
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

interface Props {
  open: boolean;
  onClose: () => void;
}

export function WhatsAppLinkSheet({ open, onClose }: Props) {
  const [status, setStatus] = useState<WhatsAppLinkStatus | null>(null);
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
    fetchWhatsAppLink()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {
        if (!cancelled) setError("לא הצלחתי לקרוא את מצב החיבור. נסה שוב.");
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

  const unlink = useCallback(async () => {
    if (!window.confirm("לנתק את המספר? הבוט יפסיק לרשום לחשבון הזה.")) return;
    setBusy(true);
    setError(null);
    try {
      setStatus(await unlinkWhatsApp());
      setCode(null);
    } catch {
      setError("לא הצלחתי לנתק. נסה שוב.");
    } finally {
      setBusy(false);
    }
  }, []);

  if (!open) return null;

  const waLink = code ? whatsAppLinkForCode(code) : null;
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
      <div
        className="reminder-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="חיבור לוואטסאפ"
      >
        <div className="reminder-sheet-head">
          <h3 className="reminder-sheet-title">חיבור לוואטסאפ</h3>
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
          אפשר לרשום אוכל בהודעת וואטסאפ במקום לפתוח את האפליקציה. החיבור הוא
          בין המספר שלך לחשבון הזה בלבד.
        </p>

        {status?.linked ? (
          <>
            <p style={{ margin: "0 0 12px", fontWeight: 700 }}>
              מחובר למספר {status.phone}
            </p>
            <button type="button" className="ghost" disabled={busy} onClick={unlink}>
              נתק את המספר
            </button>
          </>
        ) : code ? (
          <>
            <p style={{ margin: "0 0 6px", fontSize: 14 }}>שלח לבוט בוואטסאפ את הקוד:</p>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                margin: "0 0 10px",
              }}
            >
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
              הקוד חד־פעמי{expiresLabel ? ` ותקף עד ${expiresLabel}` : ""}. אחרי
              שהבוט יאשר, פשוט תכתוב לו מה אכלת.
            </p>
            {waLink && (
              <a
                href={waLink}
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
              צור קוד חד־פעמי ושלח אותו לבוט בוואטסאפ. הקוד מחבר את המספר ששלח
              אותו לחשבון הזה.
            </p>
            <button type="button" className="primary" disabled={busy} onClick={createCode}>
              {busy ? "יוצר קוד…" : "צור קוד"}
            </button>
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
