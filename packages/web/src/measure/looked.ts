// How long this page was looked at, and the measure in words. Pure: looking.ts feeds it the browser's signs, the view
// shows the words.
import type { MeasureInfo, MeasureWeek } from '../data/index.ts';

/** With no touch, key or pointer for this long, nobody is taken to be looking any more. */
export const IDLE_MS = 120_000;

/** A report to send: how long, and up to when that was. */
export interface Due { seconds: number; to: number }

/**
 * The stretch of looking not reported yet. It starts when the page comes into view or is used, and ends when the page is
 * hidden or IDLE_MS after the last sign of the owner. While it runs, a report the hub missed goes with the next one
 * (`sent` says the hub has it). Its last report, given by whatever ends it, is given once: the hub takes a report as the
 * time just before it, so repeated later, when only the answer to it was lost, it would count twice.
 */
export class Looked {
  private visible = false;
  private from: number | null = null;
  private sign = 0;

  show(now: number): Due | null { this.visible = true; return this.touch(now); }

  touch(now: number): Due | null {
    if (!this.visible) return null;
    const last = now - this.sign > IDLE_MS ? this.due(now) : null;
    // A start ahead of now is from before the clock was set back.
    if (this.from === null || this.from > now) this.from = now;
    this.sign = now;
    return last;
  }

  hide(now: number): Due | null {
    const last = this.due(now);
    this.visible = false;
    this.from = null;
    return last;
  }

  due(now: number): Due | null {
    if (this.from === null) return null;
    const { from } = this;
    const end = this.sign + IDLE_MS;
    if (now > end) this.from = null;
    const to = Math.min(now, end);
    return to > from ? { seconds: (to - from) / 1000, to } : null;
  }

  sent(to: number): void { if (this.from !== null && to > this.from) this.from = to; }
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
