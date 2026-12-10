/**
 * אימונים — the workout screen.
 *
 * One week strip at the top (past days can be opened, future days cannot),
 * one card for the day's workout, one collapsed row per exercise, and one
 * primary action in a sticky bar at the bottom.
 *
 * A set is just weight, reps and an optional failure flag. The three states
 * (לא בוצע / בוצע במלואו / בוצע חלקית) belong to the whole workout.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkoutLog } from "../hooks/useWorkoutLog";
import { formatRest, useRestTimer } from "../hooks/useRestTimer";
import type { WorkoutExercise, WorkoutSessionStatus, WorkoutSet } from "../types/workout";
import {
  SESSION_STATUS_OPTIONS,
  WEEKDAY_LABELS,
  compareToPrevious,
  exerciseMeta,
  findPreviousExercise,
  formatComparison,
  isSetPerformed,
  nextOpenSet,
  plannedRepsForSet,
  prefillNote,
  sessionHeading,
  sessionSetTotals,
  sessionStatus,
  setCounts,
  weekDates,
  weekTotals,
} from "../utils/workout";

interface Props {
  userId: string;
  /** Local calendar day of the tracker (YYYY-MM-DD). */
  todayDate: string;
}

function parseNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

type SetPatch = Partial<Pick<WorkoutSet, "weightKg" | "reps" | "failed">>;

function SetRow({
  set,
  index,
  exercise,
  isNext,
  onPatch,
}: {
  set: WorkoutSet;
  index: number;
  exercise: WorkoutExercise;
  isNext: boolean;
  onPatch: (patch: SetPatch) => void;
}) {
  const target = plannedRepsForSet(exercise, index);
  return (
    <li className={`wt-set${isNext ? " is-next" : ""}`}>
      <span className="wt-set-idx" aria-hidden="true">
        {index + 1}
      </span>
      <label className="wt-field">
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
        <span className="wt-unit">ק״ג</span>
      </label>
      <label className="wt-field">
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
        <span className="wt-unit">חזרות</span>
      </label>
      <button
        type="button"
        className={`wt-fail${set.failed ? " is-on" : ""}`}
        onClick={() => onPatch({ failed: !set.failed })}
        aria-pressed={Boolean(set.failed)}
        aria-label={`סט ${index + 1}: ${set.failed ? "עד כשל" : "לא עד כשל"}`}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          flag
        </span>
        {set.failed ? "כשל" : "לא"}
      </button>
    </li>
  );
}

