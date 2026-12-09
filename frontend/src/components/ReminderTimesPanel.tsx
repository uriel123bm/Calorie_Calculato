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

/**
 * The five reminder-time pickers. Rendered inside the "זמני תזכורות" sheet so
 * each picker gets a full-width row instead of a clipped select in the menu.
 */
export function ReminderTimesPanel({ times, onChange }: Props) {
  const handle = (kind: ReminderKind, value: string) => {
    onChange(withReminderHour(times, kind, value === "" ? null : Number(value)));
  };

  return (
    <div className="reminder-times">
      <p className="reminder-times-note">
        השעות לפי שעון ישראל. כל תזכורת נשלחת בסביבות השעה שנבחרה.
      </p>
      {REMINDER_KINDS.map((kind) => (
        <label key={kind} className="reminder-row">
          <span className="reminder-row-label">{REMINDER_LABELS[kind]}</span>
          <select
            className="reminder-row-select"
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
    </div>
  );
}
