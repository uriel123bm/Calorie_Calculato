import { describe, expect, it } from "vitest";

import { roundCalories, roundMacro } from "./nutritionRounding";

describe("roundCalories", () => {
  it("rounds to a whole number", () => {
    expect(roundCalories(93.4)).toBe(93);
    expect(roundCalories(93.5)).toBe(94);
    expect(roundCalories(93.49)).toBe(93);
  });

  it("keeps integers unchanged", () => {
    expect(roundCalories(250)).toBe(250);
  });

  it("handles zero", () => {
    expect(roundCalories(0)).toBe(0);
  });
});

describe("roundMacro", () => {
  it("rounds to one decimal place", () => {
    expect(roundMacro(3.75)).toBe(3.8);
    expect(roundMacro(3.74)).toBe(3.7);
    expect(roundMacro(10.05)).toBe(10.1);
  });

  it("keeps one-decimal values unchanged", () => {
    expect(roundMacro(12.5)).toBe(12.5);
  });

  it("handles zero", () => {
    expect(roundMacro(0)).toBe(0);
  });
});
