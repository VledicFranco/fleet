// What the measure counts (docs/spec.md «The measure», roadmap B-3), as pure functions: which week a moment is in, how
// much of a page's report is new time, which recorded event is an act done without asking the owner, and when a session
// asks the owner something. What a card is here follows what the page draws as one (web: kit/attention.ts): change both.
import type { FleetEvent, SessionInfo } from '@fleet/protocol';

/** The longest stretch one report may add: a hub away for longer than this loses the rest. */
export const MAX_REPORT_MS = 120_000;

const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The calendar day of a moment, in the hub's own time zone (its process's: `TZ` sets it). */
export const dayOf = (now: number): string => day(new Date(now));

/** The week of a moment, named by its Monday, in the hub's own time zone. */
export function weekOf(now: number): string {
  const d = new Date(now);
  return day(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
}

/** A stretch of time already counted, from and to. */
export type Span = [number, number];
/** Stretches this close are one: what lies between two reports of a page is the network's delay, not the owner leaving. */
const JOIN_MS = 1000;

/**
 * Adds the stretch of `ms` that ends now to what was counted, and says how much of it is new: two tabs, or a phone and a
 * computer, looked at together count once. Only what a later report can still reach is kept; a stretch that ends after now
 * is from before the clock was set back, and is dropped.
 */
export function addLooked(ms: number, now: number, counted: Span[]): { fresh: number; counted: Span[] } {
  const reach = counted.filter(([, to]) => to <= now && to >= now - MAX_REPORT_MS);
  const long = (spans: Span[]) => spans.reduce((sum, [from, to]) => sum + to - from, 0);
  const all: Span[] = [];
  for (const [from, to] of [...reach, [now - Math.min(ms, MAX_REPORT_MS), now] as Span].sort((a, b) => a[0] - b[0])) {
    const last = all.at(-1);
    if (last && from - last[1] <= JOIN_MS) last[1] = Math.max(last[1], to);
    else all.push([from, to]);
  }
  return { fresh: long(all) - long(reach), counted: all };
}

/** What Lysica does that the owner would otherwise have done, or been asked for, themself: recorded once it happened. */
const HER_ACTS = new Set(['audit.spawn', 'audit.prompt', 'audit.task', 'audit.task.cancel', 'audit.release']);
/** The same, but recorded before the computer is asked: these count when it did them (`acted` in api/common.ts). */
export const HER_REQUESTS = ['kill', 'answer', 'interrupt', 'handoff'] as const;
/** What the hub does in the owner's place: moves a session off an account that ran out, lets Lysica into her folder. */
const FLEETS_ACTS = new Set(['rotation.complete', 'audit.lysica.trust']);

/**
 * An act done without asking. Not counted: what the owner did or accepted, what only reads (secrets, pictures, the web,
 * usage), her memory, pictures and suggestions, single keystrokes, the hub keeping her awake, and an act that did not
 * happen (a release refused, a prompt Claude did not take). HER_REQUESTS are counted apart, by their outcome.
 */
export function unaskedAct(e: Pick<FleetEvent, 'kind' | 'actor' | 'data'>): boolean {
  if (e.actor === 'supervisor') return HER_ACTS.has(e.kind) && e.data.accepted !== false && e.data.refused === undefined;
  return e.actor === 'system' && FLEETS_ACTS.has(e.kind);
}

/** What a session asks the owner now, one question at a time; null when nothing. */
export function sessionAsk(s: SessionInfo): 'permission' | 'limited' | 'trust' | 'gate' | null {
  if (s.role !== 'worker' && s.role !== 'supervisor') return null;
  if (s.state === 'awaiting-permission') return 'permission';
  if (s.state === 'limited') return 'limited';
  if (s.state === 'gate') return s.gate === 'trust' ? 'trust' : 'gate';
  return null;
}

/**
 * Whether terminal input answers a question on the screen: a choice's number, Enter, Esc, Shift+Tab or Ctrl+C, after
 * any arrows. Moving the highlight alone does not, nor does what a terminal sends by itself (that it has the focus, which terminal it is).
 */
export const answersByKey = (data: string): boolean => /^(?:\d|\r|\x03|\x1b(?:\[Z)?)+$/.test(data.replace(/\x1b\[[A-D]/g, ''));

/**
 * Whether an answer may settle the permissions queued behind its question too: «yes, and don't ask again», or Esc and
 * Ctrl+C, which stop the turn. One still asked after it is shown again, and begins then.
 */
export const mayEndQueue = (data: string): boolean => ['2', '\x1b', '\x03'].includes(data);

/** The question each of the owner's recorded answers answers. */
export const ANSWERED: Record<string, string> = { 'audit.answer': 'permission', 'audit.trust': 'trust', 'audit.handoff': 'limited' };
