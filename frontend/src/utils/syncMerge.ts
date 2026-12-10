/**
 * Merge local and remote sync payloads so pulls never blindly wipe devices.
 */
import type {
  BodyMetrics,
  DailyEntry,
  DailyTrackerState,
  DayLog,
  Meal,
  SavedRecipe,
  UserProduct,
  WeightLogEntry,
} from "../types";
import type { PersonalPlanRecord } from "../types/personalPlan";
import type { WorkoutLogState, WorkoutSession } from "../types/workout";
import { todayStr } from "./date";
import { generateId } from "./id";

const DEFAULT_TARGET = 2000;
export const HISTORY_RETENTION_DAYS = 3650;
export const MAX_HISTORY_DAYS = HISTORY_RETENTION_DAYS;

function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Upper bound on deletion markers kept per day (oldest dropped first). */
const MAX_DELETED_IDS_PER_DAY = 300;

function readDeletedIds(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const ids = (raw as { deletedIds?: unknown }).deletedIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

export function unionDeletedIds(...lists: (string[] | undefined)[]): string[] {
  const merged = Array.from(new Set(lists.flatMap((l) => l ?? [])));
  return merged.slice(-MAX_DELETED_IDS_PER_DAY);
}

function withDeletedIds<T extends object>(obj: T, ids: string[]): T & { deletedIds?: string[] } {
  return ids.length > 0 ? { ...obj, deletedIds: ids } : obj;
}

function mergeEntryLists(a: DailyEntry[], b: DailyEntry[], deleted: string[] = []): DailyEntry[] {
  const gone = new Set(deleted);
  const map = new Map<string, DailyEntry>();
  for (const e of [...a, ...b]) {
    if (!e?.id || gone.has(e.id)) continue;
    const cur = map.get(e.id);
    if (!cur || (e.addedAt ?? 0) >= (cur.addedAt ?? 0)) map.set(e.id, e);
  }
  return Array.from(map.values()).sort((x, y) => x.addedAt - y.addedAt);
}

/** Interpret stored tracker blob (handles legacy/sync payloads missing `date`). */
export function coerceDailyTrackerState(raw: unknown): DailyTrackerState {
  const today = todayStr();
  if (!raw || typeof raw !== "object") {
    return { date: today, targetCalories: DEFAULT_TARGET, entries: [] };
  }
  const p = raw as Partial<DailyTrackerState>;
  const storedDate =
    typeof p.date === "string" && isIsoDate(p.date) ? p.date : today;
  const entries = Array.isArray(p.entries) ? p.entries : [];
  const entriesForToday =
    storedDate === today ? entries.filter((e) => e && typeof e.id === "string") : [];
  const target =
    typeof p.targetCalories === "number" && p.targetCalories > 0
      ? Math.floor(p.targetCalories)
      : DEFAULT_TARGET;
  const stepsToday =
    typeof (p as { stepsToday?: unknown }).stepsToday === "number" &&
    (p as { stepsToday: number }).stepsToday >= 0
      ? (p as { stepsToday: number }).stepsToday
      : undefined;
  const stepsGoal =
    typeof (p as { stepsGoal?: unknown }).stepsGoal === "number" &&
    (p as { stepsGoal: number }).stepsGoal > 0
      ? (p as { stepsGoal: number }).stepsGoal
      : undefined;

  const deletedIds = storedDate === today ? readDeletedIds(p) : [];
  const gone = new Set(deletedIds);

  return withDeletedIds(
    {
      date: today,
      targetCalories: target,
      entries: entriesForToday.filter((e) => !gone.has(e.id)),
      ...(stepsToday !== undefined ? { stepsToday } : {}),
      ...(stepsGoal !== undefined ? { stepsGoal } : {}),
    },
    deletedIds
  );
}

/** Merge two tracker blobs from local + server for the same user. */
export function mergeDailyTrackerBlobs(localRaw: unknown, remoteRaw: unknown): DailyTrackerState {
  const today = todayStr();
  const L = coerceDailyTrackerState(localRaw);
  const R = coerceDailyTrackerState(remoteRaw);
  const mergedTarget =
    L.targetCalories !== DEFAULT_TARGET
      ? L.targetCalories
      : R.targetCalories !== DEFAULT_TARGET
        ? R.targetCalories
        : DEFAULT_TARGET;
  // Prefer the higher step count (most recently active device wins)
  const mergedSteps =
    L.stepsToday !== undefined && R.stepsToday !== undefined
      ? Math.max(L.stepsToday, R.stepsToday)
      : (L.stepsToday ?? R.stepsToday);
  const mergedStepsGoal = L.stepsGoal ?? R.stepsGoal;

  const deletedIds = unionDeletedIds(L.deletedIds, R.deletedIds);

  return withDeletedIds(
    {
      date: today,
      targetCalories: mergedTarget,
      entries: mergeEntryLists(L.entries, R.entries, deletedIds),
      ...(mergedSteps !== undefined ? { stepsToday: mergedSteps } : {}),
      ...(mergedStepsGoal !== undefined ? { stepsGoal: mergedStepsGoal } : {}),
    },
    deletedIds
  );
}

export function extractHistoricalDayLogFromTracker(raw: unknown): DayLog | null {
  const today = todayStr();
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as Partial<DailyTrackerState>;
  if (typeof payload.date !== "string" || payload.date >= today) return null;
  if (!Array.isArray(payload.entries)) return null;
  const deletedIds = readDeletedIds(payload);
  const gone = new Set(deletedIds);
  const entries = payload.entries.filter((e) => e && typeof e.id === "string" && !gone.has(e.id));
  const steps =
    typeof payload.stepsToday === "number" ? Math.max(0, Math.floor(payload.stepsToday)) : undefined;
  const stepsGoal =
    typeof payload.stepsGoal === "number" ? Math.max(0, Math.floor(payload.stepsGoal)) : undefined;
  if (entries.length === 0 && !(steps != null && steps > 0)) return null;
  const target =
    typeof payload.targetCalories === "number" && payload.targetCalories > 0
      ? Math.floor(payload.targetCalories)
      : DEFAULT_TARGET;
  return withDeletedIds(
    {
      date: payload.date,
      targetCalories: target,
      entries,
      ...(steps != null ? { stepsToday: steps } : {}),
      ...(stepsGoal != null ? { stepsGoal } : {}),
    },
    deletedIds
  );
}

function mergeDayLogs(a: DayLog[], b: DayLog[]): DayLog[] {
  const byDate = new Map<string, DayLog>();
  for (const log of [...a, ...b]) {
    if (!log?.date) continue;
    const prev = byDate.get(log.date);
    if (!prev) {
      const deletedIds = readDeletedIds(log);
      byDate.set(
        log.date,
        withDeletedIds(
          {
            date: log.date,
            targetCalories: log.targetCalories,
            entries: mergeEntryLists(log.entries ?? [], [], deletedIds),
            ...(typeof log.stepsToday === "number" ? { stepsToday: log.stepsToday } : {}),
            ...(typeof log.stepsGoal === "number" ? { stepsGoal: log.stepsGoal } : {}),
          },
          deletedIds
        )
      );
      continue;
    }
    const deletedIds = unionDeletedIds(prev.deletedIds, readDeletedIds(log));
    const stepsCandidates = [prev.stepsToday, log.stepsToday].filter(
      (n): n is number => typeof n === "number"
    );
    byDate.set(
      log.date,
      withDeletedIds(
        {
          date: log.date,
          targetCalories: Math.max(prev.targetCalories, log.targetCalories),
          entries: mergeEntryLists(prev.entries, log.entries ?? [], deletedIds),
          ...(stepsCandidates.length
            ? { stepsToday: Math.max(...stepsCandidates) }
            : {}),
          ...(prev.stepsGoal ?? log.stepsGoal
            ? { stepsGoal: prev.stepsGoal ?? log.stepsGoal }
            : {}),
        },
        deletedIds
      )
    );
  }
  return Array.from(byDate.values()).sort((x, y) => y.date.localeCompare(x.date));
}

export function mergeHistoryBlobs(localRaw: unknown, remoteRaw: unknown): DayLog[] {
  const parse = (raw: unknown): DayLog[] =>
    Array.isArray(raw) ? (raw.filter((x) => x?.date) as DayLog[]) : [];
  return mergeDayLogs(parse(localRaw), parse(remoteRaw)).slice(0, HISTORY_RETENTION_DAYS);
}

type WorkoutSyncBlob = {
  targetSessions?: number;
  lastPromptWeek?: string | null;
  weeklyFeatureSeen?: boolean;
  plannedDays?: string[];
  entries?: Array<{
    id: string;
    type: string;
    durationMin: number;
    date: string;
    addedAt: number;
  }>;
};

export function mergeWorkoutBlobs(localRaw: unknown, remoteRaw: unknown): WorkoutSyncBlob {
  const parse = (raw: unknown): WorkoutSyncBlob => {
    if (!raw || typeof raw !== "object") return {};
    return raw as WorkoutSyncBlob;
  };
  const L = parse(localRaw);
  const R = parse(remoteRaw);
  const map = new Map<string, NonNullable<WorkoutSyncBlob["entries"]>[number]>();
  for (const e of [...(L.entries ?? []), ...(R.entries ?? [])]) {
    if (!e?.id || !e?.date) continue;
    const cur = map.get(e.id);
    if (!cur || (e.addedAt ?? 0) >= (cur.addedAt ?? 0)) map.set(e.id, e);
  }
  return {
    targetSessions: Math.max(1, Math.floor((R.targetSessions ?? L.targetSessions ?? 3))),
    lastPromptWeek: R.lastPromptWeek ?? L.lastPromptWeek ?? null,
    weeklyFeatureSeen: Boolean(R.weeklyFeatureSeen ?? L.weeklyFeatureSeen),
    plannedDays: Array.isArray(R.plannedDays) ? R.plannedDays : Array.isArray(L.plannedDays) ? L.plannedDays : [],
    entries: Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function mergeRecipeBlobs(localRaw: unknown, remoteRaw: unknown): SavedRecipe[] {
  const parse = (raw: unknown): SavedRecipe[] =>
    Array.isArray(raw) ? (raw.filter((r) => r?.id) as SavedRecipe[]) : [];
  const map = new Map<string, SavedRecipe>();
  for (const r of [...parse(localRaw), ...parse(remoteRaw)]) {
    const prev = map.get(r.id);
    if (!prev || r.savedAt >= prev.savedAt) map.set(r.id, r);
  }
  return Array.from(map.values()).sort((a, b) => b.savedAt - a.savedAt);
}

function isMeal(x: unknown): x is Meal {
  return (
    x !== null &&
    typeof x === "object" &&
    typeof (x as Meal).id === "string" &&
    typeof (x as Meal).name === "string"
  );
}

function defaultMeals(): Meal[] {
  return [{ id: generateId("meal_"), name: "ארוחת בוקר" }];
}

export function mergeMealBlobs(localRaw: unknown, remoteRaw: unknown): Meal[] {
  const parse = (raw: unknown): Meal[] => {
    if (!Array.isArray(raw)) return [];
    const meals = raw.filter(isMeal);
    return meals.length > 0 ? meals : [];
  };
  const map = new Map<string, Meal>();
  for (const m of [...parse(localRaw), ...parse(remoteRaw)]) {
    map.set(m.id, m);
  }
  const merged = Array.from(map.values());
  return merged.length > 0 ? merged : defaultMeals();
}

// ── Personal products library ──────────────────────────────
function isUserProduct(x: unknown): x is UserProduct {
  if (!x || typeof x !== "object") return false;
  const p = x as Partial<UserProduct>;
  return (
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    typeof p.servingValue === "number" &&
    typeof p.calories === "number"
  );
}

export function mergeProductBlobs(localRaw: unknown, remoteRaw: unknown): UserProduct[] {
  const parse = (raw: unknown): UserProduct[] =>
    Array.isArray(raw) ? raw.filter(isUserProduct) : [];
  const map = new Map<string, UserProduct>();
  for (const p of [...parse(localRaw), ...parse(remoteRaw)]) {
    const prev = map.get(p.id);
    if (!prev || p.addedAt >= prev.addedAt) map.set(p.id, p);
  }
  return Array.from(map.values()).sort((a, b) => b.addedAt - a.addedAt);
}

// ── Body metrics + weight log ──────────────────────────────
function isWeightLogEntry(x: unknown): x is WeightLogEntry {
  if (!x || typeof x !== "object") return false;
  const e = x as Partial<WeightLogEntry>;
  return (
    typeof e.date === "string" &&
    isIsoDate(e.date) &&
    typeof e.weightKg === "number" &&
    Number.isFinite(e.weightKg) &&
    e.weightKg > 0
  );
}

function isBodyMetrics(x: unknown): x is BodyMetrics {
  if (!x || typeof x !== "object") return false;
  const m = x as Partial<BodyMetrics>;
  return (
    typeof m.heightCm === "number" &&
    typeof m.startWeightKg === "number" &&
    typeof m.currentWeightKg === "number" &&
    Array.isArray(m.log)
  );
}

/** Merge log entries by date — latest weight per date wins. */
function mergeWeightLog(a: WeightLogEntry[], b: WeightLogEntry[]): WeightLogEntry[] {
  const map = new Map<string, WeightLogEntry>();
  for (const e of [...a, ...b]) {
    if (!isWeightLogEntry(e)) continue;
    map.set(e.date, e);
  }
  return Array.from(map.values()).sort((x, y) => x.date.localeCompare(y.date));
}

/**
 * Body metrics is a single object (not a list). When merging, prefer
 * the side with the more recent `updatedAt`, but always merge the
 * weight logs together so no measurements are lost.
 */
export function mergeBodyBlobs(localRaw: unknown, remoteRaw: unknown): BodyMetrics | null {
  const L = isBodyMetrics(localRaw) ? localRaw : null;
  const R = isBodyMetrics(remoteRaw) ? remoteRaw : null;
  if (!L && !R) return null;
  if (L && !R) return { ...L, log: mergeWeightLog(L.log, []) };
  if (!L && R) return { ...R, log: mergeWeightLog([], R.log) };

  const Lnn = L as BodyMetrics;
  const Rnn = R as BodyMetrics;
  const winner = (Lnn.updatedAt ?? 0) >= (Rnn.updatedAt ?? 0) ? Lnn : Rnn;
  const mergedLog = mergeWeightLog(Lnn.log, Rnn.log);
  const last = mergedLog.length > 0 ? mergedLog[mergedLog.length - 1] : null;
  return {
    ...winner,
    log: mergedLog,
    currentWeightKg: last ? last.weightKg : winner.currentWeightKg,
  };
}

function isPersonalPlanRecord(x: unknown): x is PersonalPlanRecord {
  if (!x || typeof x !== "object") return false;
  const r = x as Partial<PersonalPlanRecord>;
  return (
    typeof r.completedAt === "number" &&
    r.answers != null &&
    typeof r.answers === "object" &&
    r.result != null &&
    typeof r.result === "object"
  );
}

/** Keep the plan with the latest `completedAt`. */
export function mergePersonalPlanBlobs(
  localRaw: unknown,
  remoteRaw: unknown
): PersonalPlanRecord | null {
  const L = isPersonalPlanRecord(localRaw) ? localRaw : null;
  const R = isPersonalPlanRecord(remoteRaw) ? remoteRaw : null;
  if (!L && !R) return null;
  if (L && !R) return L;
  if (!L && R) return R;
  if (L && R) {
    return L.completedAt >= R.completedAt ? L : R;
  }
  return null;
}

/**
 * Workout sessions merge by id; when the same session exists on both sides the
 * most recently edited copy wins. Nothing is deleted by a pull.
 */
export function mergeWorkoutLogBlobs(localRaw: unknown, remoteRaw: unknown): WorkoutLogState {
  const parse = (raw: unknown): WorkoutSession[] => {
    if (!raw || typeof raw !== "object") return [];
    const sessions = (raw as { sessions?: unknown }).sessions;
    if (!Array.isArray(sessions)) return [];
    return sessions.filter(
      (session): session is WorkoutSession =>
        Boolean(session) &&
        typeof (session as WorkoutSession).id === "string" &&
        typeof (session as WorkoutSession).date === "string"
    );
  };
  const map = new Map<string, WorkoutSession>();
  for (const session of [...parse(localRaw), ...parse(remoteRaw)]) {
    const current = map.get(session.id);
    if (!current || (session.updatedAt ?? 0) >= (current.updatedAt ?? 0)) {
      map.set(session.id, session);
    }
  }
  return {
    version: 1,
    sessions: Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date)),
  };
}
