/**
 * One-file backup of everything the app keeps for a user.
 *
 * Every tracker writes its state into localStorage under `user_<id>:<bucket>`
 * and mirrors the same buckets to the server, so a copy of those keys is a
 * complete backup: meals, water, workouts, goals, settings, the lot.
 */
export const BACKUP_APP = "calorie-calculator";
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  userId: string;
  data: Record<string, string>;
}

const prefixFor = (userId: string) => `user_${userId}:`;

export function collectBackup(userId: string): BackupFile {
  const prefix = prefixFor(userId);
  const data: Record<string, string> = {};
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key || !key.startsWith(prefix)) continue;
    const value = localStorage.getItem(key);
    if (value != null) data[key.slice(prefix.length)] = value;
  }
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    userId,
    data,
  };
}

export function backupFilename(date = new Date()): string {
  const iso = date.toISOString().slice(0, 10);
  return `calorie-backup-${iso}.json`;
}

/** Hands the file to the browser as a download. */
export function downloadBackup(backup: BackupFile): void {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = backupFilename();
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface RestoreResult {
  restored: number;
}

/** Writes a backup back into localStorage. Throws a readable message when the file is not ours. */
export function restoreBackup(userId: string, raw: string): RestoreResult {
  let parsed: Partial<BackupFile>;
  try {
    parsed = JSON.parse(raw) as Partial<BackupFile>;
  } catch {
    throw new Error("הקובץ אינו קובץ גיבוי תקין.");
  }
  if (!parsed || parsed.app !== BACKUP_APP || typeof parsed.data !== "object" || parsed.data === null) {
    throw new Error("זה לא קובץ גיבוי של האפליקציה הזו.");
  }
  const prefix = prefixFor(userId);
  let restored = 0;
  for (const [bucket, value] of Object.entries(parsed.data)) {
    if (typeof value !== "string") continue;
    localStorage.setItem(`${prefix}${bucket}`, value);
    restored += 1;
  }
  return { restored };
}

export function backupSummary(backup: BackupFile): { buckets: number; bytes: number } {
  const serialized = JSON.stringify(backup.data);
  return { buckets: Object.keys(backup.data).length, bytes: new Blob([serialized]).size };
}
