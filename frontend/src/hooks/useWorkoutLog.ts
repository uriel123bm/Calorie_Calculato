/**
 * Workout log storage — same shape as the app's other trackers:
 * localStorage first, mirrored to the server through `schedulePush`.
 *
 * Key: `user_<uid>:workout_log:v1`  →  sync bucket "workout_log".
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isSyncHydrated,
  schedulePush,
  subscribeSyncRefreshed,
  whenSyncHydrated,
} from "../services/sync";
import { DEFAULT_WORKOUT_TEMPLATE } from "../types/workout";
import type { WorkoutLogState, WorkoutSession, WorkoutSessionStatus, WorkoutSet } from "../types/workout";
import { buildCustomExercise, buildSessionFromTemplate, createSet, isSessionEmpty } from "../utils/workout";

const logKey = (uid: string) => `user_${uid}:workout_log:v1`;
const prefsKey = (uid: string) => `user_${uid}:workout_prefs:v1`;

export function loadWorkoutLog(uid: string): WorkoutLogState {
  try {
    const raw = localStorage.getItem(logKey(uid));
    if (!raw) return { version: 1, sessions: [] };
    const parsed = JSON.parse(raw) as Partial<WorkoutLogState> | null;
    const sessions = Array.isArray(parsed?.sessions) ? (parsed?.sessions as WorkoutSession[]) : [];
    return { version: 1, sessions: sessions.filter((s) => s && typeof s.date === "string") };
  } catch {
    return { version: 1, sessions: [] };
  }
}

function saveWorkoutLog(uid: string, state: WorkoutLogState): void {
  try {
    localStorage.setItem(logKey(uid), JSON.stringify(state));
  } catch {
    /* ignore quota errors */
  }
}

/** Weekly workout target the progress page already stores (default 3). */
function readWeeklyTarget(uid: string): number {
  try {
    const raw = localStorage.getItem(prefsKey(uid));
    if (!raw) return 3;
    const parsed = JSON.parse(raw) as { targetSessions?: unknown };
    const value = Number(parsed?.targetSessions);
    return Number.isFinite(value) && value > 0 ? Math.max(1, Math.floor(value)) : 3;
  } catch {
    return 3;
  }
}

export interface UseWorkoutLogResult {
  sessions: WorkoutSession[];
  todaySession: WorkoutSession | null;
  weeklyTarget: number;
  patchSet: (
    exerciseId: string,
    setId: string,
    patch: Partial<Pick<WorkoutSet, "weightKg" | "reps" | "failed">>
  ) => void;
  addExercise: (name: string, sets: number, restSec: number) => void;
  addSet: (exerciseId: string) => void;
  removeExercise: (exerciseId: string) => void;
  finishSession: () => void;
  reopenSession: () => void;
  setSessionStatus: (status: WorkoutSessionStatus) => void;
  substituteExercise: (exerciseId: string, name: string) => void;
}

