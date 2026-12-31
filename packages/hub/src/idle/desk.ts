// Sees that no worker stands still in vain (ADR-038): it looks at the hub's own sessions, tells Lysica of those that wait for a decision in
// one note (notes/, the queue and the limit she has for every such note), and asks the owner where telling her brought nothing. What it
// keeps is on the hub's file (ADR-016): how often she was told of each, what was left, which question waits. So a restart or a release
// begins no count anew. It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import { asksToChoose, LEAVE_HOURS, LEAVE_REASONS, planRefused, STANDING_STATES, type Actor, type DecisionCard, type FleetEvent, type IdleBrief, type IdleHeld, type NewDecisionCard, type SessionInfo, type StandingState, type StandingWorker } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { AGAIN_MS, TYPINGS, type HerNotes } from '../notes/index.ts';
import { arbitrate, browserHeldAmong, DRIVE_ALL, taskOf } from '../rules/index.ts';
import { RULES } from '../standing-rules/index.ts';
import { DecisionRuns } from './decisions.ts';
import { lastWords, Logs, stopOf } from './log.ts';
import { begunAnew, endsThere, IDLE, readKept, runsLow, verdict, type AskWhy, type Kept, type Question, type Standing, type Verdict } from './rules.ts';
import { END, GO_ON, LEAVE, noteNumber, standingNote, whatNowCard } from './words.ts';

/** The owner's switch on her page: `off`, or on. */
const SWITCH = 'lysica.idle';
/** What an owner types in a terminal is written down this often at most. */
const TYPED_MS = 30_000;
/** What was typed so long ago says no more than that nothing was. */
const TYPED_KEPT_MS = 24 * 3_600_000;
/** For so long an «End it» of theirs waits for what stands in its way. */
const END_MS = 10 * 60_000;
/** A move to another account takes at most so long (as the standing rules count it). */
const MOVING_MS = 2 * 60_000;

/** What this asks of the hub's other parts (bound in rule-ports.ts). */
export interface IdlePorts {
  /** What waits for the owner now, read once for a look at all workers. `named`: a card of Lysica's that names it is open (ADR-042). `answered`: when they last answered a card about one that was not the hub's (ms; 0: never), `but` one by which they chose its end. */
  asked(): { waits(session: string): Standing['waits']; named(session: string): boolean; answered(session: string, but?: 'end'): number };
  coming(session: string): boolean;
  stop(s: SessionInfo): Promise<unknown>;
  ask(card: NewDecisionCard): DecisionCard;
  card(id: string): DecisionCard | null;
  takeBack(id: string, why: string): void;
}

/** The last note: its number, when it went in, and until it is known whether she took it, what it told of and how that stood before. */
interface Note { no: number; at: number; fails: number; typing?: { her: string; note: string; of: Array<{ id: string; was: Kept | null }> } }
function readNote(v: unknown): Note {
  const n = v as Note;
  if (![n?.no, n?.at, n?.fails].every(Number.isFinite) || (n.typing && (typeof n.typing.her !== 'string' || typeof n.typing.note !== 'string' || !Array.isArray(n.typing.of)))) throw new Error('not a note on workers');
  return n;
}
const NONE: Note = { no: 0, at: 0, fails: 0 };
const readMs = (v: unknown): number => { if (!Number.isFinite(v)) throw new Error('not a time'); return v as number; };
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Seen { s: SessionInfo & { state: StandingState }; standing: Standing; kept: Kept; verdict: Verdict }

export class IdleDesk {
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  /** What the owner's own decisions say of how they want it. */
  readonly runs: DecisionRuns;
  /** Since when this hub sees each stand at its stop. */
  private readonly seen = new Map<string, { stop: string; since: number }>();
  /** By the card: since when this hub sees something in the way of their «End it». */
  private readonly inWay = new Map<string, number>();
  /** The look under way: two at once would tell twice. */
  private under: Promise<void> | null = null;
  /** What each worker's log says, read again only as it grew. */
  private readonly log: Logs;
  /** What the last note was refused with, logged once for as long as it is the same. */
  private error: string | null = null;
  /**
   * A card was made, by this hub, so by the one that serves. Where it is hers and names a worker the hub asks about, the hub's question goes in this very step, whatever look
   * is under way (ADR-042): a page is sent its end before hers, and no tap finds both. What goes wrong here the next look mends, and it never fails her card.
   */
  private readonly onEvent = (e: FleetEvent): void => {
    if (e.kind !== 'audit.card.create') return;
    try { this.givesWay(); } catch (err) { console.error(`[fleet-hub] workers that stand still: ${said(err)}`); }
  };
  private readonly onTyped = (id: string): void => {
    // Each key while a question about it is open, and the first after what counts as their latest word: one after their answer takes it back.
    if (this.hub.sessions.get(id)?.role === 'worker' && (Math.abs(this.now() - (this.typed.get(id) ?? 0)) >= TYPED_MS || this.workers.get(id)?.card || (this.typed.get(id) ?? 0) <= (this.workers.get(id)?.word ?? 0))) this.typed.set(id, this.now());
  };

