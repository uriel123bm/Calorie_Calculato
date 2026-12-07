import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngredientRowState, UserProduct } from "../types";
import { EMPTY_NUTRITION } from "../types";
import { AUTO_LEARN_DELAY_MS, useAutoLearnProducts } from "./useAutoLearnProducts";

function row(patch: Partial<IngredientRowState> = {}): IngredientRowState {
  return {
    id: "r1",
    name: "חומוס אחלה",
    quantity: 100,
    unit: "גרם",
    nutritionPer100g: { ...EMPTY_NUTRITION, calories: 170, protein: 7, carbohydrates: 14, fat: 9 },
    quantityInGrams: 100,
    nutritionForQuantity: { ...EMPTY_NUTRITION },
    confidence: 0.5,
    source: "ai_estimate",
    matchedName: null,
    status: "ready",
    showEditor: false,
    manualEdit: true,
    ...patch,
  };
}

const saved: UserProduct = {
  id: "p1",
  name: "חומוס אחלה",
  servingValue: 100,
  servingUnit: "גרם",
  calories: 170,
  protein: 7,
  carbohydrates: 14,
  fat: 9,
  addedAt: 1,
};

describe("useAutoLearnProducts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves a corrected lookup after the pause and offers undo", () => {
    const addProduct = vi.fn(() => "saved" as const);
    const deleteProduct = vi.fn();
    const { result, rerender } = renderHook(
      (props: { rows: IngredientRowState[]; products: UserProduct[] }) =>
        useAutoLearnProducts({ ...props, addProduct, deleteProduct }),
      { initialProps: { rows: [row()], products: [] as UserProduct[] } }
    );

    expect(addProduct).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(AUTO_LEARN_DELAY_MS + 10);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct).toHaveBeenCalledWith(
      expect.objectContaining({ name: "חומוס אחלה", servingValue: 100, servingUnit: "גרם", calories: 170 })
    );
    expect(result.current.learned).toEqual({ name: "חומוס אחלה" });

    rerender({ rows: [row()], products: [saved] });
    act(() => result.current.undo());
    expect(deleteProduct).toHaveBeenCalledWith("p1");
    expect(result.current.learned).toBeNull();
  });

  it("waits while the user keeps typing numbers", () => {
    const addProduct = vi.fn(() => "saved" as const);
    const { rerender } = renderHook(
      (props: { rows: IngredientRowState[] }) =>
        useAutoLearnProducts({ ...props, products: [], addProduct, deleteProduct: vi.fn() }),
      { initialProps: { rows: [row()] } }
    );
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    rerender({ rows: [row({ nutritionPer100g: { ...EMPTY_NUTRITION, calories: 180, protein: 7, carbohydrates: 14, fat: 9 } })] });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(addProduct).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct).toHaveBeenCalledWith(expect.objectContaining({ calories: 180 }));
  });

  it("does nothing for untouched lookups or trusted sources", () => {
    const addProduct = vi.fn(() => "saved" as const);
    renderHook(() =>
      useAutoLearnProducts({
        rows: [row({ manualEdit: false }), row({ id: "r2", source: "local" })],
        products: [],
        addProduct,
        deleteProduct: vi.fn(),
      })
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(addProduct).not.toHaveBeenCalled();
  });

  it("does not touch a product that already exists under that name", () => {
    const addProduct = vi.fn(() => "saved" as const);
    renderHook(() =>
      useAutoLearnProducts({ rows: [row()], products: [saved], addProduct, deleteProduct: vi.fn() })
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(addProduct).not.toHaveBeenCalled();
  });

  it("learns once per edit, not on every re-render", () => {
    const addProduct = vi.fn(() => "saved" as const);
    const { rerender } = renderHook(
      (props: { rows: IngredientRowState[] }) =>
        useAutoLearnProducts({ ...props, products: [], addProduct, deleteProduct: vi.fn() }),
      { initialProps: { rows: [row()] } }
    );
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    rerender({ rows: [row()] });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
  });
});
