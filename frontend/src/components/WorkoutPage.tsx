/**
 * אימונים — today's workout, one expandable row per exercise.
 *
 * Follows the shape of his plan app: a week strip, a workout card with a
 * done/partial/not-done status, exercises that carry sets, reps and rest, and
 * weight + reps prefilled from the previous session of the same exercise.
 * On top of that every set has its own done/partial/not-done state (his ask)
 * and an optional failure flag.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkoutLog } from "../hooks/useWorkoutLog";
import type { WorkoutExercise, WorkoutSet, WorkoutSetStatus } from "../types/workout";
import {
  SESSION_STATUS_OPTIONS,
  SET_STATUS_OPTIONS,
  WEEKDAY_LABELS,
  compareToPrevious,
  findPreviousExercise,
  formatComparison,
  isSessionTrained,
  plannedRepsForSet,
  prefillNote,
  restLabel,
  sessionSetTotals,
  sessionStatus,
  setCounts,
  setsLabel,
  weekDates,
  weekTotals,
} from "../utils/workout";

interface Props {
  userId: string;
  /** Local calendar day of the tracker (YYYY-MM-DD). */
  todayDate: string;
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

function parseNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

type SetPatch = Partial<Pick<WorkoutSet, "weightKg" | "reps" | "status" | "failed">>;

