/**
 * QuickAddSheet — one persistent "+" button that opens a bottom sheet with the
 * four ways to log food: personal library search, manual entry, barcode scan
 * and "eat again" (recent meals).
 */
import { useEffect, useMemo, useState } from "react";
import type { DailyEntry, DailyEntryInput, UserProduct } from "../types";
import { ProductCaptureModal } from "./ProductCaptureModal";
import { TrackerManualAdd } from "./TrackerManualAdd";
import { scaleServingMacros } from "../utils/nutritionMath";
import { roundCalories, roundMacro } from "../utils/nutritionRounding";
import type { ProductFormDraft } from "../services/productFormDraft";

type SheetMode = "menu" | "library" | "manual" | "repeat";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  onAdd: (input: DailyEntryInput) => void;
  personalProducts?: UserProduct[];
  repeatMeals?: DailyEntry[];
}

interface FabProps extends Omit<SheetProps, "open" | "onClose"> {}

const MODE_TITLES: Record<SheetMode, string> = {
  menu: "הוספת פריט ליום",
  library: "חיפוש בספרייה",
  manual: "הזנה ידנית",
  repeat: "אכול שוב",
};

function productToInput(product: UserProduct, qty = 1): DailyEntryInput {
  const preview = scaleServingMacros(product, qty);
  return {
    name: `${product.name} (${qty} יח׳)`,
    calories: roundCalories(preview.calories),
    protein: roundMacro(preview.protein),
    carbohydrates: roundMacro(preview.carbohydrates),
    fat: roundMacro(preview.fat),
  };
}

function draftToInput(draft: ProductFormDraft): DailyEntryInput {
  const unit = draft.unitDescription?.trim() || "יחידה";
  return {
    name: `${draft.name} (${unit})`,
    calories: roundCalories(draft.calories),
    protein: roundMacro(draft.protein),
    carbohydrates: roundMacro(draft.carbohydrates),
    fat: roundMacro(draft.fat),
  };
}

