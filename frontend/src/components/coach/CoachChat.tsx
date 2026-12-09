/**
 * Short two-way chat between a coach and one trainee.
 *
 * Messages are stored on the server, so the other side sees them in the app
 * whether or not notifications are enabled. Web Push is only a best-effort
 * nudge sent alongside each message, which is why nothing here depends on it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  listChatMessages,
  markChatRead,
  sendChatMessage,
  type ChatMessage,
} from "../../services/coachApi";
import { LoadingSkeleton } from "../ui";
import { todayStr } from "../../utils/date";
import type { ChatPreset } from "./chatPresets";

const POLL_MS = 12_000;
const MAX_LEN = 1000;

interface CoachChatProps {
  relationshipId: string;
  counterpartName: string;
  /** Which side the signed-in user is on, for the empty-state wording. */
  role: "coach" | "trainee";
  /** Optional ready-made messages that fill the composer. */
  presets?: ChatPreset[];
  /** Called after messages were read, so the tab badge can drop the count. */
  onActivity?: () => void;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
  if (day === todayStr()) return "היום";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const y = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(
    yesterday.getDate()
  ).padStart(2, "0")}`;
  if (day === y) return "אתמול";
  return d.toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" });
}

function errorText(err: unknown): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  return "שליחת ההודעה נכשלה — בדקו את החיבור ונסו שוב";
}

export function CoachChat({
  relationshipId,
  counterpartName,
  role,
  presets,
  onActivity,
}: CoachChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const lastCountRef = useRef(0);
  // Held in a ref so an inline callback from the parent does not restart the
  // polling effect on every render.
  const onActivityRef = useRef(onActivity);
  useEffect(() => {
    onActivityRef.current = onActivity;
  }, [onActivity]);

  const load = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        const next = await listChatMessages(relationshipId);
        setMessages(next);
        setError(null);
        // Opening the conversation clears the other side's messages.
        if (document.visibilityState === "visible" && next.some((m) => !m.mine && !m.read_at)) {
          await markChatRead(relationshipId).catch(() => {});
          onActivityRef.current?.();
        }
      } catch {
        // Keep whatever we already show; the next poll retries.
        if (showSpinner) setError("טעינת ההודעות נכשלה");
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [relationshipId]
  );

  // On a phone the chat sits below the dashboard header; bring it into view
  // when the conversation opens so the composer is not off-screen.
  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
  }, []);

  useEffect(() => {
    setMessages([]);
    lastCountRef.current = 0;
    void load(true);

    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // Scroll to the newest message when the conversation grows. The second pass
  // runs after layout settles, so the last bubble is not left half hidden.
  useEffect(() => {
    if (messages.length === lastCountRef.current) return;
    lastCountRef.current = messages.length;
    const el = threadRef.current;
    if (!el) return;
    const toBottom = () => {
      el.scrollTop = el.scrollHeight;
    };
    toBottom();
    requestAnimationFrame(toBottom);
  }, [messages]);

  const handleSend = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const saved = await sendChatMessage(relationshipId, body);
      setMessages((prev) => [...prev.filter((m) => m.id !== saved.id), saved]);
      setDraft("");
    } catch (err: unknown) {
      setError(errorText(err));
    } finally {
      setSending(false);
    }
  };

  let lastDay = "";

  return (
    <div className="section animate-enter" ref={rootRef}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <span
          className="material-symbols-outlined"
          style={{ color: "var(--coach-accent)", fontSize: 22 }}
        >
          forum
        </span>
        <h2 style={{ margin: 0, fontSize: 17 }}>שיחה עם {counterpartName}</h2>
      </div>

      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <LoadingSkeleton height={54} borderRadius={16} />
          <LoadingSkeleton height={54} borderRadius={16} />
          <LoadingSkeleton height={54} borderRadius={16} />
        </div>
      ) : messages.length === 0 ? (
        <div className="chat-empty">
          <span className="material-symbols-outlined" style={{ fontSize: 34, color: "var(--coach-accent)" }}>
            chat_bubble
          </span>
          <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--on-surface-var)" }}>
            {role === "coach"
              ? `עוד לא כתבתם ל${counterpartName}. הודעה כאן מגיעה לאפליקציה שלו/ה גם בלי התראות.`
              : `עוד לא כתבתם ל${counterpartName}. כתבו הודעה ראשונה — היא תגיע לאפליקציה של המאמן.`}
          </p>
        </div>
      ) : (
        <div className="chat-thread" ref={threadRef} role="log" aria-label={`שיחה עם ${counterpartName}`}>
          {messages.map((m) => {
            const day = dayLabel(m.created_at);
            const showDay = day !== lastDay;
            lastDay = day;
            return (
              <div key={m.id} style={{ display: "contents" }}>
                {showDay && <div className="chat-day">{day}</div>}
                <div className={`chat-bubble ${m.mine ? "chat-bubble--mine" : "chat-bubble--theirs"}`}>
                  {m.body}
                  <div className="chat-meta">{timeLabel(m.created_at)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <p role="alert" style={{ margin: "8px 0 0", fontSize: 13, color: "var(--danger)" }}>
          {error}
        </p>
      )}

      {presets && presets.length > 0 && (
        <div className="chat-quick" aria-label="הודעות מוכנות">
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setDraft(preset.text)}
              title={preset.text}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 14, verticalAlign: "middle", marginLeft: 4 }}>
                {preset.icon}
              </span>
              {preset.label}
            </button>
          ))}
        </div>
      )}

      <div className="chat-composer">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, MAX_LEN))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="כתבו הודעה…"
          aria-label="הודעה חדשה"
          rows={1}
          maxLength={MAX_LEN}
        />
        <button
          type="button"
          className="primary"
          style={{ background: "var(--coach-accent)", padding: "0 16px", height: 44 }}
          disabled={sending || !draft.trim()}
          onClick={() => void handleSend()}
          aria-label="שלח הודעה"
        >
          <span className="material-symbols-outlined" style={{ fontSize: 20 }}>
            {sending ? "hourglass_top" : "send"}
          </span>
        </button>
      </div>
    </div>
  );
}
