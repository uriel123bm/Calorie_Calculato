/**
 * Ready-made coach messages.
 *
 * These used to be push-only presets in a modal; now they fill the chat
 * composer, so the trainee gets them in the app even with notifications off.
 */
export interface ChatPreset {
  icon: string;
  label: string;
  text: string;
}

export const COACH_CHAT_PRESETS: ChatPreset[] = [
  { icon: "fitness_center", label: "אימון", text: "הגיע הזמן לאימון! צא/י לאימון היום 💪" },
  { icon: "directions_walk", label: "צעדים", text: "עוד כמה צעדים ותשלים/י את יעד הצעדים היומי — אל תוותר/י!" },
  { icon: "restaurant", label: "דיווח תזונה", text: "אל תשכח/י לדווח על מה שאכלת היום — מעקב מדויק = תוצאות טובות יותר" },
  { icon: "monitor_weight", label: "שקילה", text: "הגיע הזמן לעלות על המאזניים ולרשום את המשקל שלך להיום" },
  { icon: "local_drink", label: "מים", text: "שתה/י מים! יעד המים היומי שלך מחכה להשלמה 💧" },
  { icon: "emoji_events", label: "עידוד", text: "כל הכבוד! אתה/את עושה עבודה נהדרת — המשיכו כך! 🏆" },
];