  constructor(private readonly hub: Hub, private readonly port: IdlePorts, private readonly notes: HerNotes, private readonly o: { now?: () => number; tickMs?: number } = {}) {
    this.now = o.now ?? Date.now;
    this.log = new Logs(hub.db);
    this.runs = new DecisionRuns(hub, (id) => port.card(id), this.now);
  }

  private get workers() { return this.hub.db.state('idle.workers', readKept); }
  private get typed() { return this.hub.db.state('idle.typed', readMs); }
  private get last() { return this.hub.db.state('idle.note', readNote); }

  /** This hub has the port. The notes' own queue is served with whoever tells of outside events. */
  serve(): void {
    if (this.timer) return;
    this.inWay.clear(); // while no hub looked nothing was waited for
    this.notes.serve();
    this.timer = setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
    this.hub.bus.on('typed', this.onTyped);
    this.hub.bus.on('event', this.onEvent);
  }

  standby(): void {
    this.notes.standby();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.hub.bus.off('typed', this.onTyped);
    this.hub.bus.off('event', this.onEvent);
  }

  private serving(): boolean { return this.timer !== null && this.notes.serving(); }
  mustServe(): void { if (!this.serving()) throw new HttpError(503, 'this hub is being replaced: try again in a moment'); }

  get on(): boolean { return this.hub.db.setting(SWITCH) !== 'off'; }
  /** The owner's alone: its route says so. */
  switch(on: boolean): void { this.hub.db.setSetting(SWITCH, on ? 'on' : 'off'); }

  /** Looks at every worker, and tells or asks what is due; done when her computer answered. Never throws. */
  tick(): Promise<void> {
    if (!this.serving()) return Promise.resolve();
    return this.under ??= this.look().catch((e) => console.error(`[fleet-hub] workers that stand still: ${said(e)}`)).finally(() => { this.under = null; });
  }

  /** Counts what the owner decided up to now, for a page that asks; only the hub that serves counts. */
  readDecisions(): void { if (this.serving()) this.runs.read(); }

  // ================================================================== who stands still
  /** Everyone that stands still now, each with what is to be done about it. It writes nothing. */
  private standing(): Seen[] {
    const { hub } = this, all = this.workers.all(), now = this.now(), here = new Set<string>(), asked = this.port.asked(), hears = new Set(this.last.get('lysica')?.typing?.of.map((x) => x.id));
    const out = [...hub.sessions.values()].flatMap((s): Seen[] => {
      if (s.role !== 'worker' || !(STANDING_STATES as readonly string[]).includes(s.state)) return [];
      if (!hub.reported.has(s.nodeId) || !hub.nodes.get(s.nodeId)?.online || hub.unread.since(s)) return [];
      const log = this.log.of(s.id), was = all.get(s.id);
      const raw = stopOf(log, s, s.state === 'limited' && hub.pickAccount(s.nodeId) !== null);
      if (!raw) return [];
      // That there is room for one at its limit is told once: it may come and go.
      const stop = [was?.told?.stop, was?.left?.stop].includes(`${raw} room`) ? `${raw} room` : raw;
      here.add(s.id);
      if (this.seen.get(s.id)?.stop !== stop) this.seen.set(s.id, { stop, since: now });
      const words = lastWords(log, this.typed.get(s.id) ?? 0, asked.answered(s.id));
      // A word of the owner's there begins the count anew, and what they had left is theirs to go on with.
      let kept: Kept = was && words.word <= was.word ? was : begunAnew({ ...was, node: s.nodeId }, words.word);
      // The question about it is over, whatever became of it, and she gave it new work: she is told of that again, one round at least. One they left no rule of theirs ends all the same (`staysPut`).
      // The first release did not write since when. One they left there goes by their answer; for the others `settleCards` writes it.
      const over = kept.since !== undefined || (kept.stays === true && kept.silent !== undefined), sent = (kept.stays === true || over) && log.hers > (kept.since ?? kept.word);
      if (sent && over) { const { silent: _silent, told: _told, since: _since, ...rest } = kept; kept = { ...rest, rounds: Math.min(rest.rounds, IDLE.rounds - 1) }; }
      const standing: Standing = {
        state: s.state as StandingState, stop, seen: this.seen.get(s.id)!.since, ownerAt: words.ownerAt, ownerTypes: hub.humanIsActive(s.id),
        waits: asked.waits(s.id), named: asked.named(s.id), coming: this.port.coming(s.id) || hub.telling.has(s.id) || this.moves(s.id),
        tasked: hub.db.tasks.bySession(s.id) !== null || this.endStandsFor(s, log.turn), dismissed: s.state === 'idle' && log.dismissed && !endsThere(kept), sent, hears: hears.has(s.id),
      };
      return [{ s: s as Seen['s'], standing, kept, verdict: verdict(standing, kept, now) }];
    });
    for (const id of this.seen.keys()) if (!here.has(id)) this.seen.delete(id);
    return out;
  }