export function useWorkoutLog(
  userId: string,
  activeDate: string,
  todayDate: string = activeDate
): UseWorkoutLogResult {
  const [sessions, setSessions] = useState<WorkoutSession[]>(() => loadWorkoutLog(userId).sessions);
  const [weeklyTarget, setWeeklyTarget] = useState<number>(() => readWeeklyTarget(userId));
  const [ready, setReady] = useState(() => isSyncHydrated(userId));

  const refresh = useCallback(() => {
    setSessions(loadWorkoutLog(userId).sessions);
    setWeeklyTarget(readWeeklyTarget(userId));
  }, [userId]);

  useEffect(() => {
    return whenSyncHydrated(userId, () => {
      refresh();
      setReady(true);
    });
  }, [userId, refresh]);

  /** Never leave today's workout stuck on a loading line if sync hydration stalls. */
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    return subscribeSyncRefreshed((uid) => {
      if (uid === userId) refresh();
    });
  }, [userId, refresh]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return;
      if (event.key !== logKey(userId) && event.key !== prefsKey(userId)) return;
      refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId, refresh]);

  const persist = useCallback(
    (next: WorkoutSession[]) => {
      setSessions(next);
      saveWorkoutLog(userId, { version: 1, sessions: next });
      schedulePush(userId);
    },
    [userId]
  );

  /** Today always has a session built from the template; empty leftovers are dropped. */
  useEffect(() => {
    if (!ready) return;
    const hasActive = sessions.some((session) => session.date === activeDate);
    const pruned = sessions.filter(
      (session) => !isSessionEmpty(session) || session.date === todayDate || session.date === activeDate
    );
    if (hasActive && pruned.length === sessions.length) return;
    const next = hasActive
      ? pruned
      : [buildSessionFromTemplate(DEFAULT_WORKOUT_TEMPLATE, activeDate, pruned), ...pruned];
    persist(next);
  }, [ready, sessions, activeDate, todayDate, persist]);

  const todaySession = useMemo(
    () => sessions.find((session) => session.date === activeDate) ?? null,
    [sessions, activeDate]
  );

  const patchToday = useCallback(
    (updater: (session: WorkoutSession) => WorkoutSession) => {
      const next = sessions.map((session) =>
        session.date === activeDate ? { ...updater(session), updatedAt: Date.now() } : session
      );
      persist(next);
    },
    [sessions, activeDate, persist]
  );

  const patchSet = useCallback(
    (
      exerciseId: string,
      setId: string,
      patch: Partial<Pick<WorkoutSet, "weightKg" | "reps" | "failed">>
    ) => {
      patchToday((session) => ({
        ...session,
        exercises: session.exercises.map((exercise) =>
          exercise.id !== exerciseId
            ? exercise
            : {
                ...exercise,
                sets: exercise.sets.map((set) => (set.id === setId ? { ...set, ...patch } : set)),
              }
        ),
      }));
    },
    [patchToday]
  );

  const addExercise = useCallback(
    (name: string, sets: number, restSec: number) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      patchToday((session) => ({
        ...session,
        exercises: [...session.exercises, buildCustomExercise(trimmed, sets, restSec)],
      }));
    },
    [patchToday]
  );

  const addSet = useCallback(
    (exerciseId: string) => {
      patchToday((session) => ({
        ...session,
        exercises: session.exercises.map((exercise) =>
          exercise.id !== exerciseId
            ? exercise
            : {
                ...exercise,
                plannedReps: [...exercise.plannedReps, exercise.plannedReps[exercise.plannedReps.length - 1] ?? "max"],
                sets: [...exercise.sets, createSet()],
              }
        ),
      }));
    },
    [patchToday]
  );

  const removeExercise = useCallback(
    (exerciseId: string) => {
      patchToday((session) => ({
        ...session,
        exercises: session.exercises.filter((exercise) => exercise.id !== exerciseId),
      }));
    },
    [patchToday]
  );

  const substituteExercise = useCallback(
    (exerciseId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      patchToday((session) => ({
        ...session,
        exercises: session.exercises.map((exercise) =>
          exercise.id === exerciseId ? { ...exercise, name: trimmed } : exercise
        ),
      }));
    },
    [patchToday]
  );

  const setSessionStatus = useCallback(
    (status: WorkoutSessionStatus) => {
      patchToday((session) => ({ ...session, status, statusManual: true }));
    },
    [patchToday]
  );

  const finishSession = useCallback(() => {
    patchToday((session) => ({ ...session, finishedAt: Date.now() }));
  }, [patchToday]);

  const reopenSession = useCallback(() => {
    patchToday((session) => {
      const { finishedAt: _finishedAt, ...rest } = session;
      return rest;
    });
  }, [patchToday]);

  return {
    sessions,
    todaySession,
    weeklyTarget,
    patchSet,
    addExercise,
    addSet,
    removeExercise,
    finishSession,
    reopenSession,
    setSessionStatus,
    substituteExercise,
  };
}
