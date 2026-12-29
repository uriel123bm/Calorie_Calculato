/**
 * BotRobotButton — the little robot in the goals card.
 *
 * It is the quiet entry point to the bot link: a small robot that drifts beside
 * the "יעדים" row and disappears once a chat channel is connected (App stops
 * passing onOpenBotLink then), so it never competes with the floating add-meal
 * button.
 *
 * Drawn as inline SVG rather than an icon font so it reads as a robot at phone
 * width: mint body, dark green outline and eyes, amber antenna.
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
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
        <line
          x1="16"
          y1="5.5"
          x2="16"
          y2="8.5"
          stroke="var(--bot-line)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="16" cy="4" r="2.2" fill="var(--bot-antenna)" />
        <rect x="2.5" y="15" width="2.6" height="6" rx="1.3" fill="var(--bot-line)" opacity="0.55" />
        <rect x="26.9" y="15" width="2.6" height="6" rx="1.3" fill="var(--bot-line)" opacity="0.55" />
        <rect
          x="6"
          y="8.5"
          width="20"
          height="17"
          rx="6"
          fill="var(--bot-body)"
          stroke="var(--bot-line)"
          strokeWidth="2"
        />
        <circle cx="12.4" cy="16" r="2.2" fill="var(--bot-line)" />
        <circle cx="19.6" cy="16" r="2.2" fill="var(--bot-line)" />
        <rect x="12.4" y="21" width="7.2" height="1.9" rx="0.95" fill="var(--bot-line)" opacity="0.75" />
      </svg>
    </button>
  );
}
