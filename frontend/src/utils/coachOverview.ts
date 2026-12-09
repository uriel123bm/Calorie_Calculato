/**
 * Turns the coach overview payload (one row per trainee, with the tracker blob
 * and the last week of history) into today's numbers plus a status the coach
 * can act on: did not log, over the calorie target, or on track.
 */
import type { TraineeOverviewItem } from "../services/coachApi";
import { parseCoachDays, sumMeals } from "./coachDays";
import { todayStr } from "./date";

export type TraineeTodayStatus = "no-log" | "over" | "on-track";

export interface TraineeTodayRow {
  traineeId: string;
  relationshipId: string;
  username: string;
  email: string;
  calories: number;
  targetCalories: number;
  protein: number;
  proteinTarget: number;
  steps: number;
  stepsGoal: number;
  hasLog: boolean;
  overBy: number;
  /** Whole days since the last day with data, when today is empty. */
  daysSinceLastLog: number | null;
  status: TraineeTodayStatus;
  /** The trainee's data has not synced for over a day. */
  stale: boolean;
}

const DEFAULT_STEPS_GOAL = 10000;

function acceptedTarget(item: TraineeOverviewItem, goalType: string): number {
  const match = item.goals.find((g) => g.goal_type === goalType && g.status === "accepted");
  return match ? match.target_value : 0;
}

function dayDiff(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00`);
  const b = Date.parse(`${toIso}T00:00:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function buildTraineeTodayRow(
  item: TraineeOverviewItem,
  today = todayStr(),
  now = Date.now()
): TraineeTodayRow {
  const days = parseCoachDays({ tracker: item.tracker, history: item.recent_history });
  const todayLog = days.get(today);
  const entries = todayLog?.entries ?? [];
  const totals = sumMeals(entries);
  const steps = todayLog?.stepsToday ?? 0;
  const hasLog = entries.length > 0 || steps > 0;

  const targetCalories =
    (todayLog?.targetCalories ?? 0) > 0
      ? (todayLog?.targetCalories ?? 0)
      : acceptedTarget(item, "calories");
  const proteinTarget = acceptedTarget(item, "protein");
  const stepsGoal =
    (todayLog?.stepsGoal ?? 0) > 0
      ? (todayLog?.stepsGoal ?? 0)
      : acceptedTarget(item, "steps") || DEFAULT_STEPS_GOAL;

  // 5% headroom before a day counts as an overshoot, not a rounding wobble.
  const overBy =
    targetCalories > 0 && totals.calories > targetCalories * 1.05
      ? Math.round(totals.calories - targetCalories)
      : 0;

  let daysSinceLastLog: number | null = null;
  if (!hasLog) {
    const pastDates = [...days.values()]
      .filter((day) => day.date !== today && (day.entries.length > 0 || (day.stepsToday ?? 0) > 0))
      .map((day) => day.date)
      .sort();
    const last = pastDates[pastDates.length - 1];
    if (last) daysSinceLastLog = Math.max(0, dayDiff(last, today));
  }

  const status: TraineeTodayStatus = !hasLog ? "no-log" : overBy > 0 ? "over" : "on-track";
  const updatedAt = item.updated_at ? Date.parse(item.updated_at) : NaN;
  const stale = Number.isFinite(updatedAt) && now - updatedAt > 24 * 60 * 60 * 1000;

  return {
    traineeId: item.trainee_id,
    relationshipId: item.relationship_id,
    username: item.username,
    email: item.email,
    calories: Math.round(totals.calories),
    targetCalories: Math.round(targetCalories),
    protein: Math.round(totals.protein),
    proteinTarget: Math.round(proteinTarget),
    steps,
    stepsGoal: Math.round(stepsGoal),
    hasLog,
    overBy,
    daysSinceLastLog,
    status,
    stale,
  };
}

const STATUS_ORDER: Record<TraineeTodayStatus, number> = {
  "no-log": 0,
  over: 1,
  "on-track": 2,
};

/** Trainees who need attention first: no log today, then overshoot, then the rest. */
export function buildTraineeTodayRows(
  items: TraineeOverviewItem[],
  today = todayStr(),
  now = Date.now()
): TraineeTodayRow[] {
  return items
    .map((item) => buildTraineeTodayRow(item, today, now))
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.username.localeCompare(b.username, "he")
    );
}

/** Short Hebrew label for a trainee's status chip. */
export function statusLabel(row: TraineeTodayRow): string {
  if (row.status === "no-log") {
    if (row.daysSinceLastLog === 1) return "לא דיווח היום · דיווח אתמול";
    if (row.daysSinceLastLog && row.daysSinceLastLog > 1) {
      return `לא דיווח היום · ${row.daysSinceLastLog} ימים`;
    }
    return "לא דיווח היום";
  }
  if (row.status === "over") {
    return `חריגה ${row.overBy.toLocaleString("he-IL")} קל׳`;
  }
  return "בדרך ליעד";
}
