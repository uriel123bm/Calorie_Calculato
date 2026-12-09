import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuickAddFab, QuickAddSheet } from "../QuickAddSheet";
import type { DailyEntry, UserProduct } from "../../types";

const product = (id: string, name: string): UserProduct => ({
  id,
  name,
  servingValue: 1,
  servingUnit: "יחידה",
  calories: 120,
  protein: 6,
  carbohydrates: 12,
  fat: 4,
  addedAt: 1,
});

const meal = (id: string, name: string, calories: number): DailyEntry => ({
  id,
  name,
  calories,
  protein: 10,
  carbohydrates: 20,
  fat: 5,
  addedAt: 1,
});

describe("QuickAddSheet", () => {
  it("opens from the persistent quick-add button, which shows a Hebrew text label", () => {
    render(<QuickAddFab onAdd={() => {}} />);

    const fab = screen.getByRole("button", { name: "הוסף ארוחה" });
    expect(fab).toHaveClass("quick-add-fab");
    expect(fab).toHaveTextContent("הוסף ארוחה");
    expect(fab.querySelector(".quick-add-fab-label")).toHaveTextContent("הוסף ארוחה");

    fireEvent.click(fab);

    const sheet = screen.getByRole("dialog", { name: "הוספת פריט ליום" });
    expect(sheet).toBeInTheDocument();
    expect(screen.getByText("חיפוש בספרייה")).toBeInTheDocument();
    expect(screen.getByText("הזנה ידנית")).toBeInTheDocument();
    expect(screen.getByText("סריקת ברקוד")).toBeInTheDocument();
    expect(screen.getByText("אכול שוב")).toBeInTheDocument();
  });

  it("searches the personal library and adds the picked product", () => {
    const onAdd = vi.fn();
    render(
      <QuickAddSheet
        open
        onClose={() => {}}
        onAdd={onAdd}
        personalProducts={[product("p1", "קוטג׳ 5%"), product("p2", "לחם מלא")]}
      />
    );

    fireEvent.click(screen.getByText("חיפוש בספרייה"));
    fireEvent.change(screen.getByLabelText("חיפוש מוצר בספרייה"), {
      target: { value: "לחם" },
    });

    expect(screen.queryByText("קוטג׳ 5%")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "הוסף לחם מלא" }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "לחם מלא (1 יח׳)", calories: 120 });
    expect(screen.getByRole("status")).toHaveTextContent("נוסף ליום");
  });

  it("logs a recent meal again from the eat-again list", () => {
    const onAdd = vi.fn();
    render(
      <QuickAddSheet
        open
        onClose={() => {}}
        onAdd={onAdd}
        repeatMeals={[meal("m1", "טוסט אבוקדו", 320), meal("m2", "שייק חלבון", 180)]}
      />
    );

    fireEvent.click(screen.getByText("אכול שוב"));
    fireEvent.click(screen.getByRole("button", { name: "שייק חלבון" }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "שייק חלבון", calories: 180 });
  });

  it("disables eat-again when there is no history yet", () => {
    render(<QuickAddSheet open onClose={() => {}} onAdd={() => {}} />);
    const option = screen.getByText("אכול שוב").closest("button");
    expect(option).toBeDisabled();
  });
});
