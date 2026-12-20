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

/**
 * How much of a stretch of `ms` that ends now is time nobody counted yet, when everything up to `until` was counted: two
 * tabs, or a phone and a computer, looked at together count once. An `until` ahead of now is a clock that was set back.
 */
export function newTime(ms: number, now: number, until: number | null): number {
  const from = now - Math.min(ms, MAX_REPORT_MS);
  return now - (until === null || until > now ? from : Math.max(from, until));
}

/** What Lysica does that the owner would otherwise have done, or been asked for, themself. */
const HER_ACTS = new Set(['audit.spawn', 'audit.kill', 'audit.prompt', 'audit.answer', 'audit.interrupt', 'audit.handoff', 'audit.task', 'audit.task.cancel', 'audit.release']);
/** What the hub does in the owner's place: moves a session off an account that ran out, lets Lysica into her folder. */
const FLEETS_ACTS = new Set(['rotation.complete', 'audit.lysica.trust']);

/**
 * An act done without asking. Not counted: what the owner did or accepted, what only reads (secrets, pictures, the web,
 * usage), her memory, pictures and suggestions, single keystrokes, the hub keeping her awake, and an act that did not
 * happen (a release refused, a prompt Claude did not take).
 */
export function unaskedAct(e: Pick<FleetEvent, 'kind' | 'actor' | 'data'>): boolean {
  if (e.actor === 'supervisor') return HER_ACTS.has(e.kind) && e.data.accepted !== false && e.data.refused === undefined;
  return e.actor === 'system' && FLEETS_ACTS.has(e.kind);
}

/** What a session asks the owner now, in words that stay the same while it is the same question; null when nothing. */
export function sessionAsk(s: SessionInfo): { kind: 'permission' | 'limited' | 'trust' | 'gate'; about: string } | null {
  if (s.role !== 'worker' && s.role !== 'supervisor') return null;
  if (s.state === 'awaiting-permission') return { kind: 'permission', about: s.pendingPermission ? `${s.pendingPermission.tool} ${s.pendingPermission.summary}` : '' };
  if (s.state === 'limited') return { kind: 'limited', about: s.limitHit?.at ?? '' };
  if (s.state === 'gate') return { kind: s.gate === 'trust' ? 'trust' : 'gate', about: '' };
  return null;
}

/** The question each of the owner's recorded answers answers. */
export const ANSWERED: Record<string, string> = { 'audit.answer': 'permission', 'audit.trust': 'trust', 'audit.handoff': 'limited' };
