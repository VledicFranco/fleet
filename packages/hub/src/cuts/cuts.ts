// Has a session go on whose work a restart of its computer cut (ADR-035). Its computer says so as it resumes it (`session.resumed`
// with `cut`), on the hub's log; rules.ts says whether it goes on, the owner is asked, or it is left. What has it go on is typed by
// the path a rotation's resume prompt takes (fleet/rotation.ts: once the session is idle again, for 3 minutes at most, over a release of the
// hub too), as a note of Fleet's own, which goes into an empty prompt box alone (fleet/note.ts). What was decided is on the hub's file
// (ADR-016) and what became of it is read off the session's own log, so a hub that takes over goes on from there. It acts
// only between `serve` and `standby` (api/feature.ts): two hubs of a release never both have it go on.
import { promptWords, type FleetEvent } from '@fleet/protocol';
import type { CardDesk } from '../cards/index.ts';
import { typeNote, type Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import { AGAIN_MS, ASKED_AT_ONCE, cutIn, verdict, type CutWork, type LeftWhy } from './rules.ts';
import { askedWhy, GO, goOnCard, goOnNote, leftWhy, notInWhy } from './words.ts';

/** The last event of the log that was looked at: a cut that a hub on trial, or one going away, wrote down is found by the hub that serves. */
const SEEN = 'cuts.seen';
const RESUMED = 'session.resumed';
const PROMPT = ['hook.UserPromptSubmit'];
const STOPS = ['audit.kill'], TASK_ENDS = ['task.solved', 'task.residual', 'task.canceled'], EXITS = ['session.exited'];
/** What says, live, that a session has something else to do, or nothing any more. */
const TELLING = new Set([...PROMPT, ...STOPS, ...TASK_ENDS, ...EXITS]);
/** What its computer refused, with nothing typed (words stand in its prompt box, say), is offered again this soon. */
const REFUSED_MS = 2_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A session's last cut: the event that told of it, and when it came back. `going`: what has it go on waits to be typed. `asked`: the
 * owner is asked, or said to leave it. `over`: nothing more to do; kept for as long as another cut would be one too many.
 */
interface Kept { event: number; at: string; nodeId: string; cut: CutWork['cut']; phase: 'going' | 'asked' | 'over'; card?: string }
function readKept(v: unknown): Kept {
  const { event, at, nodeId, cut, phase, card } = v as Kept;
  if (!Number.isSafeInteger(event) || typeof at !== 'string' || typeof nodeId !== 'string' || !['turn', 'question'].includes(cut) || !['going', 'asked', 'over'].includes(phase)) throw new Error('not a cut');
  return { event, at, nodeId, cut, phase, ...(typeof card === 'string' ? { card } : {}) };
}

/** The prompt holds every word of the note for this cut (its opening anybody can type). */
const tookNote = (k: Kept, prompt: string): boolean => promptWords(prompt).includes(promptWords(goOnNote(k.cut)));

export interface CutsOptions { tickMs?: number }

export class Cuts {
  private readonly state: FeatureState<Kept>;
  private timer: NodeJS.Timeout | null = null;
  /** Sessions a loop of this hub has go on, and those of them whose note is being typed right now. */
  private readonly going = new Set<string>();
  private readonly typing = new Set<string>();
  private readonly onEvent = (e: FleetEvent): void => {
    if (e.kind === RESUMED) this.tick();
    else if (e.sessionId && TELLING.has(e.kind)) this.safely(() => { const k = this.state.get(e.sessionId!); if (k && this.serving()) this.look(e.sessionId!, k); });
  };

  constructor(private readonly hub: Hub, private readonly cards: Pick<CardDesk, 'ask' | 'get' | 'open' | 'takeBack'>, private readonly o: CutsOptions = {}) { this.state = hub.db.state('cuts', readKept); }

  /** This hub has the port: it takes up what the hub before it left, and listens. */
  serve(): void {
    if (this.timer) return;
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
    return k !== null && k.phase !== 'over' && s !== undefined && s.state !== 'exited';
  }

  /** Looks at every cut the log got since the last one, and at how those not over yet stand. Never throws. */
  tick(): void {
    if (!this.serving()) return;
    this.safely(() => {
      const { db } = this.hub;
      for (const e of db.eventsAfter(RESUMED, Number(db.setting(SEEN) ?? 0))) {
        this.safely(() => this.came(e));
        db.setSetting(SEEN, String(e.id));
      }
      for (const [id, k] of this.state.all()) this.look(id, k);
    });
  }

  private serving(): boolean { return this.timer !== null && !this.hub.handingOver; }
  private safely(f: () => void): void { try { f(); } catch (e) { console.error(`[fleet-hub] work a restart cut: ${said(e)}`); } }

  /** Its computer resumed a session, and says what of its work was cut. */
  private came(e: FleetEvent): void {
    const { hub } = this, work = cutIn(e), id = e.sessionId;
    const s = id ? hub.sessions.get(id) : undefined;
    // A computer speaks for its own sessions alone, and those Fleet starts for itself (a login, a reader) have no work to go on with.
    if (!work || !s || s.nodeId !== e.nodeId || (s.role !== 'worker' && s.role !== 'supervisor')) return;
    const was = this.state.get(s.id);
    if (was && (was.event === e.id || was.at === e.at)) return; // told twice: a computer that was killed sends again what it did not know was heard
    if (was) this.drop(s.id, was, 'its computer restarted again');
    const k: Kept = { event: e.id, at: e.at, nodeId: s.nodeId, cut: work.cut, phase: 'over' };
    const v = verdict({
      ...work, at: Date.parse(e.at), before: was ? Date.parse(was.at) : null, now: Date.now(),
      prompted: this.promptedSince(s.id, k) !== null, over: this.overSince(s.id, k), types: hub.cfg.rotateResumePrompt !== '',
    });
    if (v.does === 'leaves') return this.left(s.id, k, v.why);
    if (v.does === 'asks') return this.ask(s.id, k, askedWhy(v.why), v.why === 'twice');
    this.state.set(s.id, { ...k, phase: 'going' });
    hub.rotation.queueCut(s.id, goOnNote(k.cut));
  }

  /** How a cut stands now, by the session's log: something else may have decided it. */
  private look(id: string, k: Kept): void {
    const { hub } = this;
    if (hub.gone(k.nodeId, id)) { this.drop(id, k, 'the session was removed'); this.state.delete(id); return; }
    if (k.phase === 'over') { if (Math.abs(Date.now() - Date.parse(k.at)) > AGAIN_MS) this.state.delete(id); return; }
    const over = this.overSince(id, k), prompt = this.typing.has(id) ? null : this.promptedSince(id, k);
    if (over) { this.drop(id, k, leftWhy(over)); this.left(id, k, over); return; }
    if (k.phase === 'going') {
      if (prompt) this.took(id, k, prompt); else void this.goOn(id, k);
    } else if (prompt) {
      const answer = k.card && prompt.includes(k.card) ? this.answerOf(k.card) : undefined;
      if (answer === GO || tookNote(k, prompt)) { this.drop(id, k, 'the session goes on'); this.went(id, k); } // its note was taken after all, and late
      else if (answer === undefined) { this.drop(id, k, 'the session was given something to do'); this.left(id, k, 'prompted'); }
      // Else it was told to leave it there, or that nobody answered: so it stays.
    }
  }

  /** Waits for the session and has the note typed, again while its computer refuses it with nothing typed; then says what came of it. Never throws. */
  private async goOn(id: string, k: Kept): Promise<void> {
    if (this.going.has(id)) return;
    this.going.add(id);
    const { hub } = this;
    const mine = (): boolean => { const now = this.state.get(id); return now?.event === k.event && now.phase === 'going'; };
    try {
      for (;;) {
        const r = await hub.rotation.sendCut(id, async (s, p) => {
          this.typing.add(id);
          try { return { ...(await typeNote(hub, s, p.text, 'work a restart cut')), ...p }; } finally { this.typing.delete(id); }
        });
        if (r === null || !this.serving()) return; // the hub that serves now finds out for itself
        if (!mine()) { // it was decided meanwhile; what the log said while the note was being typed was not looked at
          const now = this.state.get(id);
          if (now) this.look(id, now);
          return;
        }
        if (r === 'gone' && hub.hasPendingResume(id)) return this.left(id, k, 'rotated');
        if (typeof r === 'object' && r.how === 'taken') return this.went(id, k);
        if (typeof r === 'object' && r.how === 'no' && Date.now() < r.until) {
          hub.rotation.queueCut(id, r.text, r.until);
          await sleep(REFUSED_MS);
          continue;
        }
        const prompt = this.promptedSince(id, k);
        if (prompt) return this.took(id, k, prompt);
        const how = r === 'late' ? r : typeof r === 'object' && r.how === 'no' ? 'refused' : 'unsure';
        return this.ask(id, k, notInWhy(how, hub.sessions.get(id)), false, typeof r === 'object' ? r.error : undefined);
      }
    } catch (e) {
      console.error(`[fleet-hub] work a restart cut, session ${id}: ${said(e)}`);
    } finally {
      this.going.delete(id);
    }
  }

  // ================================================================== the session's log
  /** The newest prompt it took since it came back, or null. */
  private promptedSince(id: string, k: Kept): string | null {
    const p = this.hub.db.lastOf(id, PROMPT);
    return p && p.id > k.event ? String(p.data.prompt ?? '') : null;
  }

  /** What ended its work since its last prompt: somebody's stop, also one that did not go through (its computer was going away), its task's end, or, since it came back, its own. */
  private overSince(id: string, k: Kept): 'stopped' | 'task' | 'ended' | null {
    const { db } = this.hub, prompt = db.lastOf(id, PROMPT)?.id ?? 0;
    const after = (kinds: string[], since: number): boolean => (db.lastOf(id, kinds)?.id ?? 0) > since;
    return after(STOPS, prompt) ? 'stopped' : after(TASK_ENDS, prompt) ? 'task' : after(EXITS, Math.max(prompt, k.event)) ? 'ended' : null;
  }

  /** The option the owner chose on a card; null: none, or the card is kept no more. */
  private answerOf(card: string): string | null { try { return this.cards.get(card).answer?.option ?? null; } catch { return null; } }

  // ================================================================== what came of it
  private took(id: string, k: Kept, prompt: string): void {
    this.hub.rotation.queueCut(id, null);
    if (tookNote(k, prompt)) this.went(id, k); else this.left(id, k, 'prompted');
  }

  private went(id: string, k: Kept): void { this.settle(id, k, 'cut.resumed', {}); }
  private left(id: string, k: Kept, why: LeftWhy): void { this.settle(id, k, 'cut.left', { why: leftWhy(why), ...(why === 'fresh' ? { fresh: true } : {}) }); }

  /** `error`: what its computer said, for the log. */
  private ask(id: string, k: Kept, why: string, twice: boolean, error?: string): void {
    const name = this.hub.sessions.get(id)?.name ?? 'A session';
    let card: string;
    try {
      if (this.cards.open().filter((c) => c.by === 'system').length >= ASKED_AT_ONCE) throw new Error(`${ASKED_AT_ONCE} sessions whose work was cut wait for you already`);
      card = this.cards.ask(goOnCard(name, k.cut, why, twice), 'system', id).id;
    } catch (e) {
      return this.settle(id, k, 'cut.left', { why: `${why} You could not be asked: ${said(e)}`, unasked: true, ...(error ? { error } : {}) });
    }
    this.state.set(id, { ...k, phase: 'asked', card });
    this.log(id, k, 'cut.asked', { why, card, ...(twice ? { twice } : {}), ...(error ? { error } : {}) });
  }

  private settle(id: string, k: Kept, kind: string, data: Record<string, unknown>): void {
    this.state.set(id, { ...k, phase: 'over' });
    this.log(id, k, kind, data);
  }

  private log(id: string, k: Kept, kind: string, data: Record<string, unknown>): void {
    this.hub.event({ kind, actor: 'system', sessionId: id, nodeId: k.nodeId, data: { cut: k.cut, ...data } });
  }

  /** What waited for this cut waits no more: its note, its card. */
  private drop(id: string, k: Kept, why: string): void {
    this.hub.rotation.queueCut(id, null);
    if (k.phase === 'asked' && k.card) this.cards.takeBack(k.card, why);
  }
}