  /**
   * Whether the news that its task ended, which she is told by itself (tasks/told.ts), stands for the news that it stands still: while Fleet is about to stop it for that, until she
   * was told, and then for as long as she has to take a step. One that Fleet leaves running (the owner wrote in it, or refused its result or its retry) is told of after that as any
   * other, or it would stand there for good. So is one she could not be told the end of, and what it does after a new prompt.
   */
  private endStandsFor(s: SessionInfo, turn: number | null): boolean {
    const { db } = this.hub, id = taskOf(s), task = id === null ? null : db.tasks.get(id);
    if (task?.sessionId !== s.id || task.toldIn === undefined) return false;
    if (db.tasks.owes(task.id)) return true;
    if ((turn ?? 0) >= (db.lastOf(s.id, ['task.solved', 'task.residual'])?.id ?? 0)) return false;
    if (task.toldIn === null) return !db.tasks.givenUp(task.id);
    // By her computer's clock: one that is off makes it sooner, or ten minutes later at most.
    return !this.notes.past(Date.parse(db.event(task.toldIn)?.at ?? '') || 0, IDLE.stepMs);
  }

  private async look(): Promise<void> {
    this.runs.read();
    this.settleNote();
    await this.settleCards();
    if (!this.on || !this.serving()) return;
    const all = this.standing();
    for (const x of all) if (x.verdict.does === 'ask') this.ask(x, x.verdict.why);
    await this.tell(all.filter((x) => x.verdict.does === 'tell'));
  }

  // ================================================================== telling her
  /** Which limit holds the next note back; `account` lets one about permissions through. */
  held(): IdleHeld | null {
    if (!this.on) return 'off';
    const { held } = this.notes.room('workers');
    if (held) return held;
    const her = this.notes.her();
    return her && runsLow(this.hub.accounts.get(her.accountId), this.now()) ? 'account' : null;
  }

