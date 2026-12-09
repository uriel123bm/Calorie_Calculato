/**
 * Trainee-facing entry point to the chat with their coach.
 *
 * Lists every active coach with the unread count and the last message, and
 * opens the conversation in place. Chat is the reliable channel: the trainee
 * sees messages here even when push notifications are off on their device.
 */
import { useState } from "react";
import { useCoach } from "../../hooks/useCoach";
import { EmptyState } from "../ui";
import { CoachChat } from "./CoachChat";
import { relativeTimeHe } from "../../utils/date";

export function TraineeChatPanel() {
  const { myRelationships, chatThreads, chatUnreadByRelationship, clearChatUnread, refreshChatUnread } =
    useCoach();
  const [openId, setOpenId] = useState<string | null>(null);

  const activeCoaches = myRelationships.filter((r) => r.status === "active");
  const openRelationship = activeCoaches.find((r) => r.id === openId);

  if (openRelationship) {
    return (
      <div className="section animate-enter">
        <button
          type="button"
          className="ghost"
          onClick={() => setOpenId(null)}
          style={{ padding: "4px 10px", fontSize: 13, marginBottom: 8 }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle" }}>
            arrow_forward
          </span>
          חזרה לרשימת המאמנים
        </button>
        <CoachChat
          relationshipId={openRelationship.id}
          counterpartName={openRelationship.coach_username ?? "המאמן"}
          role="trainee"
          onActivity={() => {
            clearChatUnread(openRelationship.id);
            void refreshChatUnread();
          }}
        />
      </div>
    );
  }

  return (
    <div className="section animate-enter">
      <h2 style={{ marginBottom: 14 }}>
        <span className="material-symbols-outlined">forum</span>
        שיחה עם המאמן
      </h2>

      {activeCoaches.length === 0 ? (
        <EmptyState
          icon="chat_bubble"
          title="אין מאמן מחובר"
          message="כשמאמן יתחבר אליכם, תוכלו לשוחח איתו כאן — גם בלי התראות"
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {activeCoaches.map((rel) => {
            const thread = chatThreads.find((t) => t.relationship_id === rel.id);
            const unread = chatUnreadByRelationship[rel.id] ?? 0;
            return (
              <button
                key={rel.id}
                type="button"
                onClick={() => setOpenId(rel.id)}
                className="premium-card"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 16px",
                  textAlign: "right",
                  cursor: "pointer",
                  background: "var(--surface-card)",
                  width: "100%",
                }}
              >
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: "50%",
                    background: "var(--coach-soft)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <span className="material-symbols-outlined" style={{ color: "var(--coach-accent)", fontSize: 20 }}>
                    fitness_center
                  </span>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>{rel.coach_username ?? "המאמן"}</div>
                  <div
                    style={{
                      fontSize: 13,
                      color: "var(--on-surface-var)",
                      marginTop: 2,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {thread?.last_body
                      ? `${thread.last_from_me ? "אתה: " : ""}${thread.last_body}`
                      : "אין הודעות עדיין — כתבו הודעה ראשונה"}
                  </div>
                </div>
                {thread?.last_message_at && (
                  <span style={{ fontSize: 11, color: "var(--on-surface-var)", flexShrink: 0 }}>
                    {relativeTimeHe(thread.last_message_at)}
                  </span>
                )}
                {unread > 0 && <span className="chat-unread-badge">{unread}</span>}
                <span className="material-symbols-outlined" style={{ color: "var(--outline)", fontSize: 18 }}>
                  chevron_left
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
