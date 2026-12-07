import { describe, expect, it } from "vitest";
import type { IngredientRowState } from "../types";
import { EMPTY_NUTRITION } from "../types";
import { learnKey, productFromRow, shouldLearn } from "./autoLearn";

function row(patch: Partial<IngredientRowState> = {}): IngredientRowState {
  return {
    id: "r1",
    name: "גבינת קוטג׳ תנובה",
    quantity: 100,
    unit: "גרם",
    nutritionPer100g: { ...EMPTY_NUTRITION, calories: 95, protein: 11.2, carbohydrates: 3.1, fat: 4.04 },
    quantityInGrams: 100,
    nutritionForQuantity: { ...EMPTY_NUTRITION },
    confidence: 0.6,
    source: "openfoodfacts",
    matchedName: null,
    status: "ready",
    showEditor: true,
    manualEdit: true,
    ...patch,
  };
}

describe("shouldLearn", () => {
  it("learns a hand-corrected branded or AI lookup", () => {
    expect(shouldLearn(row())).toBe(true);
    expect(shouldLearn(row({ source: "ai_estimate" }))).toBe(true);
    expect(shouldLearn(row({ source: "unknown" }))).toBe(true);
  });

  it("ignores untouched lookups", () => {
    expect(shouldLearn(row({ manualEdit: false }))).toBe(false);
  });

  it("ignores trusted or already personal sources", () => {
    expect(shouldLearn(row({ source: "local" }))).toBe(false);
    expect(shouldLearn(row({ source: "personal_library" }))).toBe(false);
    expect(shouldLearn(row({ source: "manual" }))).toBe(false);
    expect(shouldLearn(row({ source: null }))).toBe(false);
  });

  it("ignores empty names and zero calories", () => {
    expect(shouldLearn(row({ name: " " }))).toBe(false);
    expect(shouldLearn(row({ name: "א" }))).toBe(false);
    expect(shouldLearn(row({ nutritionPer100g: { ...EMPTY_NUTRITION } }))).toBe(false);
  });
});

describe("productFromRow", () => {
  it("stores per-100g values, rounded to one decimal", () => {
    const p = productFromRow(row({ name: "  גבינת   קוטג׳ תנובה " }));
    expect(p).toMatchObject({
      name: "גבינת קוטג׳ תנובה",
      servingValue: 100,
      servingUnit: "גרם",
      calories: 95,
      protein: 11.2,
      carbohydrates: 3.1,
      fat: 4,
    });
    expect(p.per100g).toEqual({ calories: 95, protein: 11.2, carbohydrates: 3.1, fat: 4 });
  });
});

describe("learnKey", () => {
  it("changes when a value or the name changes", () => {
    const a = learnKey(row());
    expect(learnKey(row())).toBe(a);
    expect(learnKey(row({ nutritionPer100g: { ...row().nutritionPer100g, protein: 12 } }))).not.toBe(a);
    expect(learnKey(row({ name: "אחר" }))).not.toBe(a);
  });
});
