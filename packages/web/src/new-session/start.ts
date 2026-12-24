// What becomes of a start that did not end well. The page gives each start an id of its own, which its computer keeps with the
// session: by that alone a session is known as the one that was asked for, whatever the line did and whenever it appears.
// The words of one whose form was left wait here, in this browser, for the next form that opens empty: in one that is being
// written in they would be another session's too.
import type { SessionInfo } from '@fleet/protocol';
import { draftOf, newMark, post, unanswered, wsManager } from '../data/index.ts';

/** How long a form waits for its session once the request failed without an answer: a phone has its hub again in less, most times. A page that was loaded again is gone by then: it brings nothing back as unsent. */
const LOOK_MS = 10_000;

/** Nobody said what became of a start: its session, should there be one, has this id. */
export class NoAnswer extends Error {
  readonly id: string;
  constructor(id: string) { super('no answer'); this.id = id; }
}

/** The session of the start with this id, once it is on the page's map. */
export const begun = (id: string | undefined): SessionInfo | undefined => (id ? wsManager.getState().sessions.find((s) => s.spawnId === id) : undefined);

/**
 * Starts a session, at most one however often the browser sends the request (the hub knows it by its id): the one in the hub's
 * answer, or the one with that id once the page hears of it, whichever is first. `waits` is called when the request failed without
 * an answer. Throws the hub's refusal, or `NoAnswer` when nothing came of it in LOOK_MS more; should its session appear after that,
 * as long as this page lives, its words are no longer kept, for it has them, and `late` is called.
 *
 * What the page cannot know: a start that never reached the hub, and one that was refused with the answer lost, look the same as
 * one that is still to begin. It says then that nobody answered, never that it started or did not.
 */
export async function started(body: Record<string, unknown>, waits: () => void, late: (s: SessionInfo) => void): Promise<SessionInfo> {
  const id = newMark();
  let off = (): void => undefined;
  const appears = new Promise<SessionInfo>((is) => {
    off = wsManager.subscribe(() => { const s = begun(id); if (s) { off(); is(s); } });
  });
  const answer = post<SessionInfo>('/api/sessions', { ...body, spawnId: id }).catch(async (e: unknown) => {
    if (!unanswered(e)) { off(); throw e; }
    waits();
    await new Promise((r) => { setTimeout(r, LOOK_MS); });
    throw new NoAnswer(id);
  });
  try { return await Promise.race([appears, answer]); } catch (e) {
    if (e instanceof NoAnswer) void appears.then((s) => { drop(); late(s); });
    throw e;
  }
}

/** Where a start was for: the computer and the folder there. */
export interface Place { nodeId: string; cwd: string }
/** A start that nobody answered: the words that went with it, its name, its id and where it was for (an earlier page did not keep that). */
export interface Doubt { words: string; name: string; id: string; at?: Place }
/** Words of New session, as the owner has them now, and the starts they went with that nobody answered, newest last. One that is refused did nothing: what is not known of those before it stays so. */
export interface Unsent { words: string; doubts: Doubt[] }
const has = (x: unknown, ...texts: string[]): boolean => typeof x === 'object' && x !== null && texts.every((k) => typeof (x as Record<string, unknown>)[k] === 'string');
const isDoubt = (x: unknown): x is Doubt => has(x, 'words', 'name', 'id') && ((x as Doubt).at === undefined || has((x as Doubt).at, 'nodeId', 'cwd'));
const isUnsent = (x: unknown): x is Unsent => has(x, 'words') && Array.isArray((x as Unsent).doubts) && (x as Unsent).doubts.every(isDoubt);
/** The list of these that this browser has. Another version of the page may have kept another shape: what this one does not know, or no list at all, is nothing kept. */
const read = <T>(raw: string, is: (x: unknown) => x is T): T[] => { try { return (JSON.parse(raw) as unknown[]).filter(is); } catch { return []; } };
/** The boxes of New session: its first prompt, and the doubts over it. */
export const WORDS = 'new-session', LOST = 'new-session.lost';
const waiting = draftOf('new-session.unsent');
const all = (): Unsent[] => read(waiting.get(), isUnsent);
const keep = (these: Unsent[]): void => waiting.set(these.length ? JSON.stringify(these) : '');
const box = (): Unsent => ({ words: draftOf(WORDS).get(), doubts: read(draftOf(LOST).get(), isDoubt) });
/**
 * Whether the map, which draws no ended session, has one of the newest one's name that does another job, as its id says; one
 * without an id says nothing. An earlier press with the same words asked for the same job.
 */
export function another(these: Doubt[]): boolean {
  const last = these.at(-1), same = these.filter((d) => d.words === last?.words).map((d) => d.id);
  return wsManager.getState().sessions.some((s) => s.state !== 'exited' && s.name === last?.name && s.spawnId !== undefined && !same.includes(s.spawnId));
}

export function putInBox({ words, doubts }: Unsent): void {
  draftOf(WORDS).set(words);
  draftOf(LOST).set(doubts.length ? JSON.stringify(doubts) : '');
}

/** What the box holds. It is still about a start while half of the words that went (as spaces divide them) are in it, for the owner may have mended them; once that one's session is there, all of them. */
export function inBox(): Unsent {
  const { words, doubts } = box(), here = new Set(words.split(/\s+/));
  return { words, doubts: doubts.filter((d) => {
    const went = d.words.split(/\s+/);
    return begun(d.id) ? words === d.words : went.filter((w) => here.has(w)).length * 2 >= went.length;
  }) };
}

/** The start whose session is there by now, with these very words. */
export const taken = ({ words, doubts }: Unsent): Doubt | undefined => doubts.find((d) => d.words === words && begun(d.id));
/** What is still to be sent: nothing of words that a session has by now, only what the owner made of them since. */
const left = (u: Unsent): Unsent => (taken(u) ? { words: '', doubts: [] } : { ...u, doubts: u.doubts.filter((d) => !begun(d.id)) });

/** For the next form that opens empty. False when nothing of it is still to be sent. */
export function keepUnsent(u: Unsent): boolean {
  const still = left(u);
  if (still.words) keep([...all(), still]);
  return still.words !== '';
}

function drop(): void {
  keep(all().map(left).filter((u) => u.words));
  putInBox(left(box()));
}

/** For a form that opens: with no words in it, it does so with those that were kept last. Tells where the last start was for that they went with and nobody answered. */
export function opens(): Place | undefined {
  drop();
  const kept = all(), next = box().words ? undefined : kept.pop();
  if (next) {
    putInBox(next);
    keep(kept);
  }
  return inBox().doubts.at(-1)?.at;
}
