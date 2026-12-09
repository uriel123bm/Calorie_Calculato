/**
 * Coach-side feed of goal answers: a trainee accepted or rejected a proposed
 * goal. Each row stays until the coach marks it read.
 */
import type { GoalNotice, GoalType } from "../../services/coachApi";
import { relativeTimeHe } from "../../utils/date";

const GOAL_LABELS: Record<GoalType, string> = {
  calories: "קלוריות",
  protein: "חלבון",
  carbs: "פחמימות",
  fat: "שומן",
  consistency: "עקביות",
  steps: "צעדים",
};

function goalValue(notice: GoalNotice): string {
  const n = Math.round(notice.target_value).toLocaleString("he-IL");
  if (notice.goal_type === "calories") return `${n} קל׳`;
  if (notice.goal_type === "steps") return `${n} צעדים`;
  return `${n} ${notice.unit || "ג׳"}`;
}

interface GoalNoticesBannerProps {
  notices: GoalNotice[];
  onAcknowledge: (noticeId: string) => void;
}

export function GoalNoticesBanner({ notices, onAcknowledge }: GoalNoticesBannerProps) {
  if (notices.length === 0) return null;

  return (
    <div className="section animate-enter" style={{ background: "var(--coach-soft)", borderColor: "var(--coach-border)" }}>
      <h2 style={{ marginBottom: 12, color: "var(--coach-accent)" }}>
        <span className="material-symbols-outlined">notifications_active</span>
        עדכוני יעדים ({notices.length})
      </h2>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {notices.map((notice) => {
          const accepted = notice.kind === "goal_accepted";
          return (
            <div
              key={notice.id}
              style={{
                display: "flex", alignItems: "center", gap: 10,
                background: "var(--surface-card)", borderRadius: "var(--radius-xs)",
                border: "1px solid var(--coach-border)", padding: "8px 12px",
              }}
            >
              <span
                className="material-symbols-outlined"
                aria-hidden="true"
                style={{ fontSize: 20, color: accepted ? "var(--success, #2e7d32)" : "var(--danger)", flexShrink: 0 }}
              >
                {accepted ? "check_circle" : "cancel"}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {notice.trainee_username} {accepted ? "אישר" : "דחה"} יעד{" "}
                  {GOAL_LABELS[notice.goal_type] ?? notice.goal_type}: {goalValue(notice)}
                </div>
                <div style={{ fontSize: 11, color: "var(--on-surface-var)", marginTop: 2 }}>
                  {relativeTimeHe(notice.created_at)}
                </div>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => onAcknowledge(notice.id)}
                aria-label="סמן כנקרא"
                style={{ padding: "2px 8px", fontSize: 12, flexShrink: 0 }}
              >
                נקרא
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
