// The week in words (H-12), pure.
import type { Measured } from '@fleet/protocol';

/** Whole minutes, and from ten hours on whole hours: «0m», «48m», «1h 12m», «12h». */
export function timeText(seconds: number): string {
  const m = Math.floor(seconds / 60), h = Math.floor(m / 60);
  return h === 0 ? `${m}m` : h < 10 ? `${h}h ${m % 60}m` : `${h}h`;
}

/** Its words on the line, `wide` only where there is room for them; `what`: said whole. */
export interface Figure { is: string; now: string; before: string; wide?: string; word?: string; what: string }
export const figures = ({ week, before }: Measured): Figure[] => [
  { is: 'looked', now: timeText(week.seconds), before: timeText(before.seconds), wide: 'looking at Fleet', what: 'looking at Fleet' },
  { is: 'asked', now: String(week.asked), before: String(before.asked), word: 'asked', what: 'asked of you' },
  { is: 'answered', now: String(week.answered), before: String(before.answered), word: 'answered', what: 'answered' },
  { is: 'acts', now: String(week.uncarded), before: String(before.uncarded), wide: 'commander acts,', word: 'no card', what: 'acts of your commander without a card: what may follow from a card you answered is left out, what you told it in words is not' },
];
