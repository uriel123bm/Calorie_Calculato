/**
 * ReminderTimesSheet — the settings menu keeps one row ("זמני תזכורות") that
 * opens this sheet, where the five reminder-time pickers are readable at
 * narrow phone widths.
 */
import { useEffect } from "react";
import { ReminderTimesPanel } from "./ReminderTimesPanel";
import type { ReminderTimes } from "../utils/reminderTimes";

interface Props {
  open: boolean;
  times: ReminderTimes;
  onChange: (next: ReminderTimes) => void;
  onClose: () => void;
}

export function ReminderTimesSheet({ open, times, onChange, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="reminder-sheet-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="reminder-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="זמני תזכורות"
      >
        <div className="reminder-sheet-head">
          <h3 className="reminder-sheet-title">זמני תזכורות</h3>
          <button
            type="button"
            className="ghost reminder-sheet-close"
            onClick={onClose}
            aria-label="סגור"
            title="סגור"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
        <ReminderTimesPanel times={times} onChange={onChange} />
      </div>
    </div>
  );
}