  /** Nothing is awaited between the last look and the typing. Written first: a hub that dies meanwhile leaves the note behind, and the next one asks her log. */
  private async tell(due: readonly Seen[]): Promise<void> {
    const her = this.notes.rested();
    if (!her) return;
    const held = this.held(), asks = due.filter((x) => x.s.state === 'awaiting-permission');
    const of = held === 'account' ? asks : due;
    if (!of.length || (held && held !== 'account')) return;
    const n = this.last.get('lysica') ?? NONE;
    if (n.typing) return; // whether she had the last one is not known yet
    if (!this.notes.past(n.at, Math.max(asks.length ? IDLE.permissionSpacingMs : IDLE.spacingMs, n.fails ? AGAIN_MS(n.fails) : 0))) return;
    if (!this.notes.free(her, 'workers')) return;
    const at = this.now(), no = n.no + 1, was = this.workers.all();
    const note = standingNote(of.map((x) => ({ id: x.s.id, state: x.s.state, refused: x.s.state === 'limited' && planRefused(x.s.limitHit?.message), ownerEnds: endsThere(x.kept), chooses: asksToChoose(x.s.pendingPermission) })), no);
    this.hub.db.atomic(() => {
      this.last.set('lysica', { no, at, fails: n.fails, typing: { her: her.id, note, of: of.map((x) => ({ id: x.s.id, was: was.has(x.s.id) ? x.kept : null })) } });
      for (const { s, standing: { stop }, kept } of of) {
        const { left: _over, ...k } = kept, again = k.told?.stop === stop ? k.told.times : 0;
        this.workers.set(s.id, { ...k, told: { stop, at, times: again + 1 }, rounds: k.rounds + (s.state === 'idle' ? 1 : 0) });
      }
    });
    const refused = await this.notes.type(her, 'workers', note, 'workers that stand still');
    if (!this.serving()) return; // the hub that serves now finds out for itself what became of it
    if (refused) {
      this.untold();
      this.last.set('lysica', { ...n, no });
      if (refused.again !== this.error) this.failed(her, refused.again, true);
      this.error = refused.again;
      return;
    }
    this.error = null;
    this.hub.event({ kind: 'lysica.idle.told', actor: 'system', sessionId: her.id, nodeId: her.nodeId, data: { workers: of.length, idle: of.length - asks.length - of.filter((x) => x.s.state === 'limited').length, permissions: asks.length } });
  }

  /** What became of the last note, once she rests: one she never took, or whose turn broke off, told her of nothing, and is no round. */
  private settleNote(): void {
    const n = this.last.get('lysica'), her = this.notes.rested();
    if (!n?.typing || !her) return;
    const became = her.id === n.typing.her ? this.notes.became(her.id, n.typing.note, noteNumber(n.no)) : 'unheard';
    const { typing: _done, ...rest } = n;
    if (became === 'heard') {
      this.last.set('lysica', { ...rest, fails: 0 });
      // From now on she has her time to take a step: her turn on the note may have been a long one.
      for (const { id } of n.typing.of) this.workers.update(id, (k) => (k?.told?.at === n.at ? { ...k, told: { ...k.told, at: this.now() } } : k));
      return;
    }
    // Given up: it counts as told, so that the owner is asked in the end.
    if (n.fails + 1 >= TYPINGS) {
      this.last.set('lysica', { ...rest, fails: 0 });
      return this.failed(her, `typed ${TYPINGS} times: ${became === 'failed' ? 'her turn on it broke off' : 'nothing says she took it'}`, false);
    }
    this.untold();
    this.last.set('lysica', { ...rest, fails: n.fails + 1 });
  }

  /** Puts back how each worker of the last note stood before it, but for what was decided about it since. */
  private untold(): void {
    const n = this.last.get('lysica');
    for (const { id, was } of n?.typing?.of ?? []) {
      this.workers.update(id, (k) => (!k?.told || k.told.at !== n!.at ? k : was === null ? null : { ...k, rounds: Math.min(k.rounds, was.rounds), told: was.told }));
    }
  }

