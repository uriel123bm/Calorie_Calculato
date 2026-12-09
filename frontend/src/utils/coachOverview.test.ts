import { describe, expect, it } from "vitest";
import { buildTraineeTodayRows, statusLabel } from "./coachOverview";
import type { TraineeOverviewItem } from "../services/coachApi";

const TODAY = "2026-12-09";

function item(over: Partial<TraineeOverviewItem> & { username: string }): TraineeOverviewItem {
  return {
    relationship_id: `rel-${over.username}`,
    trainee_id: `id-${over.username}`,
    email: `${over.username}@example.com`,
    tracker: null,
    recent_history: null,
    updated_at: new Date().toISOString(),
    goals: [],
    ...over,
  };
}

function tracker(entries: { calories: number; protein: number }[], targetCalories: number, stepsToday = 0) {
  return JSON.stringify({
    date: TODAY,
    targetCalories,
    stepsToday,
    entries: entries.map((e) => ({
      name: "meal",
      calories: e.calories,
      protein: e.protein,
      carbohydrates: 0,
      fat: 0,
    })),
  });
}

describe("buildTraineeTodayRows", () => {
  it("puts trainees who did not log first, then overshoots, then the rest", () => {
    const rows = buildTraineeTodayRows(
      [
        item({ username: "onTrack", tracker: tracker([{ calories: 900, protein: 70 }], 2000, 5000) }),
        item({ username: "quiet" }),
        item({ username: "over", tracker: tracker([{ calories: 2600, protein: 120 }], 2000, 1000) }),
      ],
      TODAY
    );

    expect(rows.map((r) => r.username)).toEqual(["quiet", "over", "onTrack"]);
    expect(rows.map((r) => r.status)).toEqual(["no-log", "over", "on-track"]);
  });

  it("sums today's calories and protein and reports the overshoot", () => {
    const [row] = buildTraineeTodayRows(
      [item({ username: "over", tracker: tracker([{ calories: 1500, protein: 90 }, { calories: 700, protein: 40 }], 2000) })],
      TODAY
    );

    expect(row.calories).toBe(2200);
    expect(row.protein).toBe(130);
    expect(row.targetCalories).toBe(2000);
    expect(row.overBy).toBe(200);
    expect(statusLabel(row)).toContain("חריגה");
  });

  it("falls back to an accepted calorie goal when today has no target yet", () => {
    const [row] = buildTraineeTodayRows(
      [
        item({
          username: "goals",
          tracker: tracker([{ calories: 800, protein: 60 }], 0),
          goals: [
            {
              id: "g1", relationship_id: "rel-goals", goal_type: "calories", target_value: 2100,
              unit: "kcal", status: "accepted", note: null, created_at: "", responded_at: null,
            },
          ],
        }),
      ],
      TODAY
    );

    expect(row.targetCalories).toBe(2100);
    expect(row.status).toBe("on-track");
  });

  it("counts the days since the last logged day", () => {
    const history = JSON.stringify([
      { date: "2026-12-05", targetCalories: 2000, entries: [{ name: "x", calories: 1000, protein: 50, carbohydrates: 0, fat: 0 }] },
    ]);
    const [row] = buildTraineeTodayRows(
      [item({ username: "away", recent_history: history })],
      TODAY
    );

    expect(row.status).toBe("no-log");
    expect(row.daysSinceLastLog).toBe(4);
    expect(statusLabel(row)).toContain("4 ימים");
  });
});
