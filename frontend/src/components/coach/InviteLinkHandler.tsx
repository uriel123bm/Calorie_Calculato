/**
 * Handles a shared invitation link (`/?invite=<token>`).
 *
 * The link carries a one-time token; the invitation is still bound to the
 * email the coach addressed, so the server only resolves it for that account.
 * While signed out the token stays in the URL, so the modal appears right
 * after the trainee signs in.
 */
import { useEffect, useRef, useState } from "react";
import { useCoach } from "../../hooks/useCoach";
import { getInvitationByToken } from "../../services/coachApi";
import type { Invitation } from "../../services/coachApi";

interface InviteLinkHandlerProps {
  onOpenCoachTab: () => void;
}

function readInviteToken(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("invite");
  } catch {
    return null;
  }
}

function clearInviteToken(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("invite")) return;
    url.searchParams.delete("invite");
    window.history.replaceState({}, "", url.toString());
  } catch {
    /* ignore — the token just stays in the URL */
  }
}

export function InviteLinkHandler({ onOpenCoachTab }: InviteLinkHandlerProps) {
  const { acceptMyInvitation, rejectMyInvitation, refreshMyInvitations } = useCoach();
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    const token = readInviteToken();
    if (!token) return;
    handledRef.current = true;
    onOpenCoachTab();
    getInvitationByToken(token)
      .then((inv) => setInvitation(inv))
      .catch((err: unknown) => {
        const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
        setError(typeof detail === "string" && detail ? detail : "קישור ההזמנה אינו תקף");
      });
  }, [onOpenCoachTab]);

  const dismiss = () => {
    clearInviteToken();
    setInvitation(null);
    setError(null);
  };

  const handleAccept = async () => {
    if (!invitation) return;
    setBusy(true);
    await acceptMyInvitation(invitation.id);
    await refreshMyInvitations();
    setBusy(false);
    dismiss();
  };

  const handleReject = async () => {
    if (!invitation) return;
    setBusy(true);
    await rejectMyInvitation(invitation.id);
    await refreshMyInvitations();
    setBusy(false);
    dismiss();
  };

  if (!invitation && !error) return null;

  return (
    <div className="onboarding-overlay" role="dialog" aria-label="הזמנה ממאמן" onClick={dismiss}>
      <div
        className="onboarding-card premium-card animate-scale"
        style={{ maxWidth: 400, width: "90vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onboarding-head">
          <strong style={{ color: "var(--coach-accent)" }}>
            <span className="material-symbols-outlined" style={{ verticalAlign: "middle", marginLeft: 6 }}>
              {invitation ? "supervisor_account" : "link_off"}
            </span>
            {invitation ? "הזמנה ממאמן" : "קישור הזמנה"}
          </strong>
          <button type="button" className="ghost onboarding-close" onClick={dismiss} aria-label="סגור">
            סגור
          </button>
        </div>

        {error ? (
          <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--danger)", lineHeight: 1.6 }}>{error}</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 6 }}>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6 }}>
              <strong>{invitation?.coach_username ?? "מאמן"}</strong> מזמין אותך למרחב האימון שלו.
              {invitation?.message ? ` "${invitation.message}"` : ""}
            </p>
            <p style={{ margin: 0, fontSize: 13, color: "var(--on-surface-var)", lineHeight: 1.6 }}>
              באישור, המאמן יוכל לראות את נתוני התזונה, הפעילות והגוף שאתה מסנכרן. אפשר לבטל את הגישה בכל רגע.
            </p>
            {invitation?.expires_at && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-var)" }}>
                ההזמנה בתוקף עד {new Date(invitation.expires_at).toLocaleDateString("he-IL")}
              </p>
            )}
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                className="primary"
                style={{ background: "var(--coach-accent)", flex: 1 }}
                disabled={busy}
                onClick={() => void handleAccept()}
              >
                אשר הזמנה
              </button>
              <button
                type="button"
                className="ghost"
                style={{ flex: 1, color: "var(--danger)", borderColor: "var(--danger)" }}
                disabled={busy}
                onClick={() => void handleReject()}
              >
                דחה
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
