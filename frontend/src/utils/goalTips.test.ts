import { describe, expect, it } from "vitest";

import { getGoalTips } from "./goalTips";

describe("getGoalTips input validation", () => {
  it("returns null for non-positive height", () => {
    expect(
      getGoalTips({ goal: "lose", currentWeightKg: 80, heightCm: 0 })
    ).toBeNull();
    expect(
      getGoalTips({ goal: "lose", currentWeightKg: 80, heightCm: -175 })
    ).toBeNull();
  });

  it("returns null for non-finite weight", () => {
    expect(
      getGoalTips({ goal: "lose", currentWeightKg: NaN, heightCm: 175 })
    ).toBeNull();
  });

  it("returns null for non-finite height", () => {
    expect(
      getGoalTips({ goal: "lose", currentWeightKg: 80, heightCm: NaN })
    ).toBeNull();
  });
});

describe("getGoalTips titles", () => {
  it("names the goal in the title", () => {
    const result = getGoalTips({
      goal: "lose",
      currentWeightKg: 80,
      heightCm: 175,
    });
    expect(result?.title).toBe("טיפים בהתאם ל־ירידה במשקל");
  });

  it("falls back to a general title without a goal", () => {
    const result = getGoalTips({ currentWeightKg: 80, heightCm: 175 });
    expect(result?.title).toBe("טיפים כלליים");
  });
});

describe("getGoalTips items", () => {
  const input = { goal: "lose" as const, currentWeightKg: 80, heightCm: 175 };

  it("shows at most 4 tips and at least 1", () => {
    const result = getGoalTips(input);
    expect(result).not.toBeNull();
    expect(result!.items.length).toBeGreaterThanOrEqual(1);
    expect(result!.items.length).toBeLessThanOrEqual(4);
  });

  it("never shows duplicate lines", () => {
    const result = getGoalTips({
      goal: "maintain",
      currentWeightKg: 80,
      goalWeightKg: 80,
      heightCm: 175,
    });
    const items = result!.items;
    expect(new Set(items).size).toBe(items.length);
  });

  it("is deterministic for the same dateKey", () => {
    const a = getGoalTips(input, { dateKey: "2026-12-07" });
    const b = getGoalTips(input, { dateKey: "2026-12-07" });
    expect(a!.items).toEqual(b!.items);
  });

  it("rotates the selection across dates", () => {
    const seen = new Set<string>();
    for (let day = 1; day <= 10; day++) {
      const key = `2026-12-${String(day).padStart(2, "0")}`;
      seen.add(getGoalTips(input, { dateKey: key })!.items.join("|"));
    }
    // 6 lose tips + contextual ones, 4 shown: 10 days must not all be identical.
    expect(seen.size).toBeGreaterThan(1);
  });
});
