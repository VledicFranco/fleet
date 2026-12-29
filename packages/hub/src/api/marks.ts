// The owner's messages, each with a mark of its own (POST /api/sessions/:id/prompt, `mark`): sent again, as their page does until it has an
// answer, they are not typed again. What became of one is written down with its mark, in the file two hubs of a release share (ADR-006,
// ADR-016), and never its words. Where this hub does not know, for the one before it died, or the line to the computer broke, the computer
// does: the mark went there with the words (node session/marks.ts). A node of an older release knows no marks: a message goes there once,
// and what no answer of its tells of, nobody can. Refused, it was not typed; `unknown`, nobody can tell. An answer that stands has the mark.
// Sent again it is still as old as it is: a Stop, or keys typed into its session's terminal since, came after it, and refuse it. This hub may
// have lost its record of one (a backup restored over it): what it refuses itself it says only once the computer never had it, or cannot say.
import { MARK_KEPT_MS, MARK_LATE_MS, MessageMark, type Actor, type RpcResults, type SessionInfo } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { keptMessages, type Hub, type KeptMessage as Kept } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import { refs } from './common.ts';
import { firstOf, hashOf } from './once.ts';
import { orOldNode } from './pictures.ts';
import type { Ctx } from './router.ts';

/** What a prompt's sender is told, with its status. */
export interface Told { status: number; body: object }
type Answer = RpcResults['session.submit'];
/** `age`: how long ago it was first sent (ms), as its page says. From MARK_LATE_MS on it is only asked what became of it: one that never arrived does not go in from then on. */
export interface Message { session: string; text: string; /** Those that go with it, by their ids (ADR-044). */ pictures?: string[]; age: number }
/** As this hub is about it: when it was first sent, by its own clock. */
interface Mine extends Pick<Message, 'session' | 'text' | 'pictures'> { sentAt: number; late: boolean }
/** Judges and records a message as any prompt of the owner's, and hands it over by `type`. */
export type Send = (type: (s: SessionInfo) => Promise<Answer>) => Promise<Told>;

/** Longer than a hub waits for a computer: until then the one that gave it to a node without marks may still hear what became of it. */
const HEARD_MS = 35_000;
/** For this long after it started a computer may still be on its way back to it: it dials again every 10 s at the least (node link/hub-link.ts). */
const REDIAL_MS = 20_000;
/** How long a computer has for one with pictures: its turn, reading them, and its words (node session/typing.ts). */
const PICTURED_MS = 50_000;
const NOBODY_KNOWS = new HttpError(409, 'nobody can tell whether it arrived: look at the session before you send it again');
const UNKNOWN: Told = { status: 409, body: { error: NOBODY_KNOWS.message, unknown: true } };
const NEVER: Told = { status: 409, body: { error: 'It never arrived, and that is too long ago to send it now by itself' } };
const notYet = () => new HttpError(504, 'what became of it is not known yet: its computer does not answer');
const REDIALS = new HttpError(504, 'not sent yet: Fleet has just started, and its computer is not back');
const STOPPED = 'A Stop came after this was sent, so nothing was typed: send it again if you still want it';
const KEYS_SINCE = 'Keys came into its terminal after this was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared';
const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const since = (at: number): number => Math.max(0, Date.now() - at);

/** What the audit log has in the place of words that Fleet writes nowhere (P-3): what is sent to a login is its code, and what is sent at a setup screen may be one, pasted there as the page says. Null: the words. */
export const inPlaceOfWords = (s: SessionInfo): Record<string, unknown> | null =>
  (s.role === 'login' ? { login: true } : s.state === 'gate' ? { gate: s.gate ?? 'gate', reason: 'at a setup screen: its words are not kept' } : s.gate === 'login' ? { login: true } : null);

/**
 * Hands a prompt over by `type`, and writes down what came of it. Refused with nothing typed, its computer's word or the hub's, maybe after a wait
 * for its turn (node session/note.ts), it is written down too, for the page that sent it may be gone by then, with how long its sender waited for
 * that (`since`: when it was sent): the events then say how often a message of the owner's had to be sent again, and what that cost. The answer names
 * that record (`refusedEvent`): the page that sent it says it in its toast, and so leaves that one out of her thread. Throws when nobody knows.
 */
