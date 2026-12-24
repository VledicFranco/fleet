// How a day of counts adds up (O-4), pure: a name counted twice is one row, a day holds only so many names, and which failures
// have now come so often in it that somebody should hear.
import { COUNTED_OTHER, CountedCall, CountedDay, CountedFailure, CountedTool } from '@fleet/protocol';

/** A day as it is kept. What another release adds to it, or to a row, is written back with it. */
export const Day = CountedDay.omit({ day: true })
  .extend({ calls: CountedCall.passthrough().array(), failures: CountedFailure.passthrough().array(), tools: CountedTool.passthrough().array() }).passthrough();
export type Day = Omit<CountedDay, 'day'>;
export const NOTHING: Day = { calls: [], failures: [], tools: [] };

/** The rows of one list in a day with a name of their own: a day stays small whatever comes. */
export const MOST_NAMES = 200;
/** So many failures of one sort in a day are told, once. A number, not a share: where little happens, one failure is a large share already. */
export const MANY = 10;

/** `rows` with `more` counted into the row of the same `names`; one more name than a day holds counts under `rest`. */
function into<T extends object>(rows: readonly T[], more: T, names: ReadonlyArray<keyof T>, rest: Partial<T>): T[] {
  const same = (a: T, b: T) => names.every((n) => a[n] === b[n]);
  const row = rows.length < MOST_NAMES || rows.some((r) => same(r, more)) ? more : { ...more, ...rest };
  if (!rows.some((r) => same(r, row))) return [...rows, row];
  const sum = (was: T) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? v + Number(was[k as keyof T] ?? 0) : v]));
  return rows.map((r) => (same(r, row) ? { ...r, ...sum(r) } : r));
}

/** `was` with all of `more` counted into it. A call past the most keeps its feature and its caller, so a feature's failures are always all there. */
export function plus(was: Day | null, more: Day): Day {
  const day = was ?? NOTHING;
  return {
    ...day,
    calls: more.calls.reduce((rows, c) => into(rows, c, ['feature', 'route', 'caller'], { route: COUNTED_OTHER }), day.calls),
    failures: more.failures.reduce((rows, f) => into(rows, f, ['kind'], { kind: COUNTED_OTHER }), day.failures),
    tools: more.tools.reduce((rows, t) => into(rows, t, ['tool'], { tool: COUNTED_OTHER }), day.tools),
  };
}

/** What failed, and how often: the calls of a feature, or the events of a kind. */
export type Often = { feature: string; times: number } | { failure: string; times: number };

/** By name. `other` is no kind of failure, but whatever was past the most. */
function failed(day: Day): Map<string, Often> {
  const all = new Map<string, Often>();
  for (const { feature, failed: n } of day.calls) if (n) all.set(`feature ${feature}`, { feature, times: (all.get(`feature ${feature}`)?.times ?? 0) + n });
  for (const { kind, times } of day.failures) if (kind !== COUNTED_OTHER) all.set(`failure ${kind}`, { failure: kind, times });
  return all;
}

/** What failed often in `now` and did not yet in `was`, the same day a moment before. A day's counts only grow, so each comes once. */
export function reached(was: Day | null, now: Day): Often[] {
  const before = failed(was ?? NOTHING);
  return [...failed(now)].filter(([name, { times }]) => times >= MANY && (before.get(name)?.times ?? 0) < MANY).map(([, often]) => often);
}

/** A day as it is answered: the row that counts most first, and of another release's what this one knows. */
export function shown(day: string, of: Day): CountedDay {
  const most = <T,>(rows: readonly T[], n: (r: T) => number) => [...rows].sort((a, b) => n(b) - n(a));
  return CountedDay.parse({ day, calls: most(of.calls, (c) => c.refused + c.failed), failures: most(of.failures, (f) => f.times), tools: most(of.tools, (t) => t.done + t.failed) });
}