function ExerciseCard({
  exercise,
  comparisonLine,
  expanded,
  nextSetId,
  onToggle,
  onPatchSet,
  onAddSet,
  onRemove,
  onSwap,
}: {
  exercise: WorkoutExercise;
  comparisonLine: string | null;
  expanded: boolean;
  nextSetId: string | null;
  onToggle: () => void;
  onPatchSet: (setId: string, patch: SetPatch) => void;
  onAddSet: () => void;
  onRemove: () => void;
  onSwap: () => void;
}) {
  const counts = setCounts(exercise);
  const note = prefillNote(exercise);

  return (
    <li className={`wt-ex${expanded ? " is-open" : ""}`}>
      <button type="button" className="wt-ex-head" onClick={onToggle} aria-expanded={expanded}>
        <span className="wt-ex-text">
          <span className="wt-ex-name">
            {exercise.name}
            {exercise.muscle && <span className="wt-ex-muscle">{exercise.muscle}</span>}
          </span>
          <span className="wt-ex-meta">{exerciseMeta(exercise)}</span>
        </span>
        <span className={`wt-ex-progress${counts.performed > 0 ? " is-started" : ""}`}>
          {counts.performed}/{counts.total}
        </span>
        <span className="material-symbols-outlined wt-ex-chevron" aria-hidden="true">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>

      {expanded && (
        <div className="wt-ex-body">
          {note && <p className="wt-note">{note}</p>}
          {exercise.note && <p className="wt-note">{exercise.note}</p>}
          {comparisonLine && <p className="wt-compare">{comparisonLine}</p>}
          <ul className="wt-sets">
            {exercise.sets.map((set, index) => (
              <SetRow
                key={set.id}
                set={set}
                index={index}
                exercise={exercise}
                isNext={set.id === nextSetId}
                onPatch={(patch) => onPatchSet(set.id, patch)}
              />
            ))}
          </ul>
          <div className="wt-ex-actions">
            <button type="button" className="wt-mini" onClick={onAddSet}>
              <span className="material-symbols-outlined" aria-hidden="true">
                add
              </span>
              סט
            </button>
            {exercise.alternatives && exercise.alternatives.length > 1 && (
              <button type="button" className="wt-mini" onClick={onSwap}>
                החלפת תרגיל
              </button>
            )}
            <button
              type="button"
              className="wt-mini wt-mini--quiet"
              onClick={() => {
                if (window.confirm(`להסיר את "${exercise.name}" מהאימון?`)) onRemove();
              }}
            >
              הסרה
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function WorkoutPage({ userId, todayDate }: Props) {
  const [viewDate, setViewDate] = useState(todayDate);
  const log = useWorkoutLog(userId, viewDate, todayDate);
  const rest = useRestTimer();
  const [openId, setOpenId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [swapId, setSwapId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newSets, setNewSets] = useState<number | "">(3);
  const [newRest, setNewRest] = useState<number | "">(60);

  useEffect(() => {
    setViewDate(todayDate);
  }, [todayDate]);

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
    const byDate = new Map(log.sessions.map((item) => [item.date, item]));
    return {
      totals: weekTotals(log.sessions, dates),
      days: dates.map((date, index) => {
        const daySession = byDate.get(date);
        return {
          date,
          label: WEEKDAY_LABELS[index],
          dayNumber: Number(date.slice(8, 10)),
          isToday: date === todayDate,
          isFuture: date > todayDate,
          selected: date === viewDate,
          status: daySession ? sessionStatus(daySession) : ("not_done" as WorkoutSessionStatus),
        };
      }),
    };
  }, [log.sessions, todayDate, viewDate]);

  const totals = session ? sessionSetTotals(session) : null;
  const performed = totals?.performed ?? 0;
  const status = session ? sessionStatus(session) : "not_done";
  const remaining = Math.max(log.weeklyTarget - week.totals.trainedDays, 0);
  const swapExercise = session?.exercises.find((exercise) => exercise.id === swapId) ?? null;

  const globalNextSet = useMemo(() => {
    if (!session) return null;
    for (const exercise of session.exercises) {
      const open = nextOpenSet(exercise);
      if (open) return { exerciseId: exercise.id, setId: open.id };
    }
    return null;
  }, [session]);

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

  const openFirstExercise = () => {
    const first = session?.exercises[0];
    if (first) setOpenId(first.id);
  };

  return (
    <div className="page-container wt-page">
      <header className="wt-head">
        <h2 className="wt-title">אימונים</h2>
        <p className="wt-sub">{sessionHeading(viewDate, session?.name)}</p>
      </header>

      {/* ── השבוע ── */}
      <section className="wt-week" aria-label="השבוע">
        <div className="wt-strip">
          {week.days.map((day) => (
            <button
              key={day.date}
              type="button"
              className={[
                "wt-day",
                day.selected ? "is-selected" : "",
                day.isToday ? "is-today" : "",
                day.isFuture ? "is-future" : "",
                day.status === "full" ? "is-full" : "",
                day.status === "partial" ? "is-partial" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => setViewDate(day.date)}
              disabled={day.isFuture}
              aria-pressed={day.selected}
              aria-label={`${day.label} ${day.dayNumber}${
                day.status === "full" ? " — בוצע במלואו" : day.status === "partial" ? " — בוצע חלקית" : ""
              }${day.isFuture ? " — עוד לא הגיע" : ""}`}
            >
              <span className="wt-day-label">{day.label}</span>
              <span className="wt-day-mark" aria-hidden="true">
                {day.status === "full" ? (
                  <span className="material-symbols-outlined">check</span>
                ) : day.status === "partial" ? (
                  <span className="wt-day-half" />
                ) : null}
              </span>
              <span className="wt-day-num">{day.dayNumber}</span>
            </button>
          ))}
        </div>
        <p className="wt-week-line">
          {week.totals.trainedDays} מתוך {log.weeklyTarget} אימונים · {week.totals.sets} סטים ·{" "}
          {week.totals.failures} עד כשל
          {remaining > 0 ? ` · נותרו ${remaining} השבוע` : ""}
        </p>
      </section>

      {/* ── האימון ── */}
      <section className="wt-card">
        {!session ? (
          <p className="wt-note">טוען את האימון…</p>
        ) : (
          <>
            <div className="wt-card-head">
              <h3 className="wt-card-title">{session.name}</h3>
              <span className="wt-progress">
                {performed} מתוך {totals?.total ?? 0}
              </span>
            </div>

            <div className="wt-status" role="group" aria-label="סטטוס האימון">
              {SESSION_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`wt-status-btn${status === option.id ? " is-active" : ""}`}
                  aria-pressed={status === option.id}
                  onClick={() => log.setSessionStatus(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {performed === 0 && (
              <div className="wt-empty">
                <p>עוד לא נרשמו סטים באימון הזה.</p>
                <button type="button" className="wt-mini wt-mini--cta" onClick={openFirstExercise}>
                  פתח את התרגיל הראשון
                </button>
              </div>
            )}

            <ul className="wt-list">
              {session.exercises.map((exercise) => {
                const previous = findPreviousExercise(log.sessions, exercise.name, viewDate);
                const comparison = compareToPrevious(exercise, previous);
                return (
                  <ExerciseCard
                    key={exercise.id}
                    exercise={exercise}
                    comparisonLine={comparison ? formatComparison(comparison) : null}
                    expanded={openId === exercise.id}
                    nextSetId={
                      globalNextSet && globalNextSet.exerciseId === exercise.id ? globalNextSet.setId : null
                    }
                    onToggle={() => setOpenId((current) => (current === exercise.id ? null : exercise.id))}
                    onPatchSet={(setId, patch) => {
                      const before = exercise.sets.find((set) => set.id === setId);
                      log.patchSet(exercise.id, setId, patch);
                      const justPerformed = typeof patch.reps === "number" && patch.reps > 0;
                      if (justPerformed && !(before && isSetPerformed(before))) {
                        rest.start(exercise.restSec, exercise.name);
                      }
                    }}
                    onAddSet={() => log.addSet(exercise.id)}
                    onRemove={() => log.removeExercise(exercise.id)}
                    onSwap={() => setSwapId(exercise.id)}
                  />
                );
              })}
            </ul>

            <button type="button" className="wt-mini wt-mini--add" onClick={() => setAddOpen(true)}>
              <span className="material-symbols-outlined" aria-hidden="true">
                add
              </span>
              תרגיל
            </button>
          </>
        )}
      </section>

      {/* ── מנוחה בין סטים ── */}
      {rest.timer && (
        <div
          className={`wt-rest${rest.finished ? " is-done" : ""}`}
          role="status"
          aria-live="polite"
        >
          <span className="material-symbols-outlined wt-rest-icon" aria-hidden="true">
            {rest.finished ? "notifications_active" : "timer"}
          </span>
          <span className="wt-rest-time" dir="ltr">
            {formatRest(rest.remaining)}
          </span>
          <span className="wt-rest-label">
            {rest.finished ? "המנוחה הסתיימה" : `מנוחה · ${rest.timer.exerciseName}`}
          </span>
          <button type="button" className="wt-rest-btn" onClick={() => rest.addTime(15)}>
            +15 שנ׳
          </button>
          <button type="button" className="wt-rest-btn" onClick={rest.skip}>
            דלג
          </button>
        </div>
      )}

      {/* ── פעולה ראשית ── */}
      <div className="wt-bar">
        <span className="wt-bar-count">
          {performed} מתוך {totals?.total ?? 0} סטים
        </span>
        {session?.finishedAt ? (
          <button type="button" className="wt-bar-btn wt-bar-btn--done" onClick={log.reopenSession}>
            הסתיים · בטל
          </button>
        ) : (
          <button type="button" className="wt-bar-btn" onClick={log.finishSession} disabled={performed === 0}>
            סיים אימון
          </button>
        )}
      </div>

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
              תרגילים חלופיים לאותה תנועה. המשקל והחזרות נשארים כפי שהם.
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
              <h3>הוספת תרגיל</h3>
              <button type="button" className="ghost" onClick={() => setAddOpen(false)} aria-label="סגור">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <label className="wt-sheet-field">
              <span>שם התרגיל</span>
              <input
                type="text"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="למשל: לחיצת כתפיים"
                autoFocus
              />
            </label>
            <div className="wt-sheet-row">
              <label className="wt-sheet-field">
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
              <label className="wt-sheet-field">
                <span>מנוחה (שנ׳)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={5}
                  value={newRest}
                  onChange={(event) => setNewRest(event.target.value === "" ? "" : Number(event.target.value))}
                />
              </label>
            </div>
            <div className="workout-sheet-actions">
              <button type="button" className="ghost" onClick={() => setAddOpen(false)}>
                ביטול
              </button>
              <button type="button" className="primary" onClick={handleAddExercise} disabled={!newName.trim()}>
                הוסף
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
