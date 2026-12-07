import { describe, expect, it } from "vitest";
import type { DailyEntry, DayLog } from "../types";
import { lastLoggedDay } from "./copyLastDay";

const entry = (id: string): DailyEntry => ({
  id,
  name: id,
  calories: 100,
  protein: 1,
  carbohydrates: 2,
  fat: 3,
  addedAt: 1,
});
const day = (date: string, ids: string[]): DayLog => ({
  date,
  targetCalories: 2000,
  entries: ids.map(entry),
});

describe("lastLoggedDay", () => {
  it("returns yesterday when it has meals", () => {
    const r = lastLoggedDay([day("2026-04-27", ["a"]), day("2026-04-20", ["b"])], "2026-04-28");
    expect(r?.date).toBe("2026-04-27");
    expect(r?.isYesterday).toBe(true);
  });

  it("falls back to the newest earlier day with meals and flags it as not yesterday", () => {
    const r = lastLoggedDay([day("2026-04-27", []), day("2026-04-25", ["a"]), day("2026-04-20", ["b"])], "2026-04-28");
    expect(r?.date).toBe("2026-04-25");
    expect(r?.isYesterday).toBe(false);
  });

  it("ignores today and future days", () => {
    expect(lastLoggedDay([day("2026-04-28", ["a"]), day("2026-04-29", ["b"])], "2026-04-28")).toBeNull();
  });

  it("returns null with no history", () => {
    expect(lastLoggedDay([], "2026-04-28")).toBeNull();
  });

  it("handles month and year boundaries for yesterday", () => {
    expect(lastLoggedDay([day("2026-12-31", ["a"])], "2027-01-01")?.isYesterday).toBe(true);
    expect(lastLoggedDay([day("2026-02-28", ["a"])], "2026-03-01")?.isYesterday).toBe(true);
  });
});
