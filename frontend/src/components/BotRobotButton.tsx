/**
 * BotRobotButton — the little robot in the goals card.
 *
 * It is the quiet entry point to the bot link: it bobs in the empty corner of
 * the card and disappears once a chat channel is connected (App stops passing
 * onOpenBotLink then), so it never competes with the floating add-meal button.
 */
interface Props {
  onClick: () => void;
}

export function BotRobotButton({ onClick }: Props) {
  return (
    <button
      type="button"
      className="home-bot-robot"
      onClick={onClick}
      aria-label="חיבור לבוט"
      title="חבר את הבוט"
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        smart_toy
      </span>
    </button>
  );
}
