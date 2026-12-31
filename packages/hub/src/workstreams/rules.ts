// What a workstream accepts, pure (A-21): whose words an entry holds (from the credential, never from the request), which
// workstream may hold another, when one may end, and how long and how many everything may be. Each refusal is an
// HttpError the routes pass on. Refusals name workstreams by id and never quote one: Lysica reads them through tools that
// count as acting only (supervisor-gate.ts).
import { ADDED_KINDS, EventSourceId, TODO_DOERS, WAIT_KINDS, type Actor, type TodoDoer, type WaitsFor, type Workstream, type WorkstreamSource } from '@fleet/protocol';
import { dayIn, isDay } from '../days.ts';
import { HttpError } from '../errors.ts';
import { textOf } from '../given.ts';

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

/** How a wait names the source of outside events it hears by (V-17). */
export const SOURCE = 'source:';
/** The source of outside events by which a workstream comes back (reminders/): what it brings is about the workstream itself, so none waits for it and none of it is written on one. */
export const COMES_BACK = 'workstream';

/** Refuses what is no `source:<id>`: a source of another form would match no event ever. Whether it is set up is the route's to say. */
function onOf(v: unknown): string {
  if (typeof v !== 'string' || !v.startsWith(SOURCE) || !EventSourceId.safeParse(v.slice(SOURCE.length)).success) throw new HttpError(400, `waits.on is ${SOURCE}<id>, a source of outside events by its id, such as ${SOURCE}webhook.ci`);
  return v;
}

export function waitsOf(v: unknown): WaitsFor {
  const w = (v ?? {}) as Record<string, unknown>;
  const kind = WAIT_KINDS.find((k) => k === w.kind);
  if (!kind) throw new HttpError(400, `waits is {kind, what}, and its kind is one of ${WAIT_KINDS.join(', ')}`);
  const what = textOf(w.what, 'waits.what', WORKSTREAM_LIMITS.waits);
  if (kind === 'date' && !isDay(what)) throw new HttpError(400, 'a date to wait for is a day, as YYYY-MM-DD');
  return { kind, what, ...(w.on !== undefined && w.on !== null ? { on: onOf(w.on) } : {}) };
}

/** Who does a to-do (A-13). */
export function doerOf(v: unknown): TodoDoer {
  const doer = TODO_DOERS.find((d) => d === v);
  if (!doer) throw new HttpError(400, `todo is one of ${TODO_DOERS.join(', ')}`);
  return doer;
}

/** The clock furthest behind, twelve hours behind UTC: a day that is over there is over wherever the owner is. */
const lastPlace = dayIn('Etc/GMT+12');

/**
 * Refuses a day that is over for a to-do: it is said on its day, once, and nothing would bring back one of the owner's whose
 * year was written wrong (reminders/rules.ts).
 */
export function checkDay(waits: WaitsFor, now: number): void {
  const today = lastPlace(now);
  if (waits.kind === 'date' && waits.what < today) throw new HttpError(400, `${waits.what} is over: it is ${today} or later where the owner is. Give the day again, with its year`);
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

/** The timeline's line for a changed domain. It names the one it was in, given as it was opened too, so it can be put back there. */
export const domainText = (was: string | undefined, now: string | undefined): string => `${now ? `Domain: ${now}` : 'No domain'} (before: ${was ?? 'none'})`;

/** The timeline's line for a changed plan, so the step it replaced is never lost. */
export function planText(w: Pick<Workstream, 'next' | 'waits'>): string {
  return `${w.next ? `Next: ${w.next.step}` : 'No next step'}${w.waits ? `; waits for ${w.waits.what}${w.waits.on ? ` (${w.waits.on})` : ''}` : ''}`;
}
