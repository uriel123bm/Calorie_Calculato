/**
 * גיבוי ושחזור — one JSON file with everything the app keeps for this user.
 */
import { useEffect, useRef, useState } from "react";
import {
  backupFilename,
  backupSummary,
  collectBackup,
  downloadBackup,
  restoreBackup,
} from "../utils/backup";

interface Props {
  open: boolean;
  userId: string;
  onClose: () => void;
}

export function BackupSheet({ open, userId, onClose }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ buckets: number; bytes: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMessage(null);
    setError(null);
    try {
      setSummary(backupSummary(collectBackup(userId)));
    } catch {
      setSummary(null);
    }
  }, [open, userId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleExport = () => {
    try {
      const backup = collectBackup(userId);
      downloadBackup(backup);
      setError(null);
      setMessage(`הקובץ ${backupFilename()} הורד.`);
    } catch {
      setError("לא הצלחנו ליצור את הקובץ בדפדפן הזה.");
    }
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const result = restoreBackup(userId, text);
      setError(null);
      setMessage(`שוחזרו ${result.restored} פריטים. טוען מחדש…`);
      window.setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      setMessage(null);
      setError(err instanceof Error ? err.message : "השחזור נכשל.");
    }
  };

  return (
    <div
      className="workout-sheet-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="workout-sheet" role="dialog" aria-modal="true" aria-label="גיבוי ושחזור">
        <div className="workout-sheet-head">
          <h3>גיבוי ושחזור</h3>
          <button type="button" className="ghost" onClick={onClose} aria-label="סגור">
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <p className="backup-note">
          הנתונים שלך שמורים במכשיר הזה ובדפדפן, ומסונכרנים לשרת של האפליקציה. הקובץ כאן הוא עותק מלא
          שלהם — ארוחות, אימונים, יעדים והגדרות — לשמירה או לשחזור במכשיר אחר.
        </p>

        {summary && (
          <p className="backup-summary">
            {summary.buckets} סוגי נתונים · {Math.max(1, Math.round(summary.bytes / 1024))} ק״ב
          </p>
        )}

        <div className="backup-actions">
          <button type="button" className="primary backup-btn" onClick={handleExport}>
            <span className="material-symbols-outlined" aria-hidden="true">
              download
            </span>
            ייצוא לקובץ
          </button>
          <button
            type="button"
            className="backup-btn"
            onClick={() => fileRef.current?.click()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              upload
            </span>
            שחזור מקובץ
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="backup-file-input"
            onChange={(event) => void handleImport(event.target.files?.[0])}
          />
        </div>

        {message && (
          <p className="backup-message" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="backup-error" role="alert">
            {error}
          </p>
        )}

        <div className="workout-sheet-actions">
          <button type="button" className="ghost" onClick={onClose}>
            סגור
          </button>
        </div>
      </div>
    </div>
  );
}
