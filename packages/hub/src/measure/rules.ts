// What a week of the owner's is and what counts in it (H-12), pure: which week a day is in, how
// stretches of time add up when two pages were looked at together, and what of the supervisor's is an act.
import { LOOKED_PAGES, type FleetEvent, type Looked } from '@fleet/protocol';
import { addDays } from '../days.ts';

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

const PAGES: ReadonlySet<string> = new Set(LOOKED_PAGES);
/** What a report says, by page (one Fleet does not have is `other`, so a day's record has no more than these): overlaps merged first, so what is left to do grows with the time in it and not with how often it is said. Only what lies in `within`. */
export function merged(looked: readonly Looked[], within: Span): Map<string, Span[]> {
  const pages = new Map<string, Span[]>();
  for (const { page: said, from, to } of looked) {
    const page = PAGES.has(said) ? said : 'other';
    const span: Span = [Math.max(from, within[0]), Math.min(to, within[1])];
    if (span[0] >= span[1]) continue;
    const of = pages.get(page);
    if (of) of.push(span); else pages.set(page, [span]);
  }
  for (const [page, spans] of pages) pages.set(page, union(spans));
  return pages;
}

export const seconds = (spans: readonly Span[]): number => Math.round(union(spans).reduce((ms, [from, to]) => ms + to - from, 0) / 1000);

export function isZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}

/** The Monday of a day's week. */
export const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/**
 * What the hub audits of the supervisor that is no act: what asks the owner, what only reads, her own notes, a rule of theirs she takes back, and what is written
 * beside an act that has its own record (the gate's word, the secrets of a session she started). Anything else she is audited for
 * is one: a new act counts from its first day.
 */
const NO_ACT = /^audit\.(gate\.|card\.|suggest$|memory\.|idle\.|preference\.|workstream\.|lysica\.(look|ask)$|browser\.look$|rule\.take-back$|vault\.(read|grant)$|plugin\.read$)/;

/** Written down before they run (fleet/outcome.ts): the record says only that she tried. */
export const TOLD_AFTER: ReadonlySet<string> = new Set(['audit.answer', 'audit.keys', 'audit.interrupt', 'audit.handoff', 'audit.plugin.tool', 'audit.account.probe', 'audit.rule.act']);

/**
 * Whether this record is of something the supervisor did. One that failed was not done; an event she put on a card was asked.
 * Whether a card's answer can have led to it: answers.ts.
 */
export function isAct({ kind, actor, data }: Pick<FleetEvent, 'kind' | 'actor' | 'data'>): boolean {
  if (actor !== 'supervisor' || !kind.startsWith('audit.') || NO_ACT.test(kind)) return false;
  if ('failed' in data || 'refused' in data) return false;
  if (kind === 'audit.plugin.tool') return data.effect === 'write';
  return !(kind === 'audit.event.triage' && data.outcome === 'carded');
}
