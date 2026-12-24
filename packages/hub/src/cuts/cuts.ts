// Has a session go on whose work a restart of its computer cut (ADR-035). Its computer says so as it resumes it (`session.resumed`
// with `cut`), on the hub's log; rules.ts says whether it goes on, the owner is asked, or it is left. What has it go on is typed by
// the path a rotation's resume prompt takes (fleet/rotation.ts: once the session is idle again, over a release of the
// hub too), as a note of Fleet's own, which goes into an empty prompt box alone (fleet/note.ts). Until then nothing else in Fleet has it go
// on: no rotation (`Rotation.cutHeld`) and no task (`holds`). What was decided is on the hub's file
// (ADR-016) and what became of it is read off the session's own log, so a hub that takes over goes on from there. It acts
// only between `serve` and `standby` (api/feature.ts): two hubs of a release never both have it go on.
import { NOTE_OPENING, type DecisionCard, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import type { CardDesk } from '../cards/index.ts';
import { LYSICA_ASLEEP, replacedSessions, typeNote, type Hub } from '../fleet/index.ts';
import { findLysica, isLysica } from '../lysica/index.ts';
import type { FeatureState } from '../store/index.ts';
import { ASKED_AT_ONCE, cutIn, KEPT_MS, verdict, type CutWork, type LeftWhy, type OverWhy } from './rules.ts';
import { askedWhy, GO, goOnCard, goOnNote, holdsGoOn, leftWhy, notInWhy } from './words.ts';

/** The last event of the log that was looked at: a cut that a hub on trial, or one going away, wrote down is found by the hub that serves. */
const SEEN = 'cuts.seen';
const RESUMED = 'session.resumed';
/** Of what the log got while no hub looked for cuts, the newest so many are read: its first start finds every restart of months there. */
const READ_AT_ONCE = 500;
const PROMPT = ['hook.UserPromptSubmit'];
const STOPS = ['audit.kill', 'audit.rule.act'], TASK_ENDS = ['task.solved', 'task.residual', 'task.canceled'], EXITS = ['session.exited'];
/** What says, live, that a session has something else to do, or nothing any more. */
const TELLING = new Set([...PROMPT, ...STOPS, ...TASK_ENDS, ...EXITS]);
/** What its computer refused, with nothing typed (words stand in its prompt box, say), is offered again this soon. */
const REFUSED_MS = 2_000;
/** A note that the hub before this one took off the list is on its way in, or in: so long after it serves this hub waits for the word of that (a computer types for 12 s at most) before it asks the owner. */
const HANDED_MS = 15_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Why the owner is asked: `error` is what its computer said, for the log. */
interface Ask { why: string; twice: boolean; error?: string }
/**
 * A session's last cut: the event that told of it, when it came back by its computer's clock, and when this hub heard so. `going`: what has it go
 * on waits to be typed. `asked`: the owner is asked, or said to leave it, or cannot be asked yet (`ask`, no `card`). `left`: it does not go on.
 * `over`: it went on, or has other work. Both are kept for as long as another cut may be one too many, or an answer of the owner's on its card has not been heard.
 * `since`: how long before this hub heard of it the session was last at work.
 */
interface Kept { event: number; at: string; heard: number; nodeId: string; cut: CutWork['cut']; since: number | null; phase: 'going' | 'asked' | 'left' | 'over'; card?: string; ask?: Ask }
function readKept(v: unknown): Kept {
  const { event, at, heard, nodeId, cut, since, phase, card, ask } = v as Kept;
  if (!Number.isSafeInteger(event) || typeof at !== 'string' || typeof heard !== 'number' || typeof nodeId !== 'string' || !['turn', 'question'].includes(cut) || !['going', 'asked', 'left', 'over'].includes(phase)) throw new Error('not a cut');
  return { event, at, heard, nodeId, cut, since: typeof since === 'number' ? since : null, phase, ...(typeof card === 'string' ? { card } : {}), ...(typeof ask?.why === 'string' ? { ask } : {}) };
}

/** The note for this cut as it would go in now: it may have waited for days since the session came back, at a login say. */
const noteFor = (k: Kept): string => goOnNote(k.cut, k.since === null ? null : k.since + Math.max(0, Date.now() - k.heard));
const tookNote = (k: Kept, prompt: string): boolean => holdsGoOn(k.cut, prompt);

export interface CutsOptions { tickMs?: number; handedMs?: number }

export class Cuts {
  private readonly state: FeatureState<Kept>;
  private timer: NodeJS.Timeout | null = null;
  private servedAt = 0;
  /** Sessions a loop of this hub has go on, and those of them whose note is being typed right now. */
  private readonly going = new Set<string>();
  private readonly typing = new Set<string>();
  private readonly onEvent = (e: FleetEvent): void => {
    if (e.kind === RESUMED) this.tick();
    else if (e.sessionId && TELLING.has(e.kind)) this.safely(() => { const k = this.state.get(e.sessionId!); if (k && this.serving()) this.look(e.sessionId!, k); });
  };

  constructor(private readonly hub: Hub, private readonly cards: Pick<CardDesk, 'ask' | 'get' | 'open' | 'takeBack'>, private readonly o: CutsOptions = {}) {
    this.state = hub.db.state('cuts', readKept);
    hub.rotation.cutHeld = (id) => this.notOn(id);
  }

  /** This hub has the port: it takes up what the hub before it left, and listens. */
  serve(): void {
    if (this.timer) return;
    this.servedAt = Date.now();
    this.timer = setInterval(() => this.tick(), this.o.tickMs ?? 5_000).unref();
    this.hub.bus.on('event', this.onEvent);
    this.tick();
  }

  /** Another hub has the port, or this one stops: it decides and types nothing more. */
  standby(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.hub.bus.off('event', this.onEvent);
  }

  /** What becomes of this session's cut work is still open, or the owner said to leave it: nobody else in Fleet sends it back to work (tasks/). */
  holds(sessionId: string): boolean {
    const s = this.hub.sessions.get(sessionId), k = this.state.get(sessionId);
    return k !== null && (k.phase === 'going' || k.phase === 'asked') && s !== undefined && s.state !== 'exited';
  }

  /** It has not gone on since a restart cut its work, so there is nothing else a rotation could have it go on with. */
  private notOn(id: string): boolean {
    const k = this.state.get(id);
    if (!k || k.phase === 'over') return false;
    if (k.phase === 'asked') return true;
    // Its note may have gone in this very moment (`going`); one that was left has work again with the next prompt, whatever it is.
    return k.phase === 'going' ? this.promptedSince(id, k) === null : this.hub.db.lastOf(id, PROMPT, undefined, k.event) === null;
  }

  /** Looks at every cut the log got since the last one, and at how those not over yet stand. Never throws. */
  tick(): void {
    if (!this.serving()) return;
    this.safely(() => {
      const { db } = this.hub;
      const back = db.eventsAfter(RESUMED, Number(db.setting(SEEN) ?? 0), READ_AT_ONCE);
      for (const e of this.lastCuts(back)) this.safely(() => this.came(e));
      // Once, and last: what a hub that died here had looked at already is passed over (`came`).
      if (back.length) db.setSetting(SEEN, String(back.at(-1)!.id));
      for (const [id, k] of this.state.all()) this.look(id, k);
    });
  }

  private serving(): boolean { return this.timer !== null && !this.hub.handingOver; }
  private safely(f: () => void): void { try { f(); } catch (e) { console.error(`[fleet-hub] work a restart cut: ${said(e)}`); } }

  /** The session whose computer says here that it cut its work. A computer speaks for its own sessions alone, and those Fleet starts for itself (a login, a reader) have no work to go on with. */
  private cutOff(e: FleetEvent): SessionInfo | null {
    const s = e.sessionId && cutIn(e) ? this.hub.sessions.get(e.sessionId) : undefined;
    return s && s.nodeId === e.nodeId && (s.role === 'worker' || s.role === 'supervisor') ? s : null;
  }

  /** Of each session the last two cuts in these events, each as it was told first: what becomes of the last hangs on the one before it alone (rules.ts), however many a log holds. */
  private lastCuts(events: readonly FleetEvent[]): FleetEvent[] {
    const of = new Map<string, FleetEvent[]>();
    for (const e of events) {
      const s = this.cutOff(e), cuts = s && (of.get(s.id) ?? []);
      if (s && cuts && !cuts.some((c) => c.at === e.at)) of.set(s.id, [...cuts, e]);
    }
    return [...of.values()].flatMap((cuts) => cuts.slice(-2));
  }

  /** Its computer resumed a session, and says what of its work was cut. */
  private came(e: FleetEvent): void {
    const { hub } = this, work = cutIn(e), s = this.cutOff(e);
    if (!work || !s) return;
    const was = this.state.get(s.id);
    if ((was && was.event >= e.id) || hub.db.toldBefore(e)) return;
    const undecided = was !== null && this.undecided(was);
    // An answer about that one is none about this: the owner is asked anew, always where they had not said yes to that one, or it goes on by itself.
    if (was) this.drop(s.id, was, 'its computer restarted again', true);
    const now = Date.now(), late = Math.max(0, now - Date.parse(e.at));
    const k: Kept = { event: e.id, at: e.at, heard: now, nodeId: s.nodeId, cut: work.cut, since: work.since === null ? null : work.since + late, phase: 'going' };
    const v = verdict({
      ...work, at: Date.parse(e.at), now, before: was ? { at: Date.parse(was.at), heard: was.heard } : null, undecided,
      prompted: this.promptedSince(s.id, k) !== null, over: this.overSince(s.id, k), types: hub.cfg.rotateResumePrompt !== '',
    });
    if (v.does === 'leaves') return this.left(s.id, k, v.why);
    if (v.does === 'asks') return this.ask(s.id, k, { why: askedWhy(v.why), twice: v.why === 'twice' });
    this.state.set(s.id, k);
    hub.rotation.queueCut(s.id, noteFor(k));
  }

  /** How a cut stands now, by the session's log: something else may have decided it. */
  private look(id: string, k: Kept): void {
    const { hub } = this;
    if (hub.gone(k.nodeId, id)) { this.drop(id, k, 'the session was removed'); this.state.delete(id); return; }
    if (k.phase === 'over' || k.phase === 'left') return this.settled(id, k);
    const over = this.overSince(id, k), prompt = this.typing.has(id) ? null : this.promptedSince(id, k);
    if (over) { this.drop(id, k, leftWhy(over), true); this.left(id, k, over); return; }
    if (k.phase === 'going') {
      if (prompt) this.took(id, k, prompt); else void this.goOn(id, k);
    } else if (prompt) {
      const answer = k.card && prompt.includes(k.card) ? this.answerOf(k.card) : undefined;
      if (answer === GO || tookNote(k, prompt)) { this.drop(id, k, 'the session goes on'); this.went(id, k); } // its note was taken after all, and late
      else if (answer === undefined) { this.drop(id, k, 'the session was given something to do'); this.left(id, k, 'prompted'); }
      // Else it was told to leave it there, or that nobody answered: so it stays.
    } else if (!k.card && k.ask) this.ask(id, k, k.ask); // there may be room for its question now
  }

  /** A cut that is over. The owner's yes on its card may still wait to be heard, for days: a stop, or its work's end, takes that back as well. */
  private settled(id: string, k: Kept): void {
    if (k.card && this.unheard(k.card)) {
      const over = this.overSince(id, k);
      if (over) this.cards.takeBack(k.card, leftWhy(over), true);
    } else if (Math.abs(Date.now() - k.heard) > KEPT_MS) this.state.delete(id);
  }

  /** Waits for the session and has the note typed, again while its computer refuses it with nothing typed; then says what came of it. Never throws. */
  private async goOn(id: string, k: Kept): Promise<void> {
    if (this.going.has(id)) return;
    this.going.add(id);
    const { hub } = this;
    const mine = (): boolean => { const now = this.state.get(id); return now?.event === k.event && now.phase === 'going'; };
    /** What its computer said as it last refused the note. */
    let refused: string | undefined;
    try {
      for (;;) {
        const r = await hub.rotation.sendCut(id, async (s, p) => {
          if (this.putAway(id)) return 'away' as const; // since it was looked at last
          this.typing.add(id);
          const now = this.state.get(id);
          try { return { ...(await typeNote(hub, s, now?.phase === 'going' ? noteFor(now) : p.text, 'work a restart cut')), ...p }; } finally { this.typing.delete(id); }
        });
        if (r === null || !this.serving()) return; // the hub that serves now finds out for itself
        if (!mine()) { // it was decided meanwhile; what the log said while the note was being typed was not looked at
          const now = this.state.get(id);
          if (now) this.look(id, now);
          return;
        }
        if (typeof r === 'object' && r.how === 'taken') return this.went(id, k);
        this.look(id, k); // the same: it may have taken the note, or something else, or have been stopped
        if (!mine()) return;
        if (typeof r === 'object' && r.how === 'no') {
          refused = r.error ?? '';
          hub.rotation.queueCut(id, r.text, r.until);
          await sleep(REFUSED_MS);
          continue;
        }
        if (r === 'gone' && Date.now() - this.servedAt < (this.o.handedMs ?? HANDED_MS)) { await sleep(500); continue; }
        const how = r !== 'late' ? 'unsure' : refused === undefined ? 'late' : 'refused';
        return this.ask(id, k, { why: notInWhy(how, hub.sessions.get(id)), twice: false, error: typeof r === 'object' ? r.error : refused });
      }
    } catch (e) {
      console.error(`[fleet-hub] work a restart cut, session ${id}: ${said(e)}`);
    } finally {
      this.going.delete(id);
    }
  }

  // ================================================================== the session's log
  /** The newest prompt it took since it came back that has to do with its work, or null: none, or only what Fleet itself told it of something else. */
  private promptedSince(id: string, k: Kept): string | null {
    const { db } = this.hub;
    for (let p = db.lastOf(id, PROMPT, undefined, k.event); p; p = db.lastOf(id, PROMPT, p.id, k.event)) {
      const prompt = String(p.data.prompt ?? '');
      if (!this.news(id, p, prompt) || tookNote(k, prompt) || (k.card && prompt.includes(k.card))) return prompt;
    }
    return null;
  }

  /**
   * A note of Fleet's own: news of a release, that outside events wait, how another card ended. None gives it back the work that was cut. The
   * hub's record says who sent Lysica one; of a worker's prompts it has none, and there the opening every note has must do: whoever types it only leaves the owner's question open.
   */
  private news(id: string, p: FleetEvent, prompt: string): boolean {
    return prompt.startsWith(NOTE_OPENING) && (p.data.sentBy === 'system' || this.hub.sessions.get(id)?.role === 'worker');
  }

  /**
   * What ended its work since its last prompt: somebody's stop, by hand or under a rule of the owner's, also one that did not go through (its computer was going away), its task's end, or, since it came back, its own.
   * Lysica's is none: her keeper starts her again in the same conversation, and ends her itself for a new charter, so her work and the question about it are still there (as her card is, cards/desk.ts).
   * Nor is that of a session its computer has not told this hub of yet: whose it is shows then.
   */
  private overSince(id: string, k: Kept): OverWhy | null {
    const { db, sessions } = this.hub, s = sessions.get(id), away = this.putAway(id);
    if (away) return away;
    const prompt = db.lastOf(id, PROMPT)?.id ?? 0, ends = s !== undefined && !isLysica(s);
    const after = (kinds: string[], since: number): boolean => db.lastOf(id, kinds, undefined, since) !== null;
    return after(STOPS, prompt) ? 'stopped' : after(TASK_ENDS, prompt) ? 'task' : ends && after(EXITS, Math.max(prompt, k.event)) ? 'ended' : null;
  }

  /** Lysica's session that her keeper stops as soon as it runs (fleet/keeper.ts): the owner put her to sleep, or another took her place. Its log does not say so. */
  private putAway(id: string): 'stopped' | 'replaced' | null {
    const { hub } = this, s = hub.sessions.get(id);
    if (!s || !isLysica(s)) return null;
    return hub.db.setting(LYSICA_ASLEEP) === 'true' ? 'stopped' : replacedSessions(hub).has(id) ? 'replaced' : null;
  }

  /** The card by this id; null: it is kept no more, as many ended since. */
  private cardOf(id: string): DecisionCard | null { try { return this.cards.get(id); } catch { return null; } }

  /** The option the owner chose on a card; null: none, or the card is kept no more. */
  private answerOf(card: string): string | null { return this.cardOf(card)?.answer?.option ?? null; }

  /** The owner answered on this card, or nobody did in time, and the session has not heard so yet. */
  private unheard(card: string): boolean { return this.cardOf(card)?.told === 'waiting'; }

  /**
   * The owner has not said yes to going on after this cut, and that still counts: they are asked, or cannot be yet, or the session has not heard their «Leave
   * it there», or that nobody answered; the last two also where it had other work since. What it has heard is over, and so is what was taken back with its work.
   */
  private undecided(k: Kept): boolean {
    if (!k.card) return k.phase === 'asked';
    const card = this.cardOf(k.card);
    return card !== null && card.answer?.option !== GO && (k.phase === 'asked' ? card.told !== 'told' : card.told === 'waiting');
  }

  // ================================================================== what came of it
  private took(id: string, k: Kept, prompt: string): void {
    this.hub.rotation.queueCut(id, null);
    if (tookNote(k, prompt)) this.went(id, k); else this.left(id, k, 'prompted');
  }

  private went(id: string, k: Kept): void { this.settle(id, k, 'cut.resumed', {}); }
  private left(id: string, k: Kept, why: LeftWhy): void { this.settle(id, k, 'cut.left', { why: leftWhy(why), ...(why === 'fresh' ? { fresh: true } : {}) }, why === 'prompted' ? 'over' : 'left'); }

  /** Asks the owner. Where there is no room for one more question it says so once, holds the session all the same, and asks as soon as there is (`look`). */
  private ask(id: string, k: Kept, a: Ask): void {
    const { why, twice, error } = a, more = error ? { error } : {};
    let card: string;
    try {
      if (this.cards.open().filter((c) => c.by === 'system').length >= ASKED_AT_ONCE) throw new Error(`${ASKED_AT_ONCE} sessions whose work was cut wait for you already`);
      card = this.cards.ask(goOnCard(this.called(id), k.cut, why, twice), 'system', id).id;
    } catch (e) {
      if (k.ask) return; // said already
      this.state.set(id, { ...k, phase: 'asked', ask: a });
      return this.log(id, k, 'cut.left', { why: `${why} You could not be asked yet: ${said(e)}`, unasked: true, ...more });
    }
    this.state.set(id, { ...k, phase: 'asked', card });
    this.log(id, k, 'cut.asked', { why, card, ...(twice ? { twice } : {}), ...more });
  }

  /** What Fleet calls it on a card: Lysica's session by the name the owner calls her now (V-10), any other by its own. */
  private called(id: string): string {
    const { hub } = this;
    return id === findLysica(hub.sessions.values(), undefined, replacedSessions(hub))?.id ? hub.commander() : hub.sessions.get(id)?.name ?? 'A session';
  }

  private settle(id: string, k: Kept, kind: string, data: Record<string, unknown>, phase: 'left' | 'over' = 'over'): void {
    this.state.set(id, { ...k, phase });
    this.log(id, k, kind, data);
  }

  private log(id: string, k: Kept, kind: string, data: Record<string, unknown>): void {
    this.hub.event({ kind, actor: 'system', sessionId: id, nodeId: k.nodeId, data: { cut: k.cut, ...data } });
  }

  /** What waited for this cut waits no more: its note, its card, and, where its work is `over` or was cut again, an answer of the owner's that it has not heard. */
  private drop(id: string, k: Kept, why: string, over = false): void {
    this.hub.rotation.queueCut(id, null);
    if (k.card) this.cards.takeBack(k.card, why, over);
  }
}
