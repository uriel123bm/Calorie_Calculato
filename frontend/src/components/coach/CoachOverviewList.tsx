/**
 * "היום במבט" — today's numbers for every trainee, in one list.
 *
 * Ordered so the trainees who need a nudge come first: no log today, then
 * anyone over their calorie target, then everyone else.
 */
import { LoadingSkeleton } from "../ui";
import type { TraineeListItem } from "../../services/coachApi";
import { statusLabel, type TraineeTodayRow } from "../../utils/coachOverview";

interface CoachOverviewListProps {
  trainees: TraineeListItem[];
  rows: TraineeTodayRow[];
  loading: boolean;
  busyId: string | null;
  onSelect: (trainee: TraineeListItem) => void;
  onRemove: (trainee: TraineeListItem) => void;
}

const STATUS_STYLE: Record<TraineeTodayRow["status"], { color: string; background: string }> = {
  "no-log": { color: "var(--danger)", background: "#fce8e8" },
  over: { color: "var(--warn)", background: "#fff4e0" },
  "on-track": { color: "var(--coach-accent)", background: "var(--coach-soft)" },
};

export function CoachOverviewList({
  trainees,
  rows,
  loading,
  busyId,
  onSelect,
  onRemove,
}: CoachOverviewListProps) {
  if (loading && rows.length === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {[1, 2, 3].map((n) => <LoadingSkeleton key={n} height={104} borderRadius={14} />)}
      </div>
    );
  }

  const rowById = new Map(rows.map((row) => [row.traineeId, row]));
  // Keep the server's attention order, then append anyone the overview has
  // not returned yet (e.g. first load) so nobody disappears from the list.
  const ordered = [
    ...rows
      .map((row) => trainees.find((t) => t.trainee_id === row.traineeId))
      .filter((t): t is TraineeListItem => t != null),
    ...trainees.filter((t) => !rowById.has(t.trainee_id)),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {ordered.map((trainee) => {
        const row = rowById.get(trainee.trainee_id);
        const pct =
          row && row.targetCalories > 0
            ? Math.min(100, Math.round((row.calories / row.targetCalories) * 100))
            : row && row.calories > 0
              ? 100
              : 0;
        const statusStyle = STATUS_STYLE[row?.status ?? "on-track"];

        return (
          <div
            key={trainee.trainee_id}
            className="premium-card"
            style={{ padding: "12px 14px", display: "flex", alignItems: "flex-start", gap: 8 }}
          >
            <button
              type="button"
              onClick={() => onSelect(trainee)}
              aria-label={`פתח את ${trainee.username}`}
              style={{
                flex: 1, minWidth: 0, border: "none", background: "transparent",
                padding: 0, color: "inherit", font: "inherit", textAlign: "right",
                display: "flex", flexDirection: "column", gap: 8, cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%" }}>
                <div style={{
                  width: 38, height: 38, borderRadius: "50%", background: "var(--coach-soft)",
                  display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                }}>
                  <span className="material-symbols-outlined" style={{ color: "var(--coach-accent)", fontSize: 21 }}>person</span>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {trainee.username}
                  </div>
                  {row && (
                    <div style={{ fontSize: 12, color: "var(--on-surface-var)", marginTop: 1 }}>
                      {row.calories.toLocaleString("he-IL")}
                      {row.targetCalories > 0 ? ` / ${row.targetCalories.toLocaleString("he-IL")}` : ""} קל׳
                    </div>
                  )}
                </div>
                <span className="material-symbols-outlined" aria-hidden="true" style={{ color: "var(--outline)", fontSize: 20, flexShrink: 0 }}>
                  chevron_left
                </span>
              </div>

              <div
                aria-hidden="true"
                style={{ height: 6, borderRadius: "var(--radius-pill)", background: "var(--surface-alt)", overflow: "hidden", width: "100%" }}
              >
                <div style={{
                  height: "100%", width: `${pct}%`,
                  background: row?.status === "over" ? "var(--warn)" : row?.status === "no-log" ? "var(--outline)" : "var(--coach-accent)",
                  transition: "width 300ms var(--ease-spring)",
                }} />
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: "var(--on-surface-var)", width: "100%" }}>
                <span style={{
                  fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: "var(--radius-pill)",
                  color: statusStyle.color, background: statusStyle.background,
                }}>
                  {row ? statusLabel(row) : "טוען נתונים"}
                </span>
                {row ? (
                  <>
                    <span>חלבון {row.protein}{row.proteinTarget > 0 ? `/${row.proteinTarget}` : ""} ג׳</span>
                    <span>צעדים {row.steps.toLocaleString("he-IL")}</span>
                    {row.stale && <span style={{ color: "var(--warn)" }}>נתונים לא מסונכרנים</span>}
                  </>
                ) : (
                  <span>אין נתוני היום עדיין</span>
                )}
              </div>
            </button>

            <button
              type="button"
              className="ghost"
              disabled={busyId === trainee.relationship_id}
              aria-label={`הסר את ${trainee.username}`}
              title="הסר מתאמן"
              onClick={() => onRemove(trainee)}
              style={{ padding: "4px 6px", flexShrink: 0, color: "var(--danger)", borderColor: "transparent" }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 18 }}>person_remove</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
