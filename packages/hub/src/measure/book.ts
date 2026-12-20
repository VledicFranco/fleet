// The weeks of the measure, on the hub's file (`db.state`, ADR-016): per week, the time the owner looked at Fleet's pages,
// the cards asked and the acts done without asking. Counts only: no page, no visit, no word of what was asked. Nothing is
// cached and every change is one step on the file, so during a release the two hubs that share it add to the same numbers.
import { addLooked, dayOf, weekOf, type Span } from '../rules/index.ts';
import type { Db, FeatureState } from '../store/index.ts';

/** One week as kept. `since` is the day counting began in it: its Monday, unless Fleet started counting later. */
export interface Week { since: string; lookedMs: number; cards: number; acts: number }

/** A year and this week. */
export const WEEKS_KEPT = 53;

const count = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error('not a count');
  return v;
};
const parseWeek = (v: unknown): Week => {
  const w = v as Record<string, unknown>;
  if (typeof w.since !== 'string') throw new Error('no since');
  // What a newer release added to the week stays in it.
  return { ...w, since: w.since, lookedMs: count(w.lookedMs), cards: count(w.cards), acts: count(w.acts) };
};
const parseSpans = (v: unknown): Span[] => {
  if (!Array.isArray(v)) throw new Error('not a list of stretches');
  return v.map((s: unknown) => { if (!Array.isArray(s)) throw new Error('not a stretch'); return [count(s[0]), count(s[1])]; });
};
const empty = (now: number): Week => ({ since: dayOf(now), lookedMs: 0, cards: 0, acts: 0 });

export class MeasureBook {
  private readonly kept: FeatureState<Week>;
  /** The stretches of the last two minutes already counted as looked at (one list, replaced each time). */
  private readonly clock: FeatureState<Span[]>;

  constructor(db: Db) {
    this.kept = db.state('measure.weeks', parseWeek);
    this.clock = db.state('measure.looked', parseSpans);
  }

  /** This week's row, made when there is none: from here on an empty count is a true zero, not a week without data. */
  open(now = Date.now()): void {
    const key = weekOf(now);
    if (this.kept.get(key) || !this.kept.update(key, (w) => w ?? empty(now))) return;
    for (const old of [...this.kept.all().keys()].sort().slice(0, -WEEKS_KEPT)) this.kept.delete(old);
  }

  add(what: 'lookedMs' | 'cards' | 'acts', n: number, now = Date.now()): void {
    this.open(now);
    this.kept.update(weekOf(now), (kept) => { const w = kept ?? empty(now); return { ...w, [what]: w[what] + n }; });
  }

  /** A page was looked at for the last `ms`: adds what no other page reported already. */
  looked(ms: number, now = Date.now()): void {
    let fresh = 0;
    this.clock.update('spans', (counted) => { const r = addLooked(ms, now, counted ?? []); fresh = r.fresh; return r.counted; });
    if (fresh > 0) this.add('lookedMs', fresh, now);
  }

  /** Every week kept, the newest first. A week missing here has no data: Fleet did not count in it. */
  weeks(): Array<Week & { week: string }> {
    return [...this.kept.all()].map(([week, w]) => ({ week, ...w })).sort((a, b) => b.week.localeCompare(a.week));
  }
}