function SetRow({
  set,
  index,
  exercise,
  onPatch,
}: {
  set: WorkoutSet;
  index: number;
  exercise: WorkoutExercise;
  onPatch: (patch: SetPatch) => void;
}) {
  const target = plannedRepsForSet(exercise, index);
  return (
    <li className={`workout-set${set.status ? ` workout-set--${set.status}` : ""}`}>
      <div className="workout-set-top">
        <span className="workout-set-index">{index + 1}</span>
        <label className="workout-set-field">
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step={0.5}
            value={set.weightKg ?? ""}
            onChange={(event) => onPatch({ weightKg: parseNumber(event.target.value) })}
            aria-label={`משקל סט ${index + 1} בק״ג`}
            placeholder="—"
          />
          <span className="workout-set-unit">ק״ג</span>
        </label>
        <label className="workout-set-field">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={set.reps ?? ""}
            onChange={(event) => onPatch({ reps: parseNumber(event.target.value) })}
            aria-label={`חזרות סט ${index + 1}`}
            placeholder={target === "max" ? "מקס׳" : String(target)}
          />
          <span className="workout-set-unit">חזרות</span>
        </label>
        <button
          type="button"
          className={`workout-set-flag${set.failed ? " is-on" : ""}`}
          onClick={() => onPatch({ failed: !set.failed })}
          aria-pressed={Boolean(set.failed)}
          title="סימון כשל (אופציונלי)"
        >
          <span className="material-symbols-outlined">flag</span>
          כשל
        </button>
      </div>
      <div className="workout-set-status" role="group" aria-label={`מצב סט ${index + 1}`}>
        {SET_STATUS_OPTIONS.map((option) => {
          const active = set.status === option.id;
          return (
            <button
              key={option.id}
              type="button"
              className={`workout-status-chip workout-status-chip--${option.id}${active ? " is-active" : ""}`}
              aria-pressed={active}
              onClick={() => onPatch({ status: active ? null : (option.id as WorkoutSetStatus) })}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </li>
  );
}

function ExerciseCard({
  exercise,
  comparisonLine,
  expanded,
  onToggle,
  onPatchSet,
  onAddSet,
  onRemove,
  onSwap,
}: {
  exercise: WorkoutExercise;
  comparisonLine: string | null;
  expanded: boolean;
  onToggle: () => void;
  onPatchSet: (setId: string, patch: SetPatch) => void;
  onAddSet: () => void;
  onRemove: () => void;
  onSwap: () => void;
}) {
  const counts = setCounts(exercise);
  const performed = counts.done + counts.partial;

  return (
    <li className={`workout-ex${expanded ? " workout-ex--open" : ""}`}>
      <button type="button" className="workout-ex-head" onClick={onToggle} aria-expanded={expanded}>
        <span className="workout-ex-text">
          <span className="workout-ex-name">{exercise.name}</span>
          <span className="workout-ex-meta">
            {setsLabel(exercise)} · {restLabel(exercise)}
          </span>
        </span>
        <span className={`workout-ex-badge${performed > 0 ? " is-done" : ""}`}>
          {performed}/{counts.total}
        </span>
        <span className="material-symbols-outlined workout-ex-chevron" aria-hidden="true">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>

      {expanded && (
        <div className="workout-ex-body">
          {exercise.muscle && <span className="workout-ex-muscle">{exercise.muscle}</span>}
          {exercise.note && <p className="workout-ex-note">{exercise.note}</p>}
          <p className="workout-ex-prefill">{prefillNote(exercise)}</p>
          {comparisonLine && <p className="workout-compare">{comparisonLine}</p>}
          <div className="workout-set-head" aria-hidden="true">
            <span className="workout-set-head-index">סט</span>
            <span className="workout-set-head-field">משקל (ק״ג)</span>
            <span className="workout-set-head-field">חזרות</span>
            <span className="workout-set-head-flag">עד כשל</span>
          </div>
          <ul className="workout-set-list">
            {exercise.sets.map((set, index) => (
              <SetRow
                key={set.id}
                set={set}
                index={index}
                exercise={exercise}
                onPatch={(patch) => onPatchSet(set.id, patch)}
              />
            ))}
          </ul>
          <div className="workout-ex-actions">
            <button type="button" className="ghost workout-ex-add-set" onClick={onAddSet}>
              + הוספת סט
            </button>
            {exercise.alternatives && exercise.alternatives.length > 1 && (
              <button type="button" className="ghost workout-ex-swap" onClick={onSwap}>
                החלפת תרגיל
              </button>
            )}
            <button
              type="button"
              className="ghost workout-ex-remove"
              onClick={() => {
                if (window.confirm(`להסיר את "${exercise.name}" מהאימון?`)) onRemove();
              }}
            >
              הסר תרגיל
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function WorkoutPage({ userId, todayDate }: Props) {
  const log = useWorkoutLog(userId, todayDate);
  const [openId, setOpenId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [swapId, setSwapId] = useState<string | null>(null);
  const [showFailureHelp, setShowFailureHelp] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSets, setNewSets] = useState<number | "">(3);
  const [newRest, setNewRest] = useState<number | "">(60);

  const session = log.todaySession;

  useEffect(() => {
    if (!addOpen && !swapId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAddOpen(false);
        setSwapId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, swapId]);

  const week = useMemo(() => {
    const dates = weekDates(todayDate);
    const totals = weekTotals(log.sessions, dates);
    const trainedDays = new Set(
      log.sessions.filter((item) => isSessionTrained(item) && dates.includes(item.date)).map((item) => item.date)
    );
    return {
      totals,
      days: dates.map((date, index) => ({
        date,
        label: WEEKDAY_LABELS[index],
        dayNumber: Number(date.slice(8, 10)),
        isToday: date === todayDate,
        isFuture: date > todayDate,
        trained: trainedDays.has(date),
      })),
    };
  }, [log.sessions, todayDate]);

  const totals = session ? sessionSetTotals(session) : null;
  const completedSets = totals ? totals.done + totals.partial : 0;
  const everTrained = log.sessions.some(isSessionTrained);
  const status = session ? sessionStatus(session) : "not_done";
  const remaining = Math.max(log.weeklyTarget - week.totals.trainedDays, 0);
  const swapExercise = session?.exercises.find((exercise) => exercise.id === swapId) ?? null;

  const handleAddExercise = useCallback(() => {
    const name = newName.trim();
    if (!name) return;
    const sets = typeof newSets === "number" && newSets > 0 ? newSets : 3;
    const rest = typeof newRest === "number" && newRest >= 0 ? newRest : 60;
    log.addExercise(name, sets, rest);
    setNewName("");
    setNewSets(3);
    setNewRest(60);
    setAddOpen(false);
  }, [log, newName, newSets, newRest]);

  return (
    <div className="page-container workout-page">
      <div className="page-hero">
        <span className="material-symbols-outlined page-hero-icon">fitness_center</span>
        <div>
          <h2 className="page-title">אימונים</h2>
          <p className="page-subtitle">
            {new Date(`${todayDate}T00:00:00`).toLocaleDateString("he-IL", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
            {session ? ` · ${session.name}` : ""}
          </p>
        </div>
      </div>

      {/* ── השבוע ── */}
      <section className="section workout-week">
        <div className="workout-week-head">
          <h2>
            <span className="material-symbols-outlined">calendar_view_week</span>
            השבוע
          </h2>
          <span className="workout-week-count">
            {week.totals.trainedDays} מתוך {log.weeklyTarget} אימונים
          </span>
        </div>
        <div className="workout-week-strip">
          {week.days.map((day) => (
            <div
              key={day.date}
              className={[
                "workout-week-cell",
                day.trained ? "is-done" : "",
                day.isToday ? "is-today" : "",
                day.isFuture ? "is-future" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span className="workout-week-label">{day.label}</span>
              <span className="workout-week-dot" aria-hidden="true">
                {day.trained ? "✓" : ""}
              </span>
              <span className="workout-week-date">{day.dayNumber}</span>
            </div>
          ))}
        </div>
        <div className="workout-week-numbers">
          <div className="workout-week-number">
            <span className="workout-week-number-value">{week.totals.sets}</span>
            <span className="workout-week-number-label">סטים שנרשמו</span>
          </div>
          <div className="workout-week-number">
            <span className="workout-week-number-value">{week.totals.failures}</span>
            <span className="workout-week-number-label">עד כשל</span>
          </div>
        </div>
        <p className="workout-week-note">
          {remaining > 0
            ? remaining === 1
              ? `נותר אימון אחד כדי לעמוד ביעד השבועי (${log.weeklyTarget}).`
              : `נותרו ${remaining} אימונים כדי לעמוד ביעד השבועי (${log.weeklyTarget}).`
            : week.totals.trainedDays > 0
              ? "היעד השבועי הושלם."
              : "עוד לא סומן אימון השבוע."}
        </p>
      </section>

      {/* ── אימון היום ── */}
      <section className="section workout-today">
        <div className="workout-today-head">
          <h2>
            <span className="material-symbols-outlined">exercise</span>
            {session ? session.name : "אימון היום"}
          </h2>
          {totals && (
            <span className="workout-today-pill">
              {completedSets}/{totals.total} סטים
            </span>
          )}
        </div>

        {!session ? (
          <p className="hint">טוען את האימון…</p>
        ) : (
          <>
            <p className="workout-today-state">
              {session.exercises.length} תרגילים · {totals?.total ?? 0} סטים
              {session.finishedAt ? ` · הסתיים ב-${formatClock(session.finishedAt)}` : ""}
            </p>

            <div className="workout-session-status" role="group" aria-label="סטטוס אימון">
              {SESSION_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`workout-session-chip${status === option.id ? " is-active" : ""}`}
                  aria-pressed={status === option.id}
                  onClick={() => log.setSessionStatus(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {!everTrained && completedSets === 0 && (
              <div className="workout-empty">
                <p className="workout-empty-title">עוד לא נרשמו נתונים באימון הזה</p>
                <p className="workout-empty-sub">
                  פתחו תרגיל, הזינו משקל וחזרות לכל סט וסמנו מה בוצע. אפשר להוסיף תרגילים משלכם בסוף הרשימה.
                </p>
              </div>
            )}

            <ul className="workout-list">
              {session.exercises.map((exercise) => {
                const previous = findPreviousExercise(log.sessions, exercise.name, todayDate);
                const comparison = compareToPrevious(exercise, previous);
                return (
                  <ExerciseCard
                    key={exercise.id}
                    exercise={exercise}
                    comparisonLine={comparison ? formatComparison(comparison) : null}
                    expanded={openId === exercise.id}
                    onToggle={() => setOpenId((current) => (current === exercise.id ? null : exercise.id))}
                    onPatchSet={(setId, patch) => log.patchSet(exercise.id, setId, patch)}
                    onAddSet={() => log.addSet(exercise.id)}
                    onRemove={() => log.removeExercise(exercise.id)}
                    onSwap={() => setSwapId(exercise.id)}
                  />
                );
              })}
            </ul>

            <button
              type="button"
              className="ghost workout-failure-help"
              onClick={() => setShowFailureHelp((value) => !value)}
              aria-expanded={showFailureHelp}
            >
              מה זה כשל?
            </button>
            {showFailureHelp && (
              <p className="hint workout-failure-help-text">
                כשל הוא סט שבו לא הצלחת להשלים עוד חזרה אחת בתנועה מלאה. מסמנים אותו רק כשהוא קרה — הוא לא שדה חובה.
              </p>
            )}

            <div className="workout-actions">
              <button type="button" className="ghost workout-add-btn" onClick={() => setAddOpen(true)}>
                <span className="material-symbols-outlined">add</span>
                הוסף תרגיל
              </button>
              {session.finishedAt ? (
                <button type="button" className="ghost" onClick={log.reopenSession}>
                  בטל סיום
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  onClick={log.finishSession}
                  disabled={completedSets === 0}
                >
                  סיים אימון
                </button>
              )}
            </div>
          </>
        )}
      </section>


      {swapExercise && swapExercise.alternatives && (
        <div
          className="workout-sheet-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSwapId(null);
          }}
        >
          <div className="workout-sheet" role="dialog" aria-modal="true" aria-label="החלפת תרגיל">
            <div className="workout-sheet-head">
              <h3>החלפת תרגיל</h3>
              <button type="button" className="ghost" onClick={() => setSwapId(null)} aria-label="סגור">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <p className="hint" style={{ marginTop: 0 }}>
              תרגילים חלופיים לאותה תנועה. המשקל והחזרות שנשמרו נשארים כפי שהם.
            </p>
            <ul className="workout-swap-list">
              {swapExercise.alternatives.map((option) => {
                const active = option === swapExercise.name;
                return (
                  <li key={option}>
                    <button
                      type="button"
                      className={`workout-swap-option${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => {
                        log.substituteExercise(swapExercise.id, option);
                        setSwapId(null);
                      }}
                    >
                      {option}
                      {active && <span className="material-symbols-outlined">check</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="workout-sheet-actions">
              <button type="button" className="ghost" onClick={() => setSwapId(null)}>
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div
          className="workout-sheet-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setAddOpen(false);
          }}
        >
          <div className="workout-sheet" role="dialog" aria-modal="true" aria-label="הוספת תרגיל">
            <div className="workout-sheet-head">
              <h3>תרגיל חדש</h3>
              <button type="button" className="ghost" onClick={() => setAddOpen(false)} aria-label="סגור">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <label className="workout-field">
              <span>שם התרגיל</span>
              <input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="לדוגמה: לחיצת כתפיים"
                autoFocus
              />
            </label>
            <div className="workout-field-row">
              <label className="workout-field">
                <span>סטים</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={12}
                  value={newSets}
                  onChange={(event) => setNewSets(event.target.value === "" ? "" : Number(event.target.value))}
                />
              </label>
              <label className="workout-field">
                <span>מנוחה (שניות)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={600}
                  step={10}
                  value={newRest}
                  onChange={(event) => setNewRest(event.target.value === "" ? "" : Number(event.target.value))}
                />
              </label>
            </div>
            <p className="hint">משקל וחזרות ממלאים אחרי ההוספה. האפליקציה לא מציעה תרגילים בעצמה.</p>
            <div className="workout-sheet-actions">
              <button type="button" className="ghost" onClick={() => setAddOpen(false)}>
                ביטול
              </button>
              <button type="button" className="primary" onClick={handleAddExercise} disabled={!newName.trim()}>
                הוסף תרגיל
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
