import { describe, expect, it } from "vitest";

import { todayStr } from "./date";

describe("todayStr", () => {
  it("matches the YYYY-MM-DD shape with zero padding", () => {
    expect(todayStr()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("agrees with the local calendar date", () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    expect(todayStr()).toBe(`${y}-${m}-${d}`);
  });
});
