/**
 * Workout tracking: today's session, its exercises and sets.
 *
 * The default template is his own full-body plan, taken from the plan page of
 * his coaching app (seven exercises, in this order). It lives here as plain
 * data so the plan can grow by appending one entry to `exercises`.
 */

export type WorkoutSetStatus = "done" | "partial" | "missed";

/** Status of the whole workout, the way his plan app records it. */
export type WorkoutSessionStatus = "not_done" | "full" | "partial";

export interface WorkoutSet {
  id: string;
  /** null = not filled in yet (bodyweight exercises may stay 0). */
  weightKg: number | null;
  reps: number | null;
  /** null = the set has not been marked yet. */
  status: WorkoutSetStatus | null;
  /** Optional failure flag ("כשל") — never required to save a set. */
  failed?: boolean;
}

export interface WorkoutExercise {
  id: string;
  name: string;
  /** Muscle group label shown under the name (e.g. "חזה"). */
  muscle?: string;
  /** Free text shown under the exercise name. */
  note?: string;
  restSec: number;
  /** Rep target per set; "max" = as many reps as possible. */
  plannedReps: (number | "max")[];
  sets: WorkoutSet[];
  source: "template" | "custom";
  /** Day the weight/reps were prefilled from, when they came from an earlier session. */
  prefilledFrom?: string;
  /** Equivalent movements he can switch this exercise to by hand. */
  alternatives?: string[];
}

export interface WorkoutSession {
  id: string;
  /** Local calendar day YYYY-MM-DD. */
  date: string;
  templateId: string;
  name: string;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  status: WorkoutSessionStatus;
  /** True once he picked a status himself; otherwise it is derived from the sets. */
  statusManual?: boolean;
  exercises: WorkoutExercise[];
}

export interface WorkoutLogState {
  version: 1;
  sessions: WorkoutSession[];
}

export interface WorkoutTemplateExercise {
  name: string;
  muscle?: string;
  /** Equivalent movements offered in the manual "החלפת תרגיל" list. */
  alternatives?: string[];
  note?: string;
  sets: number;
  reps: number | "max";
  restSec: number;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  /** Weekly resistance-workout target from the plan. */
  weeklyTarget: number;
  exercises: WorkoutTemplateExercise[];
}

/** His plan, in his order. Append a further exercise here when the plan grows. */
export const DEFAULT_WORKOUT_TEMPLATE: WorkoutTemplate = {
  id: "full_body_uriel",
  name: "אימון גוף מלא",
  weeklyTarget: 3,
  exercises: [
    {
      name: "לחיצת חזה כנגד מוט בשכיבה",
      muscle: "חזה",
      alternatives: ["לחיצת חזה כנגד מוט בשכיבה", "לחיצת חזה כנגד משקולות בשכיבה"],
      sets: 3,
      reps: 10,
      restSec: 60,
    },
    {
      name: "משיכה כנגד פולי עליון באחיזה צרה",
      muscle: "רחב גבי",
      alternatives: [
        "משיכה כנגד פולי עליון באחיזה צרה",
        "משיכה כנגד פולי עליון באחיזה רחבה",
      ],
      sets: 3,
      reps: 8,
      restSec: 90,
    },
    {
      name: "סקוואט כנגד מוט",
      muscle: "רגליים",
      alternatives: ["סקוואט כנגד מוט", "סקוואט עם משקולות יד", "סקוואט במכונה (סמית׳)"],
      sets: 2,
      reps: 8,
      restSec: 90,
    },
    {
      name: "הרחקת כתפיים לצדדים כנגד משקולות יד",
      muscle: "כתף אמצעית",
      alternatives: [
        "הרחקת כתפיים לצדדים כנגד משקולות יד",
        "הרחקת כתפיים כנגד פולי תחתון",
      ],
      sets: 3,
      reps: 20,
      restSec: 50,
    },
    {
      name: "כפיפת מרפק עם מוט אולימפי",
      muscle: "יד קדמית",
      alternatives: ["כפיפת מרפק עם מוט אולימפי", "כפיפת מרפק עם משקולות יד"],
      sets: 3,
      reps: 12,
      restSec: 50,
    },
    {
      name: "פשיטת מרפק כנגד משקולת מאחורי הראש",
      muscle: "יד אחורית",
      alternatives: ["פשיטת מרפק כנגד משקולת מאחורי הראש", "פשיטת מרפק בפולי עליון"],
      sets: 3,
      reps: 12,
      restSec: 50,
    },
    {
      name: "כפיפות בטן על חצי כדור בוסו, או על כרית מתחת לגב (מוצג בסרטון)",
      muscle: "ישר בטני",
      alternatives: [
        "כפיפות בטן על חצי כדור בוסו, או על כרית מתחת לגב (מוצג בסרטון)",
        "כפיפות בטן על מזרן",
      ],
      sets: 3,
      reps: "max",
      restSec: 50,
    },
  ],
};
