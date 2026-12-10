import { describe, expect, it } from "vitest";
import type { WorkoutExercise, WorkoutSession } from "../types/workout";
import { DEFAULT_WORKOUT_TEMPLATE } from "../types/workout";
import {
  buildSessionFromTemplate,
  compareToPrevious,
  findPreviousExercise,
  formatComparison,
  isSessionTrained,
  prefillNote,
  sessionStatus,
  setCounts,
  weekDates,
  weekTotals,
} from "./workout";

function exercise(
  name: string,
  values: { weight?: number | null; reps?: number | null; status?: "done" | "partial" | "missed" | null; failed?: boolean }[]
): WorkoutExercise {
  return {
    id: `ex_${name}`,
    name,
    restSec: 50,
    plannedReps: values.map(() => 10),
    sets: values.map((value, index) => ({
      id: `set_${name}_${index}`,
      weightKg: value.weight ?? null,
      reps: value.reps ?? null,
      status: value.status === undefined ? "done" : value.status,
      ...(value.failed ? { failed: true } : {}),
    })),
    source: "template",
  };
}

function session(
  date: string,
  exercises: WorkoutExercise[],
  updatedAt = 1,
  status: "not_done" | "full" | "partial" = "not_done"
): WorkoutSession {
  return {
    id: `sess_${date}`,
    date,
    templateId: DEFAULT_WORKOUT_TEMPLATE.id,
    name: DEFAULT_WORKOUT_TEMPLATE.name,
    startedAt: 0,
    updatedAt,
    status,
    exercises,
  };
}

describe("DEFAULT_WORKOUT_TEMPLATE", () => {
  it("holds his seven exercises in plan order with sets, reps and rest", () => {
    expect(DEFAULT_WORKOUT_TEMPLATE.exercises).toHaveLength(7);
    expect(DEFAULT_WORKOUT_TEMPLATE.exercises[0]).toMatchObject({
      name: "לחיצת חזה כנגד מוט בשכיבה",
      sets: 3,
      reps: 10,
      restSec: 60,
    });
    expect(DEFAULT_WORKOUT_TEMPLATE.exercises[2]).toMatchObject({ name: "סקוואט כנגד מוט", sets: 2, reps: 8, restSec: 90 });
    expect(DEFAULT_WORKOUT_TEMPLATE.exercises[6]).toMatchObject({ sets: 3, reps: "max", restSec: 50 });
    expect(DEFAULT_WORKOUT_TEMPLATE.weeklyTarget).toBe(3);
  });
});

describe("buildSessionFromTemplate", () => {
  it("builds one set per planned set, unmarked", () => {
    const built = buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, "2026-12-10");
    expect(built.exercises).toHaveLength(7);
    expect(built.exercises[0].sets).toHaveLength(3);
    expect(built.exercises[2].sets).toHaveLength(2);
    expect(built.exercises[0].sets[0].status).toBeNull();
    expect(built.status).toBe("not_done");
  });

  it("prefills weight and reps from the previous session of the same exercise", () => {
    const previous = session("2026-12-08", [
      exercise("סקוואט כנגד מוט", [
        { weight: 60, reps: 7 },
        { weight: 60, reps: 7 },
      ]),
    ]);
    const built = buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, "2026-12-10", [previous]);
    const squat = built.exercises.find((item) => item.name === "סקוואט כנגד מוט")!;
    expect(squat.sets.map((set) => set.weightKg)).toEqual([60, 60]);
    expect(squat.sets.map((set) => set.reps)).toEqual([7, 7]);
    expect(squat.sets.every((set) => set.status === null)).toBe(true);
    expect(squat.prefilledFrom).toBe("2026-12-08");
    expect(prefillNote(squat)).toContain("מולא מראש מהאימון הקודם");
  });

  it("leaves an exercise empty when it has no history", () => {
    const built = buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, "2026-12-10");
    const bench = built.exercises[0];
    expect(bench.sets[0].weightKg).toBeNull();
    expect(bench.prefilledFrom).toBeUndefined();
    expect(prefillNote(bench)).toContain("לפי התוכנית");
  });
});

