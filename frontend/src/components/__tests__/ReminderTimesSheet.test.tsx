import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReminderTimesSheet } from "../ReminderTimesSheet";
import { REMINDER_LABELS, REMINDER_KINDS } from "../../utils/reminderTimes";

describe("ReminderTimesSheet", () => {
  it("renders nothing while closed", () => {
    render(
      <ReminderTimesSheet open={false} times={{}} onChange={() => {}} onClose={() => {}} />
    );
    expect(screen.queryByRole("dialog", { name: "זמני תזכורות" })).not.toBeInTheDocument();
  });

  it("holds all five reminder pickers", () => {
    render(<ReminderTimesSheet open times={{}} onChange={() => {}} onClose={() => {}} />);

    expect(screen.getByRole("dialog", { name: "זמני תזכורות" })).toBeInTheDocument();
    for (const kind of REMINDER_KINDS) {
      expect(screen.getByLabelText(REMINDER_LABELS[kind])).toBeInTheDocument();
    }
    expect(screen.getByText(/שעון ישראל/)).toBeInTheDocument();
  });

  it("reports a picked hour and closes from the close button", () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<ReminderTimesSheet open times={{}} onChange={onChange} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("מים"), { target: { value: "21" } });
    expect(onChange).toHaveBeenCalledWith({ water: 21 });

    fireEvent.click(screen.getByRole("button", { name: "סגור" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
