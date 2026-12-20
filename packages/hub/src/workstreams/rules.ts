// What a workstream accepts, pure (A-21): whose words an entry holds (from the credential, never from the request), which
// workstream may hold another, when one may end, and how long and how many everything may be. Each refusal is an
// HttpError the routes pass on. Refusals name workstreams by id and never quote one: Lysica reads them through tools that
// count as acting only (supervisor-gate.ts).
import { redact, visible } from '@fleet/memory';
import { ADDED_KINDS, WAIT_KINDS, type Actor, type WaitsFor, type Workstream, type WorkstreamSource } from '@fleet/protocol';
import { HttpError } from '../errors.ts';

export const WORKSTREAM_LIMITS = {
  objective: 300,
  done: 300,
  domain: 40,
  next: 300,
  waits: 200,
  entry: 1000,
  lesson: 1000,
  /** A lesson is a sentence: «done» or «nothing new» teaches nobody. */
  lessonWords: 4,
  /** Open at once, opened in a day (closed since or not), and entries in one timeline: a writer that runs away stops at a bound. */
  open: 100,
  perDay: 60,
  entries: 1000,
  list: { default: 50, max: 200 },
  timeline: { default: 50, max: 1000 },
} as const;

/** Whose words these are, from who is calling. */
export const sourceOf = (actor: Actor): WorkstreamSource => (actor === 'human' ? 'owner' : actor === 'supervisor' ? 'lysica' : 'fleet');

/**
 * A required text within its length, without the characters that print as nothing (one inside a secret would hide it); a
 * secret belongs in the vault. Both as for memory's facts.
 */
export function textOf(v: unknown, name: string, max: number): string {
  const t = typeof v === 'string' ? visible(v).trim() : '';
  if (!t) throw new HttpError(400, `${name} is required`);
  if (t.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  if (redact(t).redacted) throw new HttpError(400, `${name} looks like it holds a password or a token: that goes in the vault`);
  return t;
}

/**
 * Refuses the `outside` mark on the record itself: every list returns the record, so it holds nobody else's words, and a
 * mark it cannot keep is never dropped in silence.
 */
export function ownWords(outside: unknown): void {
  if (outside !== undefined && outside !== null && outside !== false) throw new HttpError(400, 'somebody else\'s words are kept only in an entry, with outside: true. Say it here in your own words');
}

export function kindOf(v: unknown): (typeof ADDED_KINDS)[number] {
  const kind = ADDED_KINDS.find((k) => k === v);
  if (!kind) throw new HttpError(400, `kind is one of ${ADDED_KINDS.join(', ')}`);
  return kind;
}

export function waitsOf(v: unknown): WaitsFor {
  const w = (v ?? {}) as Record<string, unknown>;
  const kind = WAIT_KINDS.find((k) => k === w.kind);
  if (!kind) throw new HttpError(400, `waits is {kind, what}, and its kind is one of ${WAIT_KINDS.join(', ')}`);
  const what = textOf(w.what, 'waits.what', WORKSTREAM_LIMITS.waits);
  if (kind === 'date' && !isDay(what)) throw new HttpError(400, 'a date to wait for is a day, as YYYY-MM-DD');
  return { kind, what };
}

/** A day that exists (2027-02-30 does not). */
function isDay(s: string): boolean {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}

export function lessonOf(v: unknown): string {
  const lesson = textOf(v, 'lesson', WORKSTREAM_LIMITS.lesson);
  if (lesson.split(/\s+/).length < WORKSTREAM_LIMITS.lessonWords) throw new HttpError(400, 'say what was learned, in a sentence or more');
  return lesson;
}

/** Refuses a parent that is not there, has ended, or is `id` itself or somewhere under it. `id` is null for a new one. */
export function checkParent(all: ReadonlyMap<number, Workstream>, id: number | null, parent: number): void {
  const p = all.get(parent);
  if (!p) throw new HttpError(404, `there is no workstream ${parent}`);
  if (p.closed) throw new HttpError(409, `workstream ${parent} is closed`);
  const seen = new Set<number>();
  for (let up: Workstream | undefined = p; up; up = up.parent === undefined ? undefined : all.get(up.parent)) {
    if (up.id === id || seen.has(up.id)) throw new HttpError(409, `workstream ${parent} cannot hold it: that would be a loop`);
    seen.add(up.id);
  }
}

/** Refuses to end a workstream while others under it are open, and names them. */
export function checkClose(all: ReadonlyMap<number, Workstream>, id: number): void {
  const open = [...all.values()].filter((w) => w.parent === id && !w.closed).map((w) => w.id).sort((a, b) => a - b);
  if (open.length) throw new HttpError(409, `workstream ${id} still has open ones under it: ${open.join(', ')}. Close them first, or move them`);
}

/** The timeline's line for a changed plan, so the step it replaced is never lost. */
export function planText(w: Pick<Workstream, 'next' | 'waits'>): string {
  return `${w.next ? `Next: ${w.next.step}` : 'No next step'}${w.waits ? `; waits for ${w.waits.what}` : ''}`;
}
