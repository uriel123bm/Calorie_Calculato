/**
 * Rest countdown between sets.
 *
 * The countdown is computed from a start timestamp, never from a decrementing
 * counter, so backgrounding the app or a slow frame cannot freeze it. Nothing
 * here blocks: the workout keeps accepting input while it runs.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface RestTimer {
  startedAt: number;
  seconds: number;
  exerciseName: string;
}

export interface UseRestTimerResult {
  timer: RestTimer | null;
  /** Seconds left, recomputed on every tick. */
  remaining: number;
  finished: boolean;
  start: (seconds: number, exerciseName: string) => void;
  addTime: (seconds: number) => void;
  skip: () => void;
}

const TICK_MS = 250;
const DONE_HOLD_MS = 6000;

export function useRestTimer(): UseRestTimerResult {
  const [timer, setTimer] = useState<RestTimer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [finished, setFinished] = useState(false);
  const buzzRef = useRef(false);

  useEffect(() => {
    if (!timer) return;
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, [timer]);

  const remaining = timer ? Math.max(0, timer.seconds - (now - timer.startedAt) / 1000) : 0;

  useEffect(() => {
    if (!timer || remaining > 0 || buzzRef.current) return;
    buzzRef.current = true;
    setFinished(true);
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([180, 90, 180]);
    }
    const hold = window.setTimeout(() => {
      setTimer(null);
      setFinished(false);
      buzzRef.current = false;
    }, DONE_HOLD_MS);
    return () => window.clearTimeout(hold);
  }, [timer, remaining]);

  const start = useCallback((seconds: number, exerciseName: string) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    buzzRef.current = false;
    setFinished(false);
    setNow(Date.now());
    setTimer({ startedAt: Date.now(), seconds, exerciseName });
  }, []);

  const addTime = useCallback((seconds: number) => {
    setTimer((current) => {
      if (!current) return current;
      buzzRef.current = false;
      setFinished(false);
      return { ...current, seconds: current.seconds + seconds };
    });
    setNow(Date.now());
  }, []);

  const skip = useCallback(() => {
    buzzRef.current = false;
    setFinished(false);
    setTimer(null);
  }, []);

  return { timer, remaining, finished, start, addTime, skip };
}

/** 0:45 / 1:30 */
export function formatRest(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
