// The desk every question to the owner goes over (H-9): it keeps the cards, takes the owner's answer once, and sees that
// whoever asked hears how each ended, also after a restart. Everything is read from the hub's file each time and written
// before it is acted on (ADR-016): a release replaces the hub while a card waits. It acts only between `serve` and `standby`
// (api/feature.ts): a hub on trial, or one that was replaced, shares the file with the one that has the port. Why it does what
// it does: README.md.
import crypto from 'node:crypto';
import { DecisionCard, promptWords, type Actor, type CardAsker, type AskedCard, type CardState, type DecisionOption, type HubToBrowser, type ReadCard, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noteRefusal, replacedSessions, typeNote, type Hub } from '../fleet/index.ts';
import { findLysica } from '../lysica/index.ts';
import type { FeatureState } from '../store/index.ts';
import { answeredLast, askedAlready, CARD_RULES, endedAt, forgotten, fullRefusal, isHers, readCard, waitingAbout } from './rules.ts';
import { endNote } from './words.ts';

const CARDS = 'cards';
/**
 * `typed`: how many times its end was typed, or may have been, into the session that asked. `into`: the sessions of Lysica's
 * from before, for a card of hers that went on to her next one: any of them may have taken it.
 */
interface Kept { card: DecisionCard; typed: number; into?: string[] }
const readKept = (v: unknown): Kept => {
  const { card, typed, into } = v as Kept;
  return { card: DecisionCard.parse(card), typed: Number(typed) || 0, ...(Array.isArray(into) ? { into: into.map(String) } : {}) };
};

/**
 * What came of telling a session. `waits`: why it cannot hear now; `refused` when its computer said so (its prompt box holds
 * words, say), with surely nothing typed. `failed`: typed, or it may have been, and not taken.
 */
type Told = 'told' | { waits: string; refused?: true } | { lost: string } | { failed: string };

export interface CardDeskOptions { tickMs?: number; now?: () => number }

/** An asker that could not be told is tried again after a minute, then two, up to an hour. */
const retryMs = (failed: number) => Math.min(60_000 * 2 ** (failed - 1), 3_600_000);
/** A note the session's computer refused, with nothing typed, is offered again this soon: what stood in the way may be gone. */
const REFUSED_MS = 10_000;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** One that waits and says of no workstream that it is about it: it may still be told (V-17). */
const nameless = (c: DecisionCard): boolean => c.state === 'open' && !c.workstreams;

export class CardDesk {
  private readonly state: FeatureState<Kept>;
  private readonly now: () => number;
  /** Every open page: what it shows of the cards. */
  private readonly pages: (m: HubToBrowser) => void;
  private timer: NodeJS.Timeout | null = null;
  /** Cards whose asker is being told right now. */
  private readonly telling = new Map<string, Promise<void>>();
  /** Those it could not be told to: how often it failed, and when to try again. */
  private readonly later = new Map<string, { failed: number; at: number }>();
  /** Since when a session that asked is seen to have ended. */
  private readonly ended = new Map<string, number>();

  constructor(private readonly hub: Hub, private readonly o: CardDeskOptions = {}) {
    this.state = hub.db.state(CARDS, readKept);
    this.now = o.now ?? Date.now;
    this.pages = hub.browserChannel(() => ({ t: 'cards', cards: this.shown() }));
  }

  /** This hub has the port: every few seconds it ends what is over and tells whoever can hear. */
  serve(): void {
    this.timer ??= setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
  }

