import {
  DEFAULT_REMINDER_HOURS,
  formatHour,
  REMINDER_KINDS,
  REMINDER_LABELS,
  withReminderHour,
  type ReminderKind,
  type ReminderTimes,
} from "../utils/reminderTimes";

interface Props {
  times: ReminderTimes;
  onChange: (next: ReminderTimes) => void;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function ReminderTimesPanel({ times, onChange }: Props) {
  const handle = (kind: ReminderKind, value: string) => {
    onChange(withReminderHour(times, kind, value === "" ? null : Number(value)));
  };

  return (
    <div className="reminder-times" style={{ padding: "8px 12px", display: "grid", gap: 8 }}>
      <strong style={{ fontSize: 13 }}>זמני תזכורות (שעון ישראל)</strong>
      {REMINDER_KINDS.map((kind) => (
        <label key={kind} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
          <span>{REMINDER_LABELS[kind]}</span>
          <select
            aria-label={REMINDER_LABELS[kind]}
            value={times[kind] === undefined ? "" : String(times[kind])}
            onChange={(e) => handle(kind, e.target.value)}
          >
            <option value="">ברירת מחדל ({formatHour(DEFAULT_REMINDER_HOURS[kind])})</option>
            {HOURS.map((h) => (
              <option key={h} value={h}>
                {formatHour(h)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <span style={{ fontSize: 11, opacity: 0.7 }}>התזכורת נשלחת בסביבות השעה שנבחרה.</span>
    </div>
  );
}
