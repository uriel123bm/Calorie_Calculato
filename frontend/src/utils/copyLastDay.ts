import type { DayLog } from "../types";

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface LastLoggedDay {
  date: string;
  isYesterday: boolean;
  entries: DayLog["entries"];
}

/** Most recent past day that has logged meals, for a one-tap "copy that day". */
export function lastLoggedDay(history: DayLog[], today: string): LastLoggedDay | null {
  let best: DayLog | null = null;
  for (const log of history) {
    if (log.date >= today || log.entries.length === 0) continue;
    if (!best || log.date > best.date) best = log;
  }
  if (!best) return null;
  return {
    date: best.date,
    isYesterday: best.date === shiftDay(today, -1),
    entries: best.entries,
  };
}