  /** Another hub has the port, or this one stops: it ends and tells nothing more, and takes no card. */
  standby(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ================================================================== asking
  /** A card by somebody's credential: for one of the sessions, which is told the answer, or for nobody, and then it is read back. */
  ask(input: unknown, by: Actor, sessionId?: string): DecisionCard {
    this.mustServe();
    if (sessionId === undefined) return this.create(input, by, { kind: 'owner', name: 'owner' });
    const s = this.hub.sessions.get(sessionId);
    if (!s) throw new HttpError(404, 'no such session');
    if (s.role !== 'worker' && s.role !== 'supervisor') throw new HttpError(400, `a ${s.role} session cannot be told an answer`);
    if (s.state === 'exited') throw new HttpError(409, 'the session has ended: it would not hear the answer');
    this.ended.delete(s.id);
    return this.create(input, by, { kind: 'session', name: s.name, sessionId: s.id, nodeId: s.nodeId });
  }

  /**
   * A card of Lysica's own (V-8), by the supervisor's credential: its answer goes to whichever session is hers by then. The
   * question she asks already is not asked twice (`already`, `differs`: askedAlready): she gets that card as it stands. Nothing is
   * written, but that one whose answer was given up on (`lost`) is told by this: once, and asked again later it is a new question.
   * `guarded`: what it asks leave for no rule may cover, and that is kept also where she says so only as she asks it again. So are the workstreams of an open one that named none (V-17); where another card waits about one of them it stays as it is, and `differs` says so.
   */
  askAsLysica(input: unknown, guarded = false): AskedCard {
    this.mustServe();
    const her = this.lysica();
    if (!her) throw new HttpError(409, `no session of ${this.hub.commander()}'s runs: nobody would hear the answer`);
    const all = this.all().map((k) => this.settle(k));
    const asks = readCard(input, this.now()), same = askedAlready(all.map((k) => k.card), asks, this.now());
    if (same) {
      const k = all.find((x) => x.card.id === same.card.id)!;
      if (k.card.told === 'lost') this.heardOf(k, { ...k.card.asker, sessionId: her.id, nodeId: her.nodeId });
      if (guarded && !k.card.guarded) this.save(k, { guarded });
      const names = asks.workstreams !== undefined && nameless(k.card), taken = names && waitingAbout(all.map((x) => x.card).filter((c) => c.state === 'open'), asks).length > 0;
      if (names && !taken) this.save(k, { workstreams: asks.workstreams });
      return { ...k.card, already: true, differs: taken ? [...same.differs, 'workstreams'] : same.differs };
    }
    return this.create(input, 'supervisor', { kind: 'session', name: her.name, sessionId: her.id, nodeId: her.nodeId }, guarded);
  }

  /**
   * What a request of Lysica's is, before any rule is looked at (H-10): its options, whether she asks this already (`askAsLysica`: then the
   * answer is the owner's, and no rule's) and whether that card names a worker (`names`, ADR-042), whether the workstreams she names would be written on a card (`places`, V-17: a new one, or hers that waits and
   * names none), and the last card with this very question that they answered.
   */
  lookUp(input: unknown): { options: DecisionOption[]; asked: boolean; names: boolean; places: boolean; answered?: DecisionCard } {
    const card = readCard(input, this.now()), all = this.all().map((k) => this.settle(k).card), same = askedAlready(all, card, this.now());
    return { options: card.options, asked: same !== undefined, names: same?.card.worker !== undefined, places: !same || nameless(same.card), answered: answeredLast(all, card) };
  }

  private create(input: unknown, by: Actor, asker: CardAsker, guarded = false): DecisionCard {
    const now = this.now();
    const { money: _refused, ...asked } = readCard(input, now);
    const open = this.all().map((k) => this.settle(k).card).filter((c) => c.state === 'open');
    // One question at a time about one matter (V-17), whoever asks. Said before that there is no place for one more: a place would not help.
    const waits = waitingAbout(open, asked);
    if (waits.length) throw new HttpError(409, `one card at a time waits for the owner about a workstream: ${waits.map((c) => `card ${c.card} is about ${c.workstreams.join(', ')}`).join('; ')}. Leave those out, or ask again once that card is answered or over`);
    // Told by the name the owner calls her now (V-10); the card and the audit keep her session's.
    const hers = asker.sessionId !== undefined && asker.sessionId === this.lysica()?.id;
    const full = fullRefusal(open, hers ? { ...asker, name: this.hub.commander() } : asker);
    if (full) throw new HttpError(429, full);
    const card: DecisionCard = { id: crypto.randomUUID(), ...asked, ...(by === 'supervisor' ? { guarded } : {}), asker, by, createdAt: new Date(now).toISOString(), state: 'open' };
    this.state.set(card.id, { card, typed: 0 });
    this.hub.audit(by, 'card.create', refs(card), { card: card.id, what: card.what, asker: asker.name, ...(card.workstreams ? { workstreams: card.workstreams } : {}) });
    this.pages({ t: 'card', card });
    return card;
  }

  /**
   * Takes back a card the hub itself asked, once its answer is of no use any more; one that ended stays as it ended. `unheard`: nor is
   * its session told that end any more, where it has not heard it (the owner stopped it after their answer).
   */
  takeBack(id: string, why: string, unheard = false): void {
    const k = this.serving() ? this.state.get(id) : null;
    if (k?.card.state === 'open') return this.withdraw(k, why);
    if (!unheard || k?.card.told !== 'waiting') return;
    // On its way in this very moment: what comes of that is written first.
    const telling = this.telling.get(id);
    if (telling) void telling.then(() => this.takeBack(id, why, true)); else this.giveUp(k, why);
  }

  // ================================================================== reading and answering
  /** What waits for the owner, the oldest first. */
  open(): DecisionCard[] { return this.all().map((k) => k.card).filter((c) => c.state === 'open'); }

  /** What a page shows: what waits for the owner, and the answers whose asker has not heard them yet. */
  shown(): DecisionCard[] { return this.all().map((k) => k.card).filter((c) => c.state === 'open' || c.told === 'waiting'); }

  get(id: string): DecisionCard { return this.kept(id).card; }

  /**
   * A card as `by` reads it back. The supervisor is told whether it is her own (made with her credential) or was asked for her session now (`forYou`), by that
   * session's id, never a name: a worker may be called Lysica too, and a note of Fleet's about a card asked for another
   * session, or for one of hers that was retired, is no answer for her (her charter).
   */
  read(id: string, by: Actor): ReadCard {
    const { card } = this.kept(id);
    if (by !== 'supervisor') return card;
    const her = this.lysica();
    return { ...card, forYou: her !== null && (isHers(card) || card.asker.sessionId === her.id) };
  }

  /** The session that is Lysica now: never one her keeper replaced. */
  private lysica(): SessionInfo | null { return findLysica(this.hub.sessions.values(), undefined, replacedSessions(this.hub)); }

  /** How the card by this id stands, or null when none is kept: an outside event is carded only to one that waits (events/). */
  stateOf(id: string): CardState | null { return this.find(id)?.state ?? null; }

  /** The card by this id, or null when none is kept. */
  find(id: string): DecisionCard | null { return this.state.get(id)?.card ?? null; }

  /** Every card still kept, the newest first: the open ones, and how the others ended and whether their asker knows. */
  list(): DecisionCard[] { return this.all().map((k) => k.card).reverse(); }

  /** The owner's tap. The first one counts: the same again changes nothing (an answer that was lost on its way), another is refused. */
  answer(id: string, option: unknown, by: Actor): DecisionCard {
    // The route is the owner's alone; said here too, as what goes to the asker calls it the owner's answer.
    if (by !== 'human') throw new HttpError(403, 'only the owner answers a decision card');
    this.mustServe();
    const k = this.kept(id);
    const { card } = this.settle(k);
    const chosen = card.options.find((o) => o.id === option);
    if (!chosen) throw new HttpError(400, `option must be one of ${card.options.map((o) => o.id).join(', ')}`);
    if (card.state === 'answered' && card.answer?.option === chosen.id) return card;
    if (card.state === 'answered') throw new HttpError(409, `it was answered already: «${card.options.find((o) => o.id === card.answer?.option)?.label}»`);
    if (card.state !== 'open') throw new HttpError(409, card.withdrawn ? `it was taken back: ${card.withdrawn.why}` : 'nobody answered it in time: it is over');
    this.end(k, { state: 'answered', answer: { option: chosen.id, by, at: new Date(this.now()).toISOString() } });
    this.hub.audit(by, 'card.answer', refs(card), { card: id, what: card.what, option: chosen.id, label: chosen.label });
    void this.tell(k);
    return k.card;
  }

  // ================================================================== ending, and telling
  /** Ends what is over, tells every asker that can hear now, and forgets the oldest; done when they were told. Never throws. */
  async tick(): Promise<void> {
    if (!this.serving()) return;
    try {
      const all = this.all().map((k) => this.settle(k));
      const told = all.filter((k) => k.card.told === 'waiting').map((k) => this.tell(k));
      for (const c of forgotten(all.map((k) => k.card))) this.state.delete(c.id);
      await Promise.all(told);
    } catch (e) { console.error(`[fleet-hub] decision cards: ${said(e)}`); }
  }

  /** The card as it is at this moment: one past its end, or whose asker is gone, waits for the owner no more. */
  private settle(k: Kept): Kept {
    this.follow(k);
    if (k.card.state !== 'open') return k;
    // One of Lysica's own outlives her session: Fleet wakes her, or starts her again, and it is hers still.
    const gone = isHers(k.card) ? null : this.gone(k.card.asker);
    if (gone) this.withdraw(k, gone);
    else if (Date.parse(k.card.until) <= this.now()) {
      this.end(k, { state: 'expired' });
      this.hub.event({ kind: 'card.expired', actor: 'system', ...refs(k.card), data: { card: k.card.id } });
    }
    return k;
  }

  /**
   * A card of Lysica's own goes on to the session that took her place: once the one it was asked from was replaced by her
   * keeper, ended, or is gone from its computer (Hub.gone). Where it was typed already is kept, so that a session of hers
   * that took it is still heard; the next one gets its three typings anew.
   */
  private follow(k: Kept): void {
    const { id, asker, state, told } = k.card;
    if (!isHers(k.card) || !(state === 'open' || told === 'waiting') || this.telling.has(id)) return;
    const her = this.lysica();
    if (!her || her.id === asker.sessionId) return;
    const was = this.hub.sessions.get(asker.sessionId!);
    const left = replacedSessions(this.hub).has(asker.sessionId!) || (was ? was.state === 'exited' : this.hub.gone(asker.nodeId!, asker.sessionId!));
    if (!left) return;
    if (k.typed > 0) k.into = [...(k.into ?? []), asker.sessionId!];
    k.typed = 0;
    this.later.delete(id);
    this.save(k, { asker: { ...asker, sessionId: her.id, nodeId: her.nodeId } });
  }

  /**
   * Why nobody is there to hear an answer, or null. Only a computer that has reported to this hub says that a session is
   * gone, by no longer listing it (Hub.gone). One that ended is given a while, as it may be moving, and Lysica's for as long as no other took her place: Fleet
   * wakes her again.
   */
  private gone({ kind, sessionId, nodeId }: CardAsker): string | null {
    if (kind !== 'session' || !sessionId || !nodeId || !this.hub.reported.has(nodeId)) return null;
    const s = this.hub.sessions.get(sessionId);
    if (!s) return this.hub.gone(nodeId, sessionId) ? 'the session that asked was removed' : null;
    if (s.state !== 'exited' || (s.role === 'supervisor' && !this.lysica())) { this.ended.delete(sessionId); return null; }
    if (!this.ended.has(sessionId)) this.ended.set(sessionId, this.now());
    return this.now() - this.ended.get(sessionId)! >= CARD_RULES.endedMs ? 'the session that asked has ended' : null;
  }

  private withdraw(k: Kept, why: string): void {
    this.end(k, { state: 'withdrawn', withdrawn: { why, at: new Date(this.now()).toISOString() } });
    this.hub.audit('system', 'card.withdraw', refs(k.card), { card: k.card.id, why });
  }

  /** A card taken back has nobody to hear it; of any other end the session that asked is told. */
  private end(k: Kept, how: Pick<DecisionCard, 'state' | 'answer' | 'withdrawn'>): void {
    this.save(k, { ...how, ...(how.state !== 'withdrawn' && k.card.asker.kind !== 'owner' ? { told: 'waiting' } : {}) });
  }

  private save(k: Kept, change: Partial<DecisionCard>): void {
    k.card = { ...k.card, ...change };
    this.state.set(k.card.id, k);
    this.pages({ t: 'card', card: k.card });
  }

  /** Tells its asker how the card ended, unless it cannot hear now: a later tick tries again. Never throws. */
  private tell(k: Kept): Promise<void> {
    const { id } = k.card;
    const underWay = this.telling.get(id);
    if (underWay || k.card.told !== 'waiting' || (this.later.get(id)?.at ?? 0) > this.now()) return underWay ?? Promise.resolve();
    const telling = this.tellNow(k).finally(() => this.telling.delete(id));
    this.telling.set(id, telling);
    return telling;
  }

  private async tellNow(k: Kept): Promise<void> {
    const { id, asker } = k.card;
    try {
      const r = this.now() - Date.parse(endedAt(k.card)) > CARD_RULES.untoldMs ? { lost: 'it could not hear for too long' }
        : await this.tellSession(k);
      // Replaced meanwhile: the hub that serves now finds out for itself whether it was heard.
      if (!this.serving()) return;
      if (r === 'told') return this.heardOf(k);
      if ('lost' in r) return this.giveUp(k, r.lost);
      const untold = 'failed' in r ? r.failed : r.waits;
      // Tried and failed, or refused: said in the log, a refusal once for as long as it is the same.
      if ('failed' in r || (r.refused && untold !== k.card.untold)) this.hub.event({ kind: 'card.untold', actor: 'system', ...refs(k.card), data: { card: id, asker: asker.name, error: untold } });
      if ('failed' in r) {
        const failed = (this.later.get(id)?.failed ?? 0) + 1;
        this.later.set(id, { failed, at: this.now() + retryMs(failed) });
      } else if (r.refused) {
        this.countTyped(k, -1); // surely not typed
        this.later.set(id, { failed: this.later.get(id)?.failed ?? 0, at: this.now() + REFUSED_MS });
      }
      if (untold !== k.card.untold) this.save(k, { untold }); // the owner reads on the card what the asker's hearing waits for
    } catch (e) {
      console.error(`[fleet-hub] decision card ${id}: ${said(e)}`);
    }
  }

  /** Its asker is not told any more how it ended. */
  private giveUp(k: Kept, why: string): void {
    this.later.delete(k.card.id);
    this.save(k, { told: 'lost', untold: why });
    this.hub.audit('system', 'card.lost', refs(k.card), { card: k.card.id, asker: k.card.asker.name, why });
  }

  /** Its asker knows how it ended. `asked`: Lysica's session that got it by asking the same again, which the audit says too: she has the answer from then on (measure/). */
  private heardOf(k: Kept, asked?: CardAsker): void {
    this.later.delete(k.card.id);
    this.save(k, { asker: asked ?? k.card.asker, told: 'told', untold: undefined });
    this.hub.audit('system', 'card.told', refs(k.card), { card: k.card.id, asker: k.card.asker.name, ...(asked ? { asked: true } : {}) });
  }

  /**
   * Says what came of it and writes nothing after typing: tellNow does, if this hub still serves. The note goes through
   * fleet/note.ts, as every note of Fleet's: what the hub knows refuses it first (noteRefusal), then the session's computer,
   * which types it only into an empty prompt box (`session.note`).
   */
  private async tellSession(k: Kept): Promise<Told> {
    const { id, asker } = k.card;
    const s = this.hub.sessions.get(asker.sessionId!);
    // Taken by a session of hers from before: heard, and not to be told again to the one she is now.
    if (k.into?.some((was) => this.heard(was, k.card))) return 'told';
    if (!s && isHers(k.card)) return { waits: `${this.hub.commander()} is not running` };
    if (!s && this.hub.gone(asker.nodeId!, asker.sessionId!)) return { lost: 'the session that asked was removed' };
    if (!s) return { waits: this.hub.reported.has(asker.nodeId!) ? 'its computer tells of it in a way this release of Fleet cannot read' : 'its computer is away' };
    // Typed before, by this hub or one that died or timed out meanwhile: the session itself says whether it took it.
    if (k.typed > 0 && this.heard(s.id, k.card)) return 'told';
    const waits = noteRefusal(this.hub, s);
    if (waits !== null) return { waits };
    if (k.typed >= CARD_RULES.typings) return { lost: `typed ${k.typed} times, and never taken` };
    this.countTyped(k, 1);
    const r = await typeNote(this.hub, s, endNote(k.card), 'decision card', k.card.answer?.by === 'human' ? { card: id, option: k.card.answer.option } : undefined);
    if (r.how === 'taken') return 'told';
    return r.how === 'no' ? { waits: r.error ?? 'it was not typed', refused: true } : { failed: r.error ?? 'typed, but it was not taken' };
  }

  /**
   * Whether the session took a prompt that holds every word of this card's note, in its order, however long ago. Its
   * opening and the card's id prove nothing: whoever can type into the session can type them, with another option behind.
   */
  private heard(sessionId: string, card: DecisionCard): boolean {
    const note = promptWords(endNote(card));
    return this.hub.db.promptsHolding(sessionId, card.id).some((p) => promptWords(p).includes(note));
  }

  /** Counted before it is typed: a hub that dies meanwhile leaves the count behind. */
  private countTyped(k: Kept, by: number): void {
    k.typed += by;
    this.state.set(k.card.id, k);
  }

  // ================================================================== the file
  private all(): Kept[] {
    return [...this.state.all().values()].sort((a, b) => a.card.createdAt.localeCompare(b.card.createdAt) || a.card.id.localeCompare(b.card.id));
  }

  private kept(id: string): Kept {
    const k = this.state.get(id);
    if (!k) throw new HttpError(404, 'no such card');
    return k;
  }

  /** This hub has the port, and is not handing it over. */
  private serving(): boolean { return this.timer !== null && !this.hub.handingOver; }

  private mustServe(): void { if (!this.serving()) throw new HttpError(503, 'another hub serves now: ask again'); }
}

const refs = ({ asker }: DecisionCard) => ({ sessionId: asker.sessionId ?? null, nodeId: asker.nodeId ?? null });
