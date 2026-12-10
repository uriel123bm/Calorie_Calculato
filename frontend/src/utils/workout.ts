/**
 * Pure helpers for workout tracking: building a session from the template,
 * reading what was actually performed, and comparing against the previous
 * session of the same exercise.
 *
 * A set is "performed" once it has reps. There is no per-set state: the
 * done / partial / not-done states live on the whole workout, the way his
 * plan app records it.
 */
import type {
  WorkoutExercise,
  WorkoutSession,
  WorkoutSessionStatus,
  WorkoutSet,
  WorkoutTemplate,
} from "../types/workout";
import { generateId } from "./id";

export const SESSION_STATUS_OPTIONS: { id: WorkoutSessionStatus; label: string }[] = [
  { id: "not_done", label: "לא בוצע" },
  { id: "full", label: "בוצע במלואו" },
  { id: "partial", label: "בוצע חלקית" },
];

export const WEEKDAY_LABELS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

export function createSet(): WorkoutSet {
  return { id: generateId("wset_"), weightKg: null, reps: null };
}

/** A set counts as performed once it has reps. Bodyweight sets keep weight 0. */
export function isSetPerformed(set: WorkoutSet): boolean {
  return typeof set.reps === "number" && set.reps > 0;
}

function plannedRepsList(reps: number | "max", sets: number): (number | "max")[] {
  return Array.from({ length: Math.max(1, sets) }, () => reps);
}

export function buildSessionFromTemplate(
  template: WorkoutTemplate,
  date: string,
  previousSessions: WorkoutSession[] = [],
  now: number = Date.now()
): WorkoutSession {
  return {
    id: generateId("wsess_"),
    date,
    templateId: template.id,
    name: template.name,
    startedAt: now,
    updatedAt: now,
    status: "not_done",
    exercises: template.exercises.map((item) => {
      const previous = findPreviousExercise(previousSessions, item.name, date);
      const setCount = Math.max(1, item.sets);
      const sets = Array.from({ length: setCount }, (_, index) => {
        const before = previous?.exercise.sets[index];
        return {
          id: generateId("wset_"),
          weightKg: before && typeof before.weightKg === "number" ? before.weightKg : null,
          reps: before && typeof before.reps === "number" ? before.reps : null,
        };
      });
      return {
        id: generateId("wex_"),
        name: item.name,
        ...(item.muscle ? { muscle: item.muscle } : {}),
        ...(item.note ? { note: item.note } : {}),
        restSec: item.restSec,
        plannedReps: plannedRepsList(item.reps, setCount),
        sets,
        source: "template" as const,
        ...(item.alternatives ? { alternatives: item.alternatives } : {}),
        ...(previous ? { prefilledFrom: previous.session.date } : {}),
      };
    }),
  };
}

export function buildCustomExercise(name: string, sets: number, restSec: number): WorkoutExercise {
  const setCount = Math.max(1, Math.min(12, Math.floor(sets)));
  return {
    id: generateId("wex_"),
    name: name.trim(),
    restSec: Math.max(0, Math.floor(restSec)),
    plannedReps: Array.from({ length: setCount }, () => "max" as const),
    sets: Array.from({ length: setCount }, () => createSet()),
    source: "custom",
  };
}

export function exerciseBest(exercise: WorkoutExercise): { maxWeight: number; maxReps: number } {
  let maxWeight = 0;
  let maxReps = 0;
  for (const set of exercise.sets) {
    if (!isSetPerformed(set)) continue;
    if (typeof set.weightKg === "number" && set.weightKg > maxWeight) maxWeight = set.weightKg;
    if (typeof set.reps === "number" && set.reps > maxReps) maxReps = set.reps;
  }
  return { maxWeight, maxReps };
}

export interface SetCounts {
  total: number;
  performed: number;
}

export function setCounts(exercise: WorkoutExercise): SetCounts {
  return {
    total: exercise.sets.length,
    performed: exercise.sets.filter(isSetPerformed).length,
  };
}

export function sessionSetTotals(session: WorkoutSession): SetCounts {
  return session.exercises.reduce<SetCounts>(
    (acc, exercise) => {
      const counts = setCounts(exercise);
      acc.total += counts.total;
      acc.performed += counts.performed;
      return acc;
    },
    { total: 0, performed: 0 }
  );
}

/** The first set of this exercise that still has no numbers, if any. */
export function nextOpenSet(exercise: WorkoutExercise): WorkoutSet | null {
  return exercise.sets.find((set) => !isSetPerformed(set)) ?? null;
}

/** Did anything in this session actually happen? */
export function isSessionTrained(session: WorkoutSession): boolean {
  return sessionSetTotals(session).performed > 0;
}

/** A session with no numbers at all is a leftover shell. */
export function isSessionEmpty(session: WorkoutSession): boolean {
  return !session.exercises.some((exercise) =>
    exercise.sets.some(
      (set) => isSetPerformed(set) || (typeof set.weightKg === "number" && set.weightKg > 0)
    )
  );
}

