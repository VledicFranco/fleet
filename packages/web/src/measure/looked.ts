// How long this page was looked at, and the measure in words. Pure: looking.ts feeds it the browser's signs, the view
// shows the words.
import type { MeasureInfo, MeasureWeek } from '../data/index.ts';

/** With no touch, key or pointer for this long, nobody is taken to be looking any more. */
export const IDLE_MS = 120_000;

/**
 * The time of looking not reported yet. A stretch starts when the page comes into view or is used, and ends when the page
 * is hidden or IDLE_MS after the last sign of the owner. `due` says how much there is; `sent` drops it once the hub has
 * it, so a report the hub missed goes with the next one.
 */
export class Looked {
  private visible = false;
  private from: number | null = null;
  private sign = 0;
  /** All the stretches that ended, and how much of all the looking the hub has. */
  private ended = 0;
  private reported = 0;

  show(now: number): void { this.visible = true; this.touch(now); }

  touch(now: number): void {
    if (!this.visible) return;
    if (this.from !== null && now - this.sign > IDLE_MS) this.end(now);
    this.from ??= now;
    this.sign = now;
  }

  hide(now: number): void { this.visible = false; this.end(now); }

  due(now: number): { seconds: number; upTo: number } | null {
    const upTo = this.ended + this.running(now);
    return upTo > this.reported ? { seconds: (upTo - this.reported) / 1000, upTo } : null;
  }

  sent(upTo: number): void { this.reported = Math.max(this.reported, upTo); }

  private running(now: number): number { return this.from === null ? 0 : Math.max(0, Math.min(now, this.sign + IDLE_MS) - this.from); }

  private end(now: number): void { this.ended += this.running(now); this.from = null; }
}

export function lookedText(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (seconds > 0 && m === 0) return 'under 1 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const dateOf = (day: string): Date => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
const keyOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayText = (day: string): string => dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export interface WeekRow { week: string; data: MeasureWeek | null }

/** The last `n` weeks, this one first, back to the first one counted (two at least): a week the hub has nothing for is null, never a zero. */
export function lastWeeks(m: MeasureInfo, n: number): WeekRow[] {
  const byWeek = new Map(m.weeks.map((w) => [w.week, w]));
  const first = m.weeks.reduce((a, w) => (w.week < a ? w.week : a), m.thisWeek);
  const out: WeekRow[] = [];
  const d = dateOf(m.thisWeek);
  for (let i = 0; i < n; i++) {
    const week = keyOf(d);
    if (i > 1 && week < first) break;
    out.push({ week, data: byWeek.get(week) ?? null });
    d.setDate(d.getDate() - 7);
  }
  return out;
}
