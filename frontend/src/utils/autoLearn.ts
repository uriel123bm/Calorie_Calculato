import type { IngredientRowState, NutritionSource, UserProduct } from "../types";
import { normalizeProductLabel } from "./personalProductMatch";

/** Lookups whose numbers the user may correct; a correction is worth remembering. */
const LEARNABLE_SOURCES: ReadonlyArray<NutritionSource> = ["ai_estimate", "openfoodfacts", "unknown"];

export type LearnedProductInput = Omit<UserProduct, "id" | "addedAt">;

/** True for a row whose nutrition values were hand-corrected after a weak lookup. */
export function shouldLearn(row: IngredientRowState): boolean {
  if (!row.manualEdit) return false;
  if (!row.source || !LEARNABLE_SOURCES.includes(row.source)) return false;
  if (normalizeProductLabel(row.name).length < 2) return false;
  const n = row.nutritionPer100g;
  if (!(n.calories > 0)) return false;
  return [n.calories, n.protein, n.carbohydrates, n.fat].every((v) => Number.isFinite(v) && v >= 0);
}

/** Changes whenever the user edits the name or any saved value, so a new edit re-arms learning. */
export function learnKey(row: IngredientRowState): string {
  const n = row.nutritionPer100g;
  return [row.id, normalizeProductLabel(row.name), n.calories, n.protein, n.carbohydrates, n.fat].join("|");
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** A "per 100 g" product, so quantities in grams keep working on the next lookup. */
export function productFromRow(row: IngredientRowState): LearnedProductInput {
  const n = row.nutritionPer100g;
  const values = {
    calories: r1(n.calories),
    protein: r1(n.protein),
    carbohydrates: r1(n.carbohydrates),
    fat: r1(n.fat),
  };
  return {
    name: normalizeProductLabel(row.name),
    servingValue: 100,
    servingUnit: "גרם",
    ...values,
    per100g: { ...values },
  };
}