describe("compareToPrevious", () => {
  const previous = {
    session: session("2026-12-08", [exercise("לחיצת חזה כנגד מוט בשכיבה", [{ weight: 20, reps: 10 }])]),
    exercise: exercise("לחיצת חזה כנגד מוט בשכיבה", [{ weight: 20, reps: 10 }]),
  };

  it("reports a heavier weight with both numbers", () => {
    const today = exercise("לחיצת חזה כנגד מוט בשכיבה", [{ weight: 22.5, reps: 8 }]);
    const comparison = compareToPrevious(today, previous);
    expect(comparison).toEqual({ kind: "weight", from: 20, to: 22.5, date: "2026-12-08" });
    expect(formatComparison(comparison!)).toBe("עלית מ-20 ל-22.5 ק״ג לעומת האימון הקודם (8.12)");
  });

  it("falls back to reps when the weight did not go up", () => {
    const today = exercise("לחיצת חזה כנגד מוט בשכיבה", [{ weight: 20, reps: 11 }]);
    const comparison = compareToPrevious(today, previous);
    expect(comparison).toEqual({ kind: "reps", from: 10, to: 11, date: "2026-12-08" });
    expect(formatComparison(comparison!)).toContain("מ-10 ל-11 חזרות");
  });

  it("says nothing when nothing improved or there is no history", () => {
    expect(compareToPrevious(exercise("מתח", [{ weight: 0, reps: 8 }]), null)).toBeNull();
    expect(
      compareToPrevious(exercise("לחיצת חזה כנגד מוט בשכיבה", [{ weight: 20, reps: 10 }]), previous)
    ).toBeNull();
  });

  it("ignores sets marked as not done", () => {
    const today = exercise("לחיצת חזה כנגד מוט בשכיבה", [
      { weight: 30, reps: 5, status: "missed" },
      { weight: 20, reps: 10, status: "done" },
    ]);
    expect(compareToPrevious(today, previous)).toBeNull();
  });
});

describe("findPreviousExercise", () => {
  it("picks the most recent earlier session that has numbers", () => {
    const sessions = [
      session("2026-12-08", [exercise("מתח", [{ weight: 0, reps: 9 }])]),
      session("2026-12-01", [exercise("מתח", [{ weight: 0, reps: 7 }])]),
      session("2026-12-09", [exercise("מתח", [{ weight: null, reps: null, status: null }])]),
      session("2026-12-10", [exercise("מתח", [{ weight: 0, reps: 11 }])]),
    ];
    expect(findPreviousExercise(sessions, "מתח", "2026-12-10")?.session.date).toBe("2026-12-08");
  });

  it("returns null when the exercise was never done before", () => {
    const sessions = [session("2026-12-08", [exercise("סקוואט כנגד מוט", [{ weight: 60, reps: 8 }])])];
    expect(findPreviousExercise(sessions, "מתח", "2026-12-10")).toBeNull();
  });
});

describe("setCounts / sessionStatus", () => {
  it("counts the three states plus unmarked sets", () => {
    const ex = exercise("סקוואט כנגד מוט", [
      { status: "done" },
      { status: "partial" },
      { status: "missed" },
      { status: null },
    ]);
    expect(setCounts(ex)).toEqual({ total: 4, done: 1, partial: 1, missed: 1, unmarked: 1 });
  });

  it("derives the workout status from the sets until he picks one", () => {
    const untouched = session("2026-12-10", [exercise("מתח", [{ status: null }])]);
    const partial = session("2026-12-10", [exercise("מתח", [{ status: "done" }, { status: "missed" }])]);
    const full = session("2026-12-10", [exercise("מתח", [{ status: "done" }, { status: "done" }])]);
    const manual = { ...partial, status: "full" as const, statusManual: true };
    expect(sessionStatus(untouched)).toBe("not_done");
    expect(sessionStatus(partial)).toBe("partial");
    expect(sessionStatus(full)).toBe("full");
    expect(sessionStatus(manual)).toBe("full");
  });

  it("a session counts as trained only when something was performed", () => {
    expect(isSessionTrained(session("2026-12-10", [exercise("מתח", [{ status: null }])]))).toBe(false);
    expect(isSessionTrained(session("2026-12-10", [exercise("מתח", [{ status: "missed" }])]))).toBe(false);
    expect(isSessionTrained(session("2026-12-10", [exercise("מתח", [{ status: "partial" }])]))).toBe(true);
  });
});

describe("weekTotals", () => {
  it("counts recorded sets and sets to failure inside the week", () => {
    const dates = weekDates("2026-12-10");
    const sessions = [
      session("2026-12-08", [
        exercise("סקוואט כנגד מוט", [
          { status: "done", failed: true },
          { status: "done" },
        ]),
      ]),
      session("2026-12-10", [exercise("מתח", [{ status: "partial" }, { status: "missed" }, { status: null }])]),
      session("2026-11-30", [exercise("מתח", [{ status: "done" }])]),
    ];
    expect(weekTotals(sessions, dates)).toEqual({ sets: 3, failures: 1, trainedDays: 2 });
  });
});

describe("weekDates", () => {
  it("runs Sunday to Saturday around the given day", () => {
    expect(weekDates("2026-12-10")).toEqual([
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);
  });
});