export async function recorded(hub: Hub, by: Actor, s: SessionInfo, p: { text: string; hides: Record<string, unknown> | null; since: number }, type: () => Promise<Answer>): Promise<Told> {
  const data = (r: object) => (p.hides?.login ? p.hides : { ...(p.hides ?? { text: p.text.slice(0, 2000) }), ...r });
  try {
    const r = await type();
    hub.audit(by, 'prompt', refs(s), data(r));
    return { status: 200, body: r };
  } catch (e) {
    if (!(e instanceof HttpError && e.unsent)) throw e;
    const record = hub.audit(by, 'prompt', refs(s), { ...data({}), refused: e.message, waitedMs: Date.now() - p.since });
    return { status: e.status, body: { error: e.message, refusedEvent: record.id } };
  }
}

/** A node's word on a message with a mark, as an answer of session.submit, or thrown. */
function answered(r: NonNullable<RpcResults['session.marked']>): Answer {
  if ('refused' in r) throw nodeError(r.refused);
  if ('unknown' in r) throw NOBODY_KNOWS;
  return r;
}
const olderNode = (e: unknown): boolean => /^unknown method session\.marked\b/.test(said(e));

export class Marks {
  /** Those this hub is about. */
  private readonly flying = new Map<string, Promise<Told>>();

  constructor(private readonly hub: Hub, private readonly hubStartedAt = Date.now()) {}

  private get kept(): FeatureState<Kept> { return keptMessages(this.hub); }

  /**
   * Sends it with `send` the first time its mark comes; any other time it is told what became of it then. Throws while that is not known: to be sent again.
   * Among what fails (O-4) it counts once, as what became of it is known, and until then as nothing: only a bug of the hub's counts each time.
   */
  async once(given: unknown, { session, text, pictures, age }: Message, send: Send, countOnce: Ctx['countOnce']): Promise<Told> {
    const { data: mark } = MessageMark.safeParse(given);
    if (mark === undefined) throw new HttpError(400, 'mark is a text of 1 to 64 characters');
    const s = this.hub.sessions.get(session), hides = s && inPlaceOfWords(s), words = hashOf(pictures ? JSON.stringify([text, ...pictures]) : text);
    const mine: Kept = { session, at: Date.now(), ...(hides ? { hides } : { words }), ...(age >= MARK_LATE_MS ? { became: this.marked(mark, NEVER) } : {}) };
    let first: Kept;
    try { first = firstOf(this.kept, mark, mine, MARK_KEPT_MS); } catch (e) { throw new HttpError(507, `not sent: Fleet could not write down that it was going to (${said(e)})`); }
    if (first.session !== session || (first.words !== undefined && first.words !== words)) throw new HttpError(409, 'this mark came with another message: give each its own');
    const ended = countOnce(), going = this.flying.get(mark);
    if (going) return going;
    if (first.became) {
      if (first === mine) ended(first.became.status);
      return first.became;
    }
    const m: Mine = { session, text, pictures, sentAt: Math.min(mine.at - age, first.at), late: age >= MARK_LATE_MS };
    const became = (first === mine ? this.first(mark, first, m, send) : this.again(mark, first, m, send))
      .then((t) => this.keep(mark, first, t, ended))
      .catch((e: unknown) => { if (!(e instanceof HttpError)) ended(500); throw e; })
      .finally(() => this.flying.delete(mark));
    this.flying.set(mark, became);
    return became;
  }

  private marked(mark: string, t: Told): Told & { body: Record<string, unknown> } { return { status: t.status, body: { ...t.body, mark } }; }

  private keep(mark: string, first: Kept, t: Told, ended: (status: number) => void): Told {
    const became = this.marked(mark, t);
    if (t.status >= 400 && !('unknown' in t.body)) this.hub.prompts.notSent(first.session, mark); // of the first try it may still wait there
    // A disk that is full by now takes nothing from the answer: sent again, the computer is asked.
    try {
      if (!this.kept.get(mark)?.became) ended(t.status); // else the other hub of a release heard it too, and counted it
      this.kept.set(mark, { ...first, became });
    } catch (e) { console.error(`[fleet-hub] what became of a message could not be written down: ${said(e)}`); }
    return became;
  }

  /** What came into its session after it was sent, and so wins over it. Keys are looked for by its computer too, which knows of them from before this hub started; one of an older release does not look. */
  private meanwhile(id: string, sentAt: number): string | null {
    const stop = this.hub.db.lastOf(id, ['audit.interrupt', 'audit.kill']);
    return stop && Date.parse(stop.at) > sentAt ? STOPPED : (this.hub.terminalTyped.get(id) ?? 0) > sentAt ? KEYS_SINCE : null;
  }

