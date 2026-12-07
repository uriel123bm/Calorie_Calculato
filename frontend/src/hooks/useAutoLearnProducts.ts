import { useCallback, useEffect, useRef, useState } from "react";
import type { IngredientRowState, UserProduct } from "../types";
import { learnKey, productFromRow, shouldLearn, type LearnedProductInput } from "../utils/autoLearn";
import { findPersonalProductByName } from "../utils/personalProductMatch";

export const AUTO_LEARN_DELAY_MS = 1500;
export const AUTO_LEARN_UNDO_MS = 8000;

interface Options {
  rows: IngredientRowState[];
  products: UserProduct[];
  addProduct: (input: LearnedProductInput) => "saved" | "duplicate";
  deleteProduct: (id: string) => void;
}

export interface LearnedNotice {
  name: string;
}

/**
 * When the user hand-corrects a weak lookup (AI estimate, Open Food Facts
 * guess, or a failed lookup), keep the corrected numbers as a personal
 * "per 100 g" product after a short pause, so the next lookup of that name
 * is instant and exact. Shows a notice with an undo.
 */
export function useAutoLearnProducts({ rows, products, addProduct, deleteProduct }: Options) {
  const [learned, setLearned] = useState<LearnedNotice | null>(null);
  const rowsRef = useRef(rows);
  const productsRef = useRef(products);
  const addRef = useRef(addProduct);
  const deleteRef = useRef(deleteProduct);
  rowsRef.current = rows;
  productsRef.current = products;
  addRef.current = addProduct;
  deleteRef.current = deleteProduct;

  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const doneKeys = useRef(new Set<string>());
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const live = new Set<string>();
    for (const row of rows) {
      if (!shouldLearn(row)) {
        const t = timers.current.get(row.id);
        if (t) {
          clearTimeout(t);
          timers.current.delete(row.id);
        }
        continue;
      }
      live.add(row.id);
      const key = learnKey(row);
      if (doneKeys.current.has(key)) continue;
      const existing = timers.current.get(row.id);
      if (existing) clearTimeout(existing);
      timers.current.set(
        row.id,
        setTimeout(() => {
          timers.current.delete(row.id);
          const current = rowsRef.current.find((r) => r.id === row.id);
          if (!current || !shouldLearn(current) || learnKey(current) !== key) return;
          doneKeys.current.add(key);
          // Never overwrite or duplicate something already in the library.
          if (findPersonalProductByName(current.name, productsRef.current)) return;
          const input = productFromRow(current);
          if (addRef.current(input) !== "saved") return;
          setLearned({ name: input.name });
          if (noticeTimer.current) clearTimeout(noticeTimer.current);
          noticeTimer.current = setTimeout(() => setLearned(null), AUTO_LEARN_UNDO_MS);
        }, AUTO_LEARN_DELAY_MS)
      );
    }
    // Rows that were removed: drop their pending timers.
    for (const [id, t] of timers.current) {
      if (!live.has(id) && !rows.some((r) => r.id === id)) {
        clearTimeout(t);
        timers.current.delete(id);
      }
    }
  }, [rows]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((t) => clearTimeout(t));
      pending.clear();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  const undo = useCallback(() => {
    setLearned((current) => {
      if (!current) return null;
      const hit = findPersonalProductByName(current.name, productsRef.current);
      if (hit) deleteRef.current(hit.id);
      return null;
    });
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const dismiss = useCallback(() => {
    setLearned(null);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  return { learned, undo, dismiss };
}
