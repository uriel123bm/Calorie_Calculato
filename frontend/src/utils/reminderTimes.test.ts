import { describe, expect, it } from "vitest";
import {
  DEFAULT_REMINDER_HOURS,
  formatHour,
  parseReminderTimes,
  REMINDER_KINDS,
  withReminderHour,
} from "./reminderTimes";

describe("reminderTimes", () => {
  it("formats hours", () => {
    expect(formatHour(7)).toBe("07:00");
    expect(formatHour(20)).toBe("20:00");
  });

  it("parse keeps only valid integer hours of known kinds", () => {
    expect(parseReminderTimes({ meals: 13, water: 24, evening: "9", x: 3, weekly: 7.5, vitamins: 0 })).toEqual({
      meals: 13,
      vitamins: 0,
    });
    expect(parseReminderTimes(null)).toEqual({});
    expect(parseReminderTimes("x")).toEqual({});
  });

  it("withReminderHour sets, replaces and clears without mutating", () => {
    const base = { meals: 13 };
    const a = withReminderHour(base, "water", 21);
    expect(a).toEqual({ meals: 13, water: 21 });
    expect(base).toEqual({ meals: 13 });
    expect(withReminderHour(a, "meals", null)).toEqual({ water: 21 });
    expect(withReminderHour(a, "water", 99)).toEqual({ meals: 13 });
  });

  it("every kind has a default hour", () => {
    for (const k of REMINDER_KINDS) expect(DEFAULT_REMINDER_HOURS[k]).toBeGreaterThanOrEqual(0);
  });
});
