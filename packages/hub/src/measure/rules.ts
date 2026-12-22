// What a week of the owner's is and what counts in it (H-12), pure: which day and week a moment is in where they are, how
// stretches of time add up when two pages were looked at together, and which acts of the supervisor's were done without asking.
import type { FleetEvent } from '@fleet/protocol';

/** From when to when, in ms since 1970. */
export type Span = [from: number, to: number];

/** Every zone is a whole number of these from UTC, so a stretch cut at them lies in one day of any. */
const QUARTER_MS = 900_000;
export function quarters([from, to]: Span): Span[] {
  const out: Span[] = [];
  for (let at = from; at < to;) {
    const end = Math.min(to, (Math.floor(at / QUARTER_MS) + 1) * QUARTER_MS);
    out.push([at, end]);
    at = end;
  }
  return out;
}

/** The same time with no moment in it twice, in order. */
export function union(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to); else out.push([from, to]);
  }
  return out;
}

export const seconds = (spans: readonly Span[]): number => Math.round(union(spans).reduce((ms, [from, to]) => ms + to - from, 0) / 1000);

export function isZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}

/** The day a moment is in there, `2026-12-22`. */
export function dayIn(zone: string): (at: number) => string {
  const format = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (at) => {
    const of = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
    return `${of.year}-${of.month}-${of.day}`;
  };
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday of a day's week. */
export const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/**
 * What the hub audits of the supervisor that is no act done without the owner: what asks them, what only reads, her own notes,
 * and the gate's record beside an act that has its own. Anything else she is audited for is one: a new act counts from its first day.
 */
const NO_ACT = /^audit\.(gate\.|card\.|suggest$|memory\.|workstream\.|lysica\.(look|ask)$|vault\.read$|plugin\.read$)/;

/** Whether this is something the supervisor did, and asked nobody. One that failed was not done; an event she put on a card was asked. */
export function doneAlone({ kind, actor, data }: Pick<FleetEvent, 'kind' | 'actor' | 'data'>): boolean {
  if (actor !== 'supervisor' || !kind.startsWith('audit.') || NO_ACT.test(kind)) return false;
  if ('failed' in data || 'refused' in data) return false;
  if (kind === 'audit.plugin.tool') return data.effect === 'write';
  return !(kind === 'audit.event.triage' && data.outcome === 'carded');
}
