import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReminderTimesPanel } from "../ReminderTimesPanel";

describe("ReminderTimesPanel", () => {
  it("shows the default hour when nothing is chosen", () => {
    render(<ReminderTimesPanel times={{}} onChange={() => {}} />);
    expect(screen.getByLabelText("מים")).toHaveValue("");
    expect(screen.getAllByText(/ברירת מחדל \(20:00\)/).length).toBeGreaterThan(0);
  });

  it("reports a picked hour", () => {
    const onChange = vi.fn();
    render(<ReminderTimesPanel times={{ meals: 13 }} onChange={onChange} />);
    expect(screen.getByLabelText("תזכורת לרשום ארוחות")).toHaveValue("13");
    fireEvent.change(screen.getByLabelText("מים"), { target: { value: "21" } });
    expect(onChange).toHaveBeenCalledWith({ meals: 13, water: 21 });
  });

  it("clears back to default", () => {
    const onChange = vi.fn();
    render(<ReminderTimesPanel times={{ meals: 13 }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("תזכורת לרשום ארוחות"), { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith({});
  });
});
