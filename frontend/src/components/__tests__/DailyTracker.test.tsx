import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DailyTracker } from "../DailyTracker";
import type { DailyTrackerState } from "../../types";

describe("DailyTracker", () => {
  it("renders today's ring, macros and meals on home", () => {
    const state: DailyTrackerState = {
      date: "2026-04-28",
      targetCalories: 2200,
      entries: [],
    };

    render(
      <DailyTracker
        state={state}
        history={[]}
        streak={0}
        setTarget={() => {}}
        addEntry={() => {}}
        removeEntry={() => {}}
        resetDay={() => {}}
      />
    );

    expect(screen.getByText("קלוריות היומיות")).toBeInTheDocument();
    expect(screen.getByLabelText("יעד יומי (קלוריות):")).toBeInTheDocument();
    expect(screen.getByText("חלבון")).toBeInTheDocument();
    expect(screen.getByText("ארוחות היום (0)")).toBeInTheDocument();
    expect(screen.getByText("לא נרשמו ארוחות להיום")).toBeInTheDocument();
  });

  it("keeps the manual form and the steps ring off home", () => {
    render(
      <DailyTracker
        state={{ date: "2026-04-28", targetCalories: 2200, entries: [] }}
        history={[]}
        streak={0}
        setTarget={() => {}}
        addEntry={() => {}}
        removeEntry={() => {}}
        resetDay={() => {}}
      />
    );

    // הזנה ידנית עברה לגיליון ההוספה
    expect(screen.queryByText("הוסף ערך ידני")).not.toBeInTheDocument();
    expect(screen.queryByText("שם הפריט")).not.toBeInTheDocument();
    // טבעת הצעדים הוסרה מהבית
    expect(screen.queryByText(/צעדים/)).not.toBeInTheDocument();
  });

  it("lists today's meals grouped by meal type", () => {
    const state: DailyTrackerState = {
      date: "2026-04-28",
      targetCalories: 2200,
      entries: [
        {
          id: "e1",
          name: "חביתה",
          calories: 300,
          protein: 20,
          carbohydrates: 2,
          fat: 18,
          addedAt: 1,
          mealType: "breakfast",
        },
      ],
    };

    render(
      <DailyTracker
        state={state}
        history={[]}
        streak={0}
        setTarget={() => {}}
        addEntry={() => {}}
        removeEntry={() => {}}
        resetDay={() => {}}
      />
    );

    expect(screen.getByText("ארוחות היום (1)")).toBeInTheDocument();
    expect(screen.getByText("חביתה")).toBeInTheDocument();
    expect(screen.getByText("ארוחת בוקר")).toBeInTheDocument();
  });

  describe("copy last logged day", () => {
    const e = (id: string, name: string) => ({
      id,
      name,
      calories: 100,
      protein: 1,
      carbohydrates: 2,
      fat: 3,
      addedAt: 1,
      mealType: "breakfast" as const,
    });
    const history = [
      { date: "2026-04-27", targetCalories: 2200, entries: [e("a", "לחם"), e("b", "ביצה")] },
    ];

    it("copies every meal from yesterday into today with one tap", () => {
      const addEntry = vi.fn();
      render(
        <DailyTracker
          state={{ date: "2026-04-28", targetCalories: 2200, entries: [] }}
          history={history}
          streak={0}
          setTarget={() => {}}
          addEntry={addEntry}
          removeEntry={() => {}}
          resetDay={() => {}}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "העתק מאתמול (2)" }));
      expect(addEntry).toHaveBeenCalledTimes(2);
      expect(addEntry.mock.calls[0][0]).toMatchObject({ name: "לחם", calories: 100, mealType: "breakfast" });
      expect(addEntry.mock.calls[1][0]).toMatchObject({ name: "ביצה" });
    });

    it("is hidden once today already has meals", () => {
      render(
        <DailyTracker
          state={{ date: "2026-04-28", targetCalories: 2200, entries: [e("t", "קפה")] }}
          history={history}
          streak={0}
          setTarget={() => {}}
          addEntry={() => {}}
          removeEntry={() => {}}
          resetDay={() => {}}
        />
      );
      expect(screen.queryByRole("button", { name: /העתק מאתמול/ })).not.toBeInTheDocument();
    });
  });

  describe("bot robot in the goals card", () => {
    const base = {
      state: { date: "2026-04-28", targetCalories: 2200, entries: [] } as DailyTrackerState,
      history: [],
      streak: 0,
      setTarget: () => {},
      addEntry: () => {},
      removeEntry: () => {},
      resetDay: () => {},
    };

    it("is there while the bot is not connected and opens the link sheet", () => {
      const onOpenBotLink = vi.fn();
      render(<DailyTracker {...base} onOpenBotLink={onOpenBotLink} />);

      fireEvent.click(screen.getByRole("button", { name: "חיבור לבוט" }));
      expect(onOpenBotLink).toHaveBeenCalledTimes(1);
    });

    it("is gone once the bot is connected", () => {
      render(<DailyTracker {...base} />);

      expect(screen.queryByRole("button", { name: "חיבור לבוט" })).not.toBeInTheDocument();
    });
  });
});