  /** What its computer knows of it; null: it never had it. */
  private ask(mark: string, s: SessionInfo, m: Mine): Promise<RpcResults['session.marked']> { return this.give(mark, s, m, {}); }

  /** `age` is read as this leaves, never before: a computer that is still redialling this hub is waited for first (fleet/nodes.ts rpc), and it judges by that which keys came since. */
  private give(mark: string, s: SessionInfo, m: Mine, words: { text?: string }): Promise<RpcResults['session.marked']> {
    if (words.text !== undefined && m.pictures) return this.hub.rpc(s.nodeId, 'session.pictured', { sessionId: s.id, text: words.text, pictures: m.pictures, mark, get age() { return since(m.sentAt); } }, PICTURED_MS).catch(orOldNode);
    return this.hub.rpc(s.nodeId, 'session.marked', { sessionId: s.id, ...words, mark, get age() { return since(m.sentAt); } });
  }

  /** That, written down as the answer it is. */
  private async heard(first: Kept, s: SessionInfo, m: Mine, r: NonNullable<RpcResults['session.marked']>): Promise<Told> {
    try { return await recorded(this.hub, 'human', s, { text: m.text, hides: first.hides ?? null, since: first.at }, async () => answered(r)); } catch (e) {
      if (e === NOBODY_KNOWS) return UNKNOWN;
      throw e;
    }
  }

  /** `asked`: its computer said that it never had it, or it was never sent before. */
  private async first(mark: string, first: Kept, m: Mine, send: Send, asked = m.sentAt >= first.at): Promise<Told> {
    let given = false, old = false;
    const isBack = (s: SessionInfo) => { if (!this.hub.nodes.get(s.nodeId)?.online && Date.now() < this.hubStartedAt + REDIAL_MS) throw REDIALS; };
    const had = async (s: SessionInfo) => { if (asked) return null; isBack(s); return this.ask(mark, s, m).catch(() => null); };
    const type = async (s: SessionInfo): Promise<Answer> => {
      isBack(s);
      given = true;
      const came = this.meanwhile(s.id, m.sentAt);
      if (came) {
        const r = await had(s);
        if (r) return answered(r);
        throw new HttpError(409, came, true);
      }
      return this.hub.prompts.marked(s, m.text, mark, async () => {
        try { return answered((await this.give(mark, s, m, { text: m.text })) ?? { unknown: true }); } catch (e) { if (!olderNode(e)) throw e; }
        this.kept.set(mark, { ...first, old: true }); // before it goes: from here on it is never sent again
        old = true;
        return this.hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: m.text });
      });
    };
    /** The hub's own refusal, before anybody was asked. */
    const refused = async (e: unknown): Promise<Told> => {
      if (!(e instanceof HttpError) || given || e === REDIALS) throw e;
      const s = this.hub.sessions.get(m.session), r = s && await had(s);
      return r ? this.heard(first, s, m, r) : { status: e.status, body: { error: e.message } };
    };
    try { return await send(type).catch(refused); } catch (e) {
      if (e === REDIALS) { this.kept.delete(mark); throw e; } // nobody was given it here: sent again it is judged as now
      if (e === NOBODY_KNOWS || old) return UNKNOWN;
      throw e;
    }
  }

  /** This hub never heard, or could not write down, what became of it: its computer is asked before anything else, for the message itself may have changed what its session takes. */
  private async again(mark: string, first: Kept, m: Mine, send: Send): Promise<Told> {
    const s = this.hub.sessions.get(first.session);
    if (first.old || !s) {
      if (Date.now() < first.at + HEARD_MS && !m.late) throw notYet();
      return UNKNOWN;
    }
    let r: RpcResults['session.marked'];
    try { r = await this.ask(mark, s, m); } catch (e) {
      if (m.late || (e instanceof HttpError && e.unsent && e.status !== 503)) return UNKNOWN; // it knows neither the mark nor, maybe, the session any more
      throw notYet();
    }
    const told = this.kept.get(mark)?.became; // the hub before this one heard it meanwhile, and wrote it down
    if (told) return told;
    if (r === null) return m.late ? NEVER : this.first(mark, first, m, send, true); // it never got there
    return this.heard(first, s, m, r);
  }
}
