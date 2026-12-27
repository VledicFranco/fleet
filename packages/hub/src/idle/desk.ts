// Sees that no worker stands still in vain (ADR-038): it looks at the hub's own sessions, tells Lysica of those that wait for a decision in
// one note (notes/, the queue and the limit she has for every such note), and asks the owner where telling her brought nothing. What it
// keeps is on the hub's file (ADR-016): how often she was told of each, what was left, which question waits. So a restart or a release
// begins no count anew. It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import { LEAVE_HOURS, LEAVE_REASONS, STANDING_STATES, type Actor, type DecisionCard, type IdleBrief, type IdleHeld, type NewDecisionCard, type SessionInfo, type StandingState, type StandingWorker } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { AGAIN_MS, TYPINGS, type HerNotes } from '../notes/index.ts';
import { arbitrate, DRIVE_ALL } from '../rules/index.ts';
import { RULES } from '../standing-rules/index.ts';
import { DecisionRuns } from './decisions.ts';
import { lastWords, Logs, stopOf } from './log.ts';
import { IDLE, readKept, runsLow, verdict, type AskWhy, type Kept, type Standing, type Verdict } from './rules.ts';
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
  /** What waits for the owner now, read once for a look at all workers. `answered`: when they last answered a card about one that was not the hub's (ms; 0: never). */
  asked(): { waits(session: string): Standing['waits']; answered(session: string): number };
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
  /** The look under way: two at once would tell twice. */
  private under: Promise<void> | null = null;
  /** What each worker's log says, read again only as it grew. */
  private readonly log: Logs;
  /** What the last note was refused with, logged once for as long as it is the same. */
  private error: string | null = null;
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
    this.notes.serve();
    this.timer = setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
    this.hub.bus.on('typed', this.onTyped);
  }

  standby(): void {
    this.notes.standby();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.hub.bus.off('typed', this.onTyped);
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
      let kept: Kept = was && words.word <= was.word ? was : { node: s.nodeId, rounds: 0, word: words.word, ...(was?.card ? { card: was.card } : {}) };
      // Left there, and since then she gave it new work: she is told of that again, one round at least. No rule of theirs ends it all the same (`staysPut`).
      const sent = kept.stays === true && log.hers > kept.word;
      if (sent && kept.silent !== undefined) { const { silent: _silent, told: _told, ...rest } = kept; kept = { ...rest, rounds: Math.min(rest.rounds, IDLE.rounds - 1) }; }
      const standing: Standing = {
        state: s.state as StandingState, stop, seen: this.seen.get(s.id)!.since, ownerAt: words.ownerAt, ownerTypes: hub.humanIsActive(s.id),
        waits: asked.waits(s.id), coming: this.port.coming(s.id) || hub.telling.has(s.id) || this.moves(s.id),
        tasked: hub.db.tasks.bySession(s.id) !== null, dismissed: s.state === 'idle' && log.dismissed, sent, hears: hears.has(s.id),
      };
      return [{ s: s as Seen['s'], standing, kept, verdict: verdict(standing, kept, now) }];
    });
    for (const id of this.seen.keys()) if (!here.has(id)) this.seen.delete(id);
    return out;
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
    const note = standingNote(of.map((x) => ({ id: x.s.id, state: x.s.state })), no);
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
    if ([...this.workers.all().values()].filter((k) => k.card).length >= IDLE.cards) return; // once one of those is answered
    let card: DecisionCard;
    try { card = this.port.ask(whatNowCard(s.id, s.name, this.hub.commander(), why)); } catch { return; } // no room for one more question: at the next look
    this.workers.set(s.id, { ...kept, card: { id: card.id, stop } });
    this.hub.event({ kind: 'idle.asked', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { card: card.id, why } });
  }

  /** Does what the owner answered, takes a question back whose worker went on, and forgets those that are gone. */
  private async settleCards(): Promise<void> {
    const { hub } = this;
    for (const [id, at] of this.typed.all()) if (Math.abs(this.now() - at) > TYPED_KEPT_MS) {
      // No other record has it: it began the count anew, and that stays so.
      this.workers.update(id, (k) => (k && k.word < at ? { node: k.node, rounds: 0, word: at, ...(k.card ? { card: k.card } : {}) } : k));
      this.typed.delete(id);
    }
    for (const [id, k] of this.workers.all()) {
      if (hub.gone(k.node, id)) {
        if (k.card) this.port.takeBack(k.card.id, 'the session was removed');
        this.workers.delete(id);
        this.typed.delete(id);
        continue;
      }
      const s = hub.sessions.get(id);
      if (!k.card || !s || !hub.reported.has(s.nodeId)) continue;
      const { card: asked, ...rest } = k, card = this.port.card(asked.id);
      if (hub.unread.since(s)) continue; // what it stands at now is not known
      // Anything but the very stop that was asked about: the question is over, whatever the answer was.
      const over = s.state === 'exited' ? 'it has ended' : s.state !== 'idle' || stopOf(this.log.of(id), s, false) !== asked.stop ? 'it goes on' : null;
      if (over && card?.state === 'open') { this.port.takeBack(asked.id, over); this.workers.set(id, rest); continue; }
      if (card?.state === 'open') continue;
      const answer = card?.answer?.by === 'human' ? card.answer : null, at = Date.parse(answer?.at ?? '') || 0;
      if (answer?.option === END) { await this.end(s, k, at, over); continue; }
      const { told: _told, silent: _silent, stays: _stays, ...anew } = rest;
      // Their answer is their latest word there: what they typed before it takes nothing from it.
      // Where nobody answered, what she had it do after they left it is dealt with too, or they would be asked again each time that question ends.
      const word = Math.max(rest.word, at, !answer && this.staysPut(id) ? this.log.of(id).hers : 0);
      if (answer?.option === GO_ON) this.workers.set(id, { ...anew, rounds: 0, word });
      else this.workers.set(id, { ...rest, word, silent: asked.stop, ...(answer?.option === LEAVE ? { stays: true as const } : {}) });
    }
  }

  /**
   * «End it», about the stop the owner read of (`over`: it is over). What only stands in the way now is waited for a while; a word of theirs after
   * that answer counts more than it. Where it did not end she is told of it anew, so that nobody takes it for ended. The card stays on the record until
   * its outcome is known: a hub that dies meanwhile tries again, and to end one twice does no more than once.
   */
  private async end(s: SessionInfo, k: Kept, answered: number, over: string | null): Promise<void> {
    const { card, told: _told, silent: _silent, stays: _stays, ...rest } = k, refs = { sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId };
    // One more round at least is hers: after five the owner would be asked the same at once.
    const anew = () => this.workers.set(s.id, { ...rest, rounds: Math.min(rest.rounds, IDLE.rounds - 1) });
    // Nothing was sent: no `audit.kill`, which others read as a stop (cuts/, api/marks.ts).
    const drop = (why: string) => { anew(); this.hub.event({ kind: 'idle.not-ended', actor: 'system', ...refs, data: { card: card!.id, why } }); };
    const wait = (why: string) => { if (Math.abs(this.now() - answered) >= END_MS) drop(why); };
    if (s.state === 'exited') { this.workers.set(s.id, rest); return; }
    if (over) return drop(over);
    if (lastWords(this.log.of(s.id), this.typed.get(s.id) ?? 0, 0).word > answered) return drop('the owner wrote there after that');
    const busy = this.hub.humanIsActive(s.id) ? 'the owner is at work there' : this.moves(s.id) ? 'it moves to another account' : this.port.coming(s.id) || this.hub.telling.has(s.id) ? 'something is on its way in' : null;
    if (busy) return wait(busy);
    const data = { reason: 'the owner chose to end it on a card', card: card!.id };
    try {
      await this.port.stop(s);
      this.workers.set(s.id, { ...rest, silent: card!.stop });
      this.hub.audit('system', 'kill', refs, data);
    } catch (e) {
      if (e instanceof HttpError && e.unsent) return wait(said(e));
      anew();
      this.hub.audit('system', 'kill', refs, { ...data, failed: said(e) });
    }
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
      const can = (op: 'prompt' | 'act') => arbitrate('supervisor', s, false, op, driveAll).verdict === 'ok', cpu = used.get(s.id) ?? null;
      return {
        session: s.id, state: s.state, since: new Date(Date.parse(s.stateAt ?? '') || standing.seen).toISOString(), runs: cpu === null ? null : cpu > RULES.quietCpuPct,
        may: { prompt: can('prompt') ? 'send' : 'suggest', act: can('act') }, roundsLeft: Math.max(0, IDLE.rounds - kept.rounds), ...(v.does === 'nothing' ? { quiet: v.why } : {}),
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