  private failed(s: SessionInfo, error: string, again: boolean): void {
    this.hub.event({ kind: 'lysica.idle.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again } });
  }

  // ================================================================== asking the owner
  private ask({ s, standing: { stop }, kept }: Seen, why: AskWhy): void {
    if ([...this.workers.all().values()].filter((k) => k.card && this.port.card(k.card.id)?.state === 'open').length >= IDLE.cards) return; // once one of those is answered
    let card: DecisionCard;
    try { card = this.port.ask(whatNowCard(s.id, s.name, this.hub.commander(), why)); } catch { return; } // no room for one more question: at the next look
    this.workers.set(s.id, { ...kept, card: { id: card.id, stop } });
    this.hub.event({ kind: 'idle.asked', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { card: card.id, why } });
  }

  /** Each open question of the hub's about a worker that a card of hers names by now is taken back: hers stands (ADR-042). */
  private givesWay(): void {
    const waiting = this.port.asked();
    for (const [id, kept] of this.workers.all()) {
      const card = kept.card && waiting.named(id) ? this.port.card(kept.card.id) : null;
      if (card?.state !== 'open') continue; // one they answered is theirs: what they chose is done
      this.port.takeBack(card.id, 'another card asks you about it');
      this.settle(id, card.id, (rest) => ({ ...rest, since: Date.parse(card.createdAt) })); // as any that is taken back
    }
  }

  /** Does what the owner answered, takes a question back that is over, and forgets those that are gone. */
  private async settleCards(): Promise<void> {
    const { hub } = this;
    this.givesWay(); // hers was made while no hub looked, or as its own could not be taken back
    for (const [id, at] of this.typed.all()) if (Math.abs(this.now() - at) > TYPED_KEPT_MS) {
      // No other record has it: it began the count anew, and that stays so.
      this.workers.update(id, (k) => (k && k.word < at ? begunAnew(k, at) : k));
      this.typed.delete(id);
    }
    for (const id of this.workers.all().keys()) {
      if (!this.serving()) return; // replaced while it ended one: the rest is for the hub that serves now
      let kept = this.workers.get(id); // as it is by now: the one before may have waited for its computer
      if (!kept) continue;
      if (hub.gone(kept.node, id)) {
        if (kept.card) { this.port.takeBack(kept.card.id, 'the session was removed'); this.inWay.delete(kept.card.id); }
        this.workers.delete(id);
        this.typed.delete(id);
        continue;
      }
      const found = hub.sessions.get(id);
      // How it stands now, where that is known: its computer may be away, or tell of it in words this release cannot read.
      const s = found && hub.reported.has(found.nodeId) && !hub.unread.since(found) ? found : null;
      if (kept.ownerEnds) {
        const { ownerEnds: _over, ...rest } = kept, was = kept, word = this.against(id, kept.word);
        // It ended, as they chose, whoever did it; or that is not their latest word any more, which is written down: the card they answered since may be forgotten.
        if (found?.state === 'exited' || !endsThere(kept)) kept = rest; else if (word) kept = begunAnew(rest, word.at);
        if (kept !== was) this.workers.set(id, kept);
      }
      const asked = kept.card ?? this.onceMore(s, kept);
      if (!asked) {
        // Settled by the first release, which did not write when: what she gave it before now is old, and what she gives it from here on is news.
        if (kept.silent !== undefined && kept.since === undefined && !kept.stays) this.workers.update(id, (k) => k && { ...k, since: this.now() });
        continue;
      }
      const card = this.port.card(asked.id), made = Date.parse(card?.createdAt ?? '');
      if (card?.state === 'open') {
        const over = s && this.over(s, asked.stop, made);
        if (!over) continue;
        this.port.takeBack(card.id, over);
      }
      // Taken back, now or by a hub that died before it wrote this: what had it go on was new work, given since they were asked.
      if (card?.state === 'open' || card?.state === 'withdrawn') { this.settle(id, card.id, (rest) => ({ ...rest, since: made })); continue; }
      const answer = card?.answer?.by === 'human' ? card.answer : null, at = Date.parse(answer?.at ?? '') || 0;
      // To end it needs its computer, and while that is away nothing counts as in the way. All else is on this hub's record alone, and waits for nobody.
      const end = asked.end ?? (answer?.option === END ? { at, asked: made } : null);
      if (end) {
        if (!asked.end) this.workers.update(id, (k) => (k?.card?.id === asked.id ? { ...k, card: { ...k.card, end } } : k));
        const word = found?.state === 'exited' ? null : this.against(id, end.at);
        if (word) {
          this.settle(id, asked.id, (rest) => begunAnew(rest, word.at));
          this.notEnded({ sessionId: id, nodeId: kept.node, ...(found ? { accountId: found.accountId } : {}) }, asked.id, word.why);
        } else if (s) await this.end(s, { ...asked, end }); else this.inWay.delete(asked.id);
        continue;
      }
      const stop = (found && stopOf(this.log.of(id), found, false)) ?? asked.stop, since = Date.parse(answer?.at ?? card?.until ?? '') || this.now();
      this.settle(id, asked.id, ({ told, silent: _silent, stays, since: _since, ownerEnds, ...rest }) => {
        // Their answer is their latest word there, also where the clock was set back since the one before: what they typed before it takes nothing from it, and that they chose its end before is over.
        const anew = { ...rest, word: Math.max(rest.word, at), ...(ownerEnds && !answer ? { ownerEnds } : {}) };
        return answer?.option === GO_ON ? { ...anew, rounds: 0 } : { ...anew, ...(told ? { told } : {}), silent: stop, since, ...(stays || answer?.option === LEAVE ? { stays: true as const } : {}) };
      });
    }
  }

  /** Writes what became of the question `card`, if it is still the one on the record: another hub may have settled it while this one waited. */
  private settle(id: string, card: string, next: (rest: Omit<Kept, 'card'>) => Kept): void {
    this.inWay.delete(card);
    this.workers.update(id, (k) => {
      if (k?.card?.id !== card) return k;
      const { card: _over, ...rest } = k;
      return next(rest);
    });
  }

  /**
   * Why there is nothing to decide about it any more, or null: it has ended, or it went on from the stop it was asked about with a word of theirs or
   * hers there since (`asked`, ms); an answer of theirs to another card has nothing go on. One that goes on by itself is still the one they are asked about: it stops again, and would be asked about each time.
   */
  private over(s: SessionInfo, stop: string, asked: number): string | null {
    if (s.state === 'exited') return 'it has ended';
    const log = this.log.of(s.id);
    if (s.state === 'idle' && stopOf(log, s, false) === stop) return null;
    return Math.max(lastWords(log, this.typed.get(s.id) ?? 0, 0).word, log.hers) > asked ? 'it goes on' : null;
  }

  /**
   * «End it», where nothing they said since takes it back (`against`), and no word of theirs or hers had it go on since they were asked: at once where it stands still, at its limit, a permission or a gate too, as they chose its end. What only
   * stands in the way now is waited for a while: that it is at work by itself, or that its computer starts it again. Where it did not end
   * she is told of it anew, and what they chose, so that it is neither taken for ended nor forgotten. The question stays on the record until its outcome is known: a hub that dies meanwhile
   * tries again, and to end one twice does no more than once. While they hold the browser it works in it waits for as long as they do, as every act of the hub's (ADR-040): that would close with it.
   */
  private async end(s: SessionInfo, asked: Question & Required<Pick<Question, 'end'>>): Promise<void> {
    const refs = { sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId }, card = asked.id, answered = asked.end.at;
    // One more round at least is hers: after five the owner would be asked the same at once. Their answer is their latest word there, and stands until the next: by its own
    // time, also where the clock was set back since the word before, or nothing they do there would count as later until the clock is past that one.
    const anew = () => this.settle(s.id, card, ({ told: _told, silent: _silent, stays: _stays, since: _since, ...rest }) => ({ ...rest, word: answered, rounds: Math.min(rest.rounds, IDLE.rounds - 1), ownerEnds: asked }));
    const drop = (why: string) => { anew(); this.notEnded(refs, card, why); };
    // Counted from when this hub first sees it in the way: their answer may be from while its computer was away, or no hub ran.
    const wait = (why: string) => {
      const since = this.inWay.get(card);
      if (since === undefined) this.inWay.set(card, this.now());
      else if (Math.abs(this.now() - since) >= END_MS) drop(why);
    };
    if (s.state === 'exited') return this.settle(s.id, card, (rest) => ({ ...rest, since: answered }));
    const over = this.over(s, asked.stop, asked.end.asked);
    if (over) return drop(over);
    if (browserHeldAmong(s, this.hub.sessions.values())) { this.inWay.delete(card); return; }
    const busy = s.state === 'busy' ? 'it is at work by itself' : s.state === 'spawning' ? 'its computer starts it again' : this.hub.humanIsActive(s.id) ? 'the owner is at work there'
      : this.moves(s.id) ? 'it moves to another account' : this.port.coming(s.id) || this.hub.telling.has(s.id) ? 'something is on its way in' : null;
    if (busy) return wait(busy);
    // Started again with no new work it is idle at its last turn: of that nothing more is said.
    const data = { reason: 'the owner chose to end it on a card', card }, stop = stopOf(this.log.of(s.id), { ...s, state: 'idle' }, false) ?? asked.stop;
    try {
      await this.port.stop(s);
      this.settle(s.id, card, ({ told: _told, stays: _stays, ...rest }) => ({ ...rest, silent: stop, since: answered }));
      this.hub.audit('system', 'kill', refs, data);
    } catch (e) {
      if (e instanceof HttpError && e.unsent) return wait(said(e));
      anew();
      this.hub.audit('system', 'kill', refs, { ...data, failed: said(e) });
    }
  }

  /** An «End it» that was not done. Nothing was sent: no `audit.kill`, which others read as a stop (cuts/, api/marks.ts). */
  private notEnded(refs: { sessionId: string; nodeId: string; accountId?: string }, card: string, why: string): void {
    this.hub.event({ kind: 'idle.not-ended', actor: 'system', ...refs, data: { card, why } });
  }

  /**
   * What of theirs takes an «End it» of `at` back, whatever its computer says: anything they did there since, or their answer since to another card about it, but one that chose its end too.
   * Read anew for each, not once a look: a look waits for computers, and they may answer meanwhile.
   */
  private against(id: string, at: number): { at: number; why: string } | null {
    const there = lastWords(this.log.of(id), this.typed.get(id) ?? 0, 0).word, answered = this.port.asked().answered(id, 'end'), word = Math.max(there, answered);
    return word <= at ? null : { at: word, why: answered > there ? 'the owner answered a card about it after that' : 'the owner wrote there after that' };
  }

  /** An «End it» that was not done in time, where the worker then came to a gate, of which she is never told: the question it is once more, or undefined. */
  private onceMore(s: SessionInfo | null, { ownerEnds: q, ...kept }: Kept): Question | undefined {
    if (s?.state !== 'gate' || !q?.end || q.end.last || this.over(s, q.stop, q.end.asked)) return undefined;
    const card = { ...q, end: { ...q.end, last: true as const } };
    this.workers.set(s.id, { ...kept, card });
    return card;
  }

  /** Whether it is on its way to another account: a move by hand reads as idle until it runs there. */
  private moves(id: string): boolean { return this.hub.rotation.moving(id) || Math.abs(this.now() - this.log.of(id).moved) < MOVING_MS; }

  /** Whether the owner chose to leave it where it stands, and wrote nothing there since. */
  staysPut(id: string): boolean {
    const k = this.workers.get(id);
    return k?.stays === true && lastWords(this.log.of(id), this.typed.get(id) ?? 0, 0).word <= k.word;
  }

  // ================================================================== what she reads, and the step the hub cannot see
  brief(standing = this.standing().length): IdleBrief {
    const held = this.held(), { hour, day } = this.notes.room('workers');
    return { standing, ...(held ? { held } : {}), notes: { hour, day } };
  }

  list(): StandingWorker[] {
    const { hub } = this, driveAll = hub.db.setting(DRIVE_ALL) === 'true', used = new Map(hub.resources.latest().flatMap((n) => n.sessions.map((x) => [x.sessionId, x.cpuPct])));
    return this.standing().map(({ s, standing, kept, verdict: v }) => {
      const chosen = endsThere(kept), can = (op: 'prompt' | 'act') => arbitrate('supervisor', s, false, op, driveAll).verdict === 'ok', cpu = used.get(s.id) ?? null, by = this.log.of(s.id).startedBy;
      return {
        session: s.id, state: s.state, since: new Date(Date.parse(s.stateAt ?? '') || standing.seen).toISOString(), runs: cpu === null ? null : cpu > RULES.quietCpuPct,
        startedBy: by, may: { prompt: can('prompt') ? 'send' : 'suggest', act: can('act'), end: can('act') && (by === 'supervisor' || chosen) }, ...(chosen ? { ownerEnds: true as const } : {}), roundsLeft: Math.max(0, IDLE.rounds - kept.rounds), ...(v.does === 'nothing' ? { quiet: v.why } : {}),
      };
    });
  }

  /** «Leave it»: she is told of it again once that time is over, or it stands still anew. */
  leave(id: string, hours: unknown, reason: unknown, by: Actor): { session: string; until: string } {
    this.mustServe();
    const { min, max } = LEAVE_HOURS;
    if (typeof hours !== 'number' || !(hours >= min && hours <= max)) throw new HttpError(400, `hours is from ${min} to ${max}`);
    if (!(LEAVE_REASONS as readonly unknown[]).includes(reason)) throw new HttpError(400, `reason is one of ${LEAVE_REASONS.join(', ')}`);
    const s = this.hub.sessions.get(id);
    if (!s) throw new HttpError(404, 'no such session');
    const x = this.standing().find((w) => w.s.id === id);
    if (!x) throw new HttpError(409, 'it does not stand still: there is nothing to leave');
    const { told: _told, ...kept } = x.kept, until = this.now() + hours * 3_600_000;
    this.workers.set(id, { ...kept, left: { stop: x.standing.stop, until } });
    this.hub.audit(by, 'idle.leave', { sessionId: id, nodeId: s.nodeId, accountId: s.accountId }, { hours, reason });
    return { session: id, until: new Date(until).toISOString() };
  }
}
