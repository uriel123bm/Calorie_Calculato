export type ReminderKind = "vitamins" | "meals" | "water" | "evening" | "weekly";

export type ReminderTimes = Partial<Record<ReminderKind, number>>;

export const REMINDER_KINDS: ReminderKind[] = ["vitamins", "meals", "water", "evening", "weekly"];

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  vitamins: "ויטמינים",
  meals: "תזכורת לרשום ארוחות",
  water: "מים",
  evening: "סיכום ערב",
  weekly: "סיכום שבועי (ימי ראשון)",
};

/** Hours (Israel time) used by the fixed daily reminders. */
export const DEFAULT_REMINDER_HOURS: Record<ReminderKind, number> = {
  vitamins: 8,
  meals: 12,
  water: 20,
  evening: 20,
  weekly: 8,
};

export function formatHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** Keep only known kinds with an integer hour in 0..23. */
export function parseReminderTimes(raw: unknown): ReminderTimes {
  if (!raw || typeof raw !== "object") return {};
  const src = raw as Record<string, unknown>;
  const out: ReminderTimes = {};
  for (const kind of REMINDER_KINDS) {
    const v = src[kind];
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23) out[kind] = v;
  }
  return out;
}

/** Set one kind to an hour, or clear it (null) to go back to the default. */
export function withReminderHour(times: ReminderTimes, kind: ReminderKind, hour: number | null): ReminderTimes {
  const next: ReminderTimes = { ...times };
  if (hour === null || !Number.isInteger(hour) || hour < 0 || hour > 23) delete next[kind];
  else next[kind] = hour;
  return next;
}