/** Most recent earlier session that has the same exercise with real numbers. */
export function findPreviousExercise(
  sessions: WorkoutSession[],
  exerciseName: string,
  beforeDate: string
): { session: WorkoutSession; exercise: WorkoutExercise } | null {
  const wanted = exerciseName.trim();
  const candidates = sessions
    .filter((session) => session.date < beforeDate)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
  for (const session of candidates) {
    const exercise = session.exercises.find((ex) => ex.name.trim() === wanted);
    if (!exercise) continue;
    const best = exerciseBest(exercise);
    if (best.maxWeight > 0 || best.maxReps > 0) return { session, exercise };
  }
  return null;
}

export type WorkoutComparison =
  | { kind: "weight"; from: number; to: number; date: string }
  | { kind: "reps"; from: number; to: number; date: string };

/**
 * One improvement only, and only when today's numbers really beat the previous
 * session of the same exercise. Nothing is returned when there is nothing to
 * compare against.
 */
export function compareToPrevious(
  exercise: WorkoutExercise,
  previous: { session: WorkoutSession; exercise: WorkoutExercise } | null
): WorkoutComparison | null {
  if (!previous) return null;
  const today = exerciseBest(exercise);
  const before = exerciseBest(previous.exercise);
  if (today.maxWeight > 0 && before.maxWeight > 0 && today.maxWeight > before.maxWeight) {
    return { kind: "weight", from: before.maxWeight, to: today.maxWeight, date: previous.session.date };
  }
  if (today.maxReps > 0 && before.maxReps > 0 && today.maxReps > before.maxReps) {
    return { kind: "reps", from: before.maxReps, to: today.maxReps, date: previous.session.date };
  }
  return null;
}

export function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function formatShortDate(dateStr: string): string {
  const [, month, day] = dateStr.split("-");
  return `${Number(day)}.${Number(month)}`;
}

export function formatComparison(comparison: WorkoutComparison): string {
  const unit = comparison.kind === "weight" ? "ק״ג" : "חזרות";
  return `עלית מ-${formatNumber(comparison.from)} ל-${formatNumber(comparison.to)} ${unit} לעומת האימון הקודם (${formatShortDate(comparison.date)})`;
}

/** "3 סטים · 10 חזרות" */
export function setsLabel(exercise: WorkoutExercise): string {
  const targets = Array.from(
    new Set(exercise.plannedReps.map((reps) => (reps === "max" ? "מקסימום" : String(reps))))
  );
  const reps = targets.length === 1 ? targets[0] : targets.join("/");
  return `${exercise.sets.length} סטים · ${reps} חזרות`;
}

/** "60 שנ׳ מנוחה" */
export function restLabel(exercise: WorkoutExercise): string {
  return exercise.restSec > 0 ? `${exercise.restSec} שנ׳ מנוחה` : "בלי מנוחה";
}

/** Collapsed row line: sets, reps and rest, the way his plan app shows it. */
export function exerciseMeta(exercise: WorkoutExercise): string {
  return `${setsLabel(exercise)} · ${restLabel(exercise)}`;
}

/** Sunday → Saturday of the week that contains `dateStr`. */
export function weekDates(dateStr: string): string[] {
  const [year, month, day] = dateStr.split("-").map(Number);
  const start = new Date(year, month - 1, day);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, index) => {
    const current = new Date(start);
    current.setDate(start.getDate() + index);
    return `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(
      current.getDate()
    ).padStart(2, "0")}`;
  });
}

export function plannedRepsForSet(exercise: WorkoutExercise, setIndex: number): number | "max" {
  return exercise.plannedReps[setIndex] ?? exercise.plannedReps[exercise.plannedReps.length - 1] ?? "max";
}

/** "שלישי 8.12" — the day a prefilled exercise came from. */
export function formatDayAndDate(dateStr: string): string {
  const date = new Date(`${dateStr}T00:00:00`);
  const weekday = date.toLocaleDateString("he-IL", { weekday: "long" });
  return `${weekday} ${formatShortDate(dateStr)}`;
}

/** The one line under the title: day, date and workout name. */
export function sessionHeading(dateStr: string, workoutName?: string | null): string {
  const head = formatDayAndDate(dateStr);
  return workoutName ? `${head} · ${workoutName}` : head;
}

export function prefillNote(exercise: WorkoutExercise): string | null {
  if (exercise.prefilledFrom) {
    return `מולא מהאימון הקודם (${formatDayAndDate(exercise.prefilledFrom)})`;
  }
  return null;
}

/** Status shown on the workout card: his own pick, or derived from the sets. */
export function sessionStatus(session: WorkoutSession): WorkoutSessionStatus {
  if (session.statusManual) return session.status;
  const counts = sessionSetTotals(session);
  if (counts.performed === 0) return "not_done";
  return counts.performed === counts.total ? "full" : "partial";
}

export interface WeekTotals {
  sets: number;
  failures: number;
  trainedDays: number;
}

/** Weekly numbers the way his plan app shows them: sets recorded and sets to failure. */
export function weekTotals(sessions: WorkoutSession[], dates: string[]): WeekTotals {
  const inWeek = new Set(dates);
  let sets = 0;
  let failures = 0;
  const trained = new Set<string>();
  for (const session of sessions) {
    if (!inWeek.has(session.date)) continue;
    if (sessionStatus(session) !== "not_done") trained.add(session.date);
    for (const exercise of session.exercises) {
      for (const set of exercise.sets) {
        if (!isSetPerformed(set)) continue;
        sets += 1;
        if (set.failed) failures += 1;
      }
    }
  }
  return { sets, failures, trainedDays: trained.size };
}