export function QuickAddSheet({
  open,
  onClose,
  onAdd,
  personalProducts = [],
  repeatMeals = [],
}: SheetProps) {
  const [mode, setMode] = useState<SheetMode>("menu");
  const [query, setQuery] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setMode("menu");
      setQuery("");
      setFlash(null);
      setScanOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !scanOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, scanOpen]);

  const libraryResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? personalProducts.filter((p) => p.name.toLowerCase().includes(q))
      : personalProducts;
    return list.slice(0, 12);
  }, [personalProducts, query]);

  const handleAdd = (input: DailyEntryInput) => {
    onAdd(input);
    setFlash(`נוסף ליום: ${input.name}`);
  };

  if (!open) return null;

  return (
    <>
      <div
        className="quick-add-overlay"
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          className="quick-add-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="הוספת פריט ליום"
        >
          <div className="quick-add-handle" aria-hidden="true" />

          <div className="quick-add-head">
            {mode !== "menu" ? (
              <button
                type="button"
                className="ghost quick-add-back"
                onClick={() => setMode("menu")}
                aria-label="חזרה לתפריט ההוספה"
              >
                <span className="material-symbols-outlined">arrow_forward</span>
              </button>
            ) : (
              <span className="quick-add-head-spacer" aria-hidden="true" />
            )}
            <h3 className="quick-add-title">{MODE_TITLES[mode]}</h3>
            <button
              type="button"
              className="ghost quick-add-close"
              onClick={onClose}
              aria-label="סגור"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>

          {flash && (
            <p className="quick-add-flash" role="status" aria-live="polite">
              {flash}
            </p>
          )}

          {mode === "menu" && (
            <div className="quick-add-options">
              <button
                type="button"
                className="quick-add-option"
                onClick={() => setMode("library")}
              >
                <span className="material-symbols-outlined quick-add-option-icon">inventory_2</span>
                <span className="quick-add-option-label">חיפוש בספרייה</span>
                <span className="quick-add-option-hint">מוצרים אישיים</span>
              </button>

              <button
                type="button"
                className="quick-add-option"
                onClick={() => setMode("manual")}
              >
                <span className="material-symbols-outlined quick-add-option-icon">edit_note</span>
                <span className="quick-add-option-label">הזנה ידנית</span>
                <span className="quick-add-option-hint">שם, כמות וערכים</span>
              </button>

              <button
                type="button"
                className="quick-add-option"
                onClick={() => setScanOpen(true)}
              >
                <span className="material-symbols-outlined quick-add-option-icon">qr_code_scanner</span>
                <span className="quick-add-option-label">סריקת ברקוד</span>
                <span className="quick-add-option-hint">מצלמה או הקלדה</span>
              </button>

              <button
                type="button"
                className="quick-add-option"
                onClick={() => setMode("repeat")}
                disabled={repeatMeals.length === 0}
              >
                <span className="material-symbols-outlined quick-add-option-icon">history</span>
                <span className="quick-add-option-label">אכול שוב</span>
                <span className="quick-add-option-hint">
                  {repeatMeals.length === 0 ? "אין ארוחות קודמות" : "ארוחות אחרונות"}
                </span>
              </button>
            </div>
          )}

          {mode === "library" && (
            <div className="quick-add-panel">
              {personalProducts.length === 0 ? (
                <p className="quick-add-empty">
                  הספרייה האישית ריקה. הוסיפו מוצרים בטאב "מוצרים" או השתמשו בהזנה ידנית.
                </p>
              ) : (
                <>
                  <input
                    type="search"
                    className="quick-add-search"
                    placeholder="חיפוש מוצר בספרייה…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    aria-label="חיפוש מוצר בספרייה"
                    autoFocus
                  />
                  {libraryResults.length === 0 ? (
                    <p className="quick-add-empty">לא נמצא מוצר בשם הזה.</p>
                  ) : (
                    <ul className="quick-add-list">
                      {libraryResults.map((product) => {
                        const input = productToInput(product, 1);
                        return (
                          <li key={product.id}>
                            <button
                              type="button"
                              className="quick-add-list-item"
                              onClick={() => handleAdd(input)}
                              aria-label={`הוסף ${product.name}`}
                            >
                              <span className="quick-add-list-name">{product.name}</span>
                              <span className="quick-add-list-cal">
                                {Math.round(input.calories)} קל׳
                              </span>
                              <span className="material-symbols-outlined quick-add-list-add">add_circle</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}

          {mode === "manual" && (
            <div className="quick-add-panel">
              <TrackerManualAdd
                personalProducts={personalProducts}
                repeatMeals={repeatMeals}
                onAdd={handleAdd}
                submitLabel="הוסף ליום"
              />
            </div>
          )}

          {mode === "repeat" && (
            <div className="quick-add-panel">
              {repeatMeals.length === 0 ? (
                <p className="quick-add-empty">אין עדיין ארוחות קודמות להוספה מהירה.</p>
              ) : (
                <ul className="quick-add-list">
                  {repeatMeals.map((meal) => (
                    <li key={meal.id}>
                      <button
                        type="button"
                        className="quick-add-list-item"
                        onClick={() => handleAdd({
                          name: meal.name,
                          calories: meal.calories,
                          protein: meal.protein,
                          carbohydrates: meal.carbohydrates,
                          fat: meal.fat,
                          lines: meal.lines,
                        })}
                        aria-label={meal.name}
                      >
                        <span className="quick-add-list-name">{meal.name}</span>
                        <span className="quick-add-list-cal">
                          {Math.round(meal.calories)} קל׳
                        </span>
                        <span className="material-symbols-outlined quick-add-list-add">add_circle</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      <ProductCaptureModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onApplyDraft={(draft) => handleAdd(draftToInput(draft))}
        onAddToDaily={handleAdd}
      />
    </>
  );
}

/** Label of the persistent quick-add button: icon + text so the action is obvious. */
export const QUICK_ADD_FAB_LABEL = "הוסף ארוחה";

/** The persistent quick-add button (icon + Hebrew label), with its sheet. */
export function QuickAddFab({ onAdd, personalProducts = [], repeatMeals = [] }: FabProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="quick-add-fab"
        onClick={() => setOpen(true)}
        aria-label={QUICK_ADD_FAB_LABEL}
        title={QUICK_ADD_FAB_LABEL}
      >
        <span className="material-symbols-outlined quick-add-fab-icon" aria-hidden="true">
          add
        </span>
        <span className="quick-add-fab-label">{QUICK_ADD_FAB_LABEL}</span>
      </button>
      <QuickAddSheet
        open={open}
        onClose={() => setOpen(false)}
        onAdd={onAdd}
        personalProducts={personalProducts}
        repeatMeals={repeatMeals}
      />
    </>
  );
}
