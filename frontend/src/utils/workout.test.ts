import { describe, expect, it } from "vitest";
import type { WorkoutExercise, WorkoutSession } from "../types/workout";
import { DEFAULT_WORKOUT_TEMPLATE } from "../types/workout";
import {
  buildSessionFromTemplate,
  compareToPrevious,
  exerciseMeta,
  findPreviousExercise,
  formatComparison,
  isSessionEmpty,
  nextOpenSet,
  sessionSetTotals,
  sessionStatus,
  setCounts,
  weekDates,
  weekTotals,
} from "./workout";

function exercise(
  name: string,
  values: { weight?: number | null; reps?: number | null; failed?: boolean }[]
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
      ...(value.failed ? { failed: true } : {}),
    })),
    source: "template",
  };
}

function session(
  date: string,
  exercises: WorkoutExercise[],
  updatedAt = 1,
  status: "not_done" | "full" | "partial" = "not_done",
  statusManual = false
): WorkoutSession {
  return {
    id: `sess_${date}`,
    date,
    templateId: DEFAULT_WORKOUT_TEMPLATE.id,
    name: DEFAULT_WORKOUT_TEMPLATE.name,
    startedAt: 0,
    updatedAt,
    status,
    ...(statusManual ? { statusManual: true } : {}),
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
    expect(DEFAULT_WORKOUT_TEMPLATE.exercises[6]).toMatchObject({ sets: 3, reps: "max", restSec: 50 });
    expect(DEFAULT_WORKOUT_TEMPLATE.weeklyTarget).toBe(3);
  });
});

describe("buildSessionFromTemplate", () => {
  it("builds a session with one row per template exercise", () => {
    const built = buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, "2026-12-10");
    expect(built.date).toBe("2026-12-10");
    expect(built.exercises).toHaveLength(7);
    expect(built.exercises[2].sets).toHaveLength(2);
    expect(built.status).toBe("not_done");
  });

  it("prefills weight and reps from the previous session of the same exercise", () => {
    const previous = session("2026-12-08", [
      exercise("לחיצת חזה כנגד מוט בשכיבה", [
        { weight: 55, reps: 10 },
        { weight: 55, reps: 9 },
      ]),
    ]);
    const built = buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, "2026-12-10", [previous]);
    const bench = built.exercises[0];
    expect(bench.sets[0]).toMatchObject({ weightKg: 55, reps: 10 });
    expect(bench.sets[1]).toMatchObject({ weightKg: 55, reps: 9 });
    expect(bench.prefilledFrom).toBe("2026-12-08");
  });
});

describe("set counting", () => {
  it("counts a set as performed once it has reps", () => {
    const ex = exercise("סקוואט", [{ weight: 60, reps: 8 }, { weight: 60, reps: null }, { reps: 12 }]);
    expect(setCounts(ex)).toEqual({ total: 3, performed: 2 });
  });

  it("counts bodyweight sets with zero weight", () => {
    const ex = exercise("כפיפות בטן", [{ weight: 0, reps: 20 }, { reps: null }]);
    expect(setCounts(ex).performed).toBe(1);
  });

  it("sums a whole session", () => {
    const s = session("2026-12-10", [
      exercise("א", [{ reps: 10 }, { reps: 10 }]),
      exercise("ב", [{ reps: 5 }, { reps: null }]),
    ]);
    expect(sessionSetTotals(s)).toEqual({ total: 4, performed: 3 });
  });

  it("finds the next set with no numbers", () => {
    const ex = exercise("לחיצת חזה", [{ reps: 10 }, { reps: null }, { reps: null }]);
    expect(nextOpenSet(ex)?.id).toBe("set_לחיצת חזה_1");
  });

  it("treats a session with no numbers as empty", () => {
    expect(isSessionEmpty(session("2026-12-10", [exercise("א", [{}, {}])]))).toBe(true);
    expect(isSessionEmpty(session("2026-12-10", [exercise("א", [{ reps: 8 }])]))).toBe(false);
  });
});

describe("sessionStatus", () => {
  it("derives not_done, partial and full from the sets", () => {
    expect(sessionStatus(session("2026-12-10", [exercise("א", [{}, {}])]))).toBe("not_done");
    expect(sessionStatus(session("2026-12-10", [exercise("א", [{ reps: 10 }, {}])]))).toBe("partial");
    expect(sessionStatus(session("2026-12-10", [exercise("א", [{ reps: 10 }, { reps: 8 }])]))).toBe("full");
  });

  it("lets his own pick win over the derived state", () => {
    const s = session("2026-12-10", [exercise("א", [{ reps: 10 }, {}])], 1, "full", true);
    expect(sessionStatus(s)).toBe("full");
  });
});

describe("weekTotals", () => {
  it("counts sets, sets to failure and trained days", () => {
    const dates = weekDates("2026-12-10");
    const sessions = [
      session("2026-12-08", [exercise("א", [{ reps: 10, failed: true }, { reps: 8 }])]),
      session("2026-12-10", [exercise("א", [{ reps: 10 }, { reps: null }])]),
      session("2026-12-01", [exercise("א", [{ reps: 10 }])]),
    ];
    expect(weekTotals(sessions, dates)).toEqual({ sets: 3, failures: 1, trainedDays: 2 });
  });

  it("counts a day he marked himself even before any set is filled", () => {
    const dates = weekDates("2026-12-10");
    const sessions = [session("2026-12-09", [exercise("א", [{}])], 1, "full", true)];
    expect(weekTotals(sessions, dates).trainedDays).toBe(1);
  });
});

describe("comparison with the previous session", () => {
  it("reports a heavier set", () => {
    const previous = session("2026-12-08", [exercise("לחיצת חזה", [{ weight: 20, reps: 12 }])]);
    const today = exercise("לחיצת חזה", [{ weight: 22.5, reps: 12 }]);
    const found = findPreviousExercise([previous], "לחיצת חזה", "2026-12-10");
    const comparison = compareToPrevious(today, found);
    expect(comparison).toEqual({ kind: "weight", from: 20, to: 22.5, date: "2026-12-08" });
    expect(formatComparison(comparison!)).toContain("20");
    expect(formatComparison(comparison!)).toContain("22.5");
  });

  it("falls back to reps when the weight is unchanged", () => {
    const previous = session("2026-12-08", [exercise("לחיצת חזה", [{ weight: 20, reps: 10 }])]);
    const today = exercise("לחיצת חזה", [{ weight: 20, reps: 12 }]);
    const found = findPreviousExercise([previous], "לחיצת חזה", "2026-12-10");
    expect(compareToPrevious(today, found)).toEqual({ kind: "reps", from: 10, to: 12, date: "2026-12-08" });
  });

  it("says nothing when there is no earlier session", () => {
    const today = exercise("לחיצת חזה", [{ weight: 20, reps: 12 }]);
    expect(findPreviousExercise([], "לחיצת חזה", "2026-12-10")).toBeNull();
    expect(compareToPrevious(today, null)).toBeNull();
  });

  it("says nothing when the earlier session has no numbers", () => {
    const previous = session("2026-12-08", [exercise("לחיצת חזה", [{}, {}])]);
    expect(findPreviousExercise([previous], "לחיצת חזה", "2026-12-10")).toBeNull();
  });
});

describe("weekDates", () => {
  it("runs from Sunday to Saturday", () => {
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

describe("exerciseMeta", () => {
  it("reads like his plan app row", () => {
    const ex = exercise("סקוואט", [{}, {}]);
    expect(exerciseMeta(ex)).toBe("2 סטים · 10 חזרות · 50 שנ׳ מנוחה");
  });
});
