// What becomes of a task's worker (A-24): which session it is, whether the owner wrote in it, and its stop once Fleet
// ended the task (which ends stop it: rules/tasks.ts). The stop is owed on the task's record until the session has
// ended, so a computer that was away, a stop that failed and a hub that restarted each get it asked again, and only the
// hub its computer reports to can ask. Where the owner wrote, or nobody noted whether they did, the session is theirs and
// nothing is owed any more. Nothing here throws into the hub.
import type { SessionInfo, TaskInfo, TaskStatus } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { browserHeldAmong, sameFolder, TASK_LIMITS } from '../rules/index.ts';
import type { OwedStop, TaskStore } from '../store/index.ts';

/**
 * How long a computer has to answer a stop, and how long after one the next is asked: at the second tick (5 s each, and a timer
 * can ring a few ms early), so that a stop that failed twice is still done within 30 s.
 */
const STOP_MS = 9_500;

/** Why Fleet stopped a worker, as the owner reads it on the timeline. */
const ENDED: Partial<Record<TaskStatus, string>> = { solved: 'its task is solved', residual: 'its task ended unsolved', canceled: 'its task was canceled' };

/**
 * The stop this hub last asked for: when (or when somebody else's came after it, `stoppedByHand`), what it last heard against one,
 * whether its computer said it is done, whether one it said that of was not, and how often this hub wrote down whether Fleet's may end it.
 */
interface Ask { at: number; why: string | null; done: boolean; vain: boolean; noted: number }
const FIRST: Ask = { at: 0, why: null, done: false, vain: false, noted: 0 };

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class TaskWorkers {
  /** By task, until its stop is settled. */
  private readonly asks = new Map<number, Ask>();

  constructor(private readonly hub: Hub, private readonly store: TaskStore, private readonly now: () => number, private readonly log: (line: string) => void) {}

  /**
   * The worker running under the task's name in its folder, if there is one: that of a start whose answer was lost. Only
   * the hub may give a session a `task-` name, so the name is the hub's word.
   */
  running(t: TaskInfo): SessionInfo | undefined {
    const os = this.hub.nodes.get(t.nodeId)?.os;
    return [...this.hub.sessions.values()].find((s) => s.nodeId === t.nodeId && s.name === `task-${t.id}` && s.role === 'worker' && s.grant === 'observe' && s.state !== 'exited' && sameFolder(s.cwd, t.cwd, os));
  }

  /** The owner wrote in this session (keys in its terminal, a prompt of theirs): a task's worker then stays when the task ends. */
  ownerWrote(sessionId: string): void { this.noted(sessionId, 'the owner wrote in its worker', (id) => { this.store.ownerWrote(id, sessionId); }); }

  /**
   * This session's first prompt never went in, as its computer says, which gives it up with the run it was for, or once its time is over. It cannot
   * tell whether the task it is from was canceled: where that is still at work, its worker is told it again (prompts.ts `tell`).
   */
  untold(sessionId: string): void { this.noted(sessionId, 'its worker was never told it', (id) => { this.store.briefUntold(id, sessionId); }); }

  /** Writes this down on the task whose worker the session is, by its name, if it is one's. */
  private noted(sessionId: string, what: string, write: (id: number) => void): void {
    const s = this.hub.sessions.get(sessionId);
    const task = s?.role === 'worker' ? /^task-([1-9]\d*)$/.exec(s.name ?? '')?.[1] : undefined;
    if (!task) return;
    try { write(Number(task)); } catch (e) { this.log(`task ${task}: it could not be written down that ${what} (${said(e)})`); }
  }

  /**
   * This session ended, as its computer says: a stop owed of it is settled now, not at the next tick, as the owner may have it running
   * again by then. A hub handing over leaves that to the next one, as its ticks do. `at`: when its computer wrote that down. One it kept
   * while it was away, and has the session running since, is not the end of what runs now (both times are that computer's clock), whether
   * or not this hub can read what it told of the session since. In doubt nothing is settled here: the next tick sees whether it runs.
   */
  ended(sessionId: string, nodeId: string, at?: string): void {
    if (this.hub.handingOver) return;
    const runsSince = (s?: Partial<SessionInfo>) => s !== undefined && s.state !== 'exited' && !(Date.parse(s.updatedAt ?? '') <= Date.parse(at ?? ''));
    if (at && (runsSince(this.hub.sessions.get(sessionId)) || runsSince(this.hub.unread.told(sessionId)))) return;
    this.owing(sessionId, (t) => { if (t.nodeId === nodeId) this.hasEnded(t, sessionId); });
  }

  /**
   * The owner or Lysica has this session stopped: if it ends, that is told as theirs alone. Fleet asks for no stop while theirs is under way.
   * What it gives is to be called where theirs did nothing (its computer never got it, or refused it): what was written of Fleet's own
   * stands again, unless more was written of it since.
   */
  stoppedByHand(sessionId: string): () => void {
    let undo = () => {};
    this.owing(sessionId, (t) => {
      const a = this.asked(t);
      this.note(t, a, sessionId, false);
      a.at = this.now();
      const mine = a.noted;
      if (t.asked) undo = () => { this.owing(sessionId, () => { if (a.noted === mine) this.note(t, a, sessionId, true); }); };
    });
    return undo;
  }

  private asked(t: OwedStop): Ask {
    const a = this.asks.get(t.id) ?? { ...FIRST };
    this.asks.set(t.id, a);
    return a;
  }

  /** Writes down whether the last stop Fleet asked for may be what ends the session. */
  private note(t: OwedStop, a: Ask, sessionId: string, may: boolean): void { a.noted++; this.store.stopAsked(t.id, sessionId, may); }

  /** Does this with the task that owes a stop of the session, if one does. */
  private owing(sessionId: string, act: (t: OwedStop) => void): void {
    try {
      const t = this.store.owed().find((x) => x.sessionId === sessionId);
      if (t) act(t);
    } catch (e) { this.log(`the stop of ${sessionId}: ${said(e)}`); }
  }

  /** Asks for every stop still owed whose computer can be asked now, and settles those that are over. */
  stopOwed(): void {
    for (const t of this.store.owed()) {
      try { this.settle(t); } catch (e) { this.log(`task ${t.id}: ${said(e)}`); }
    }
  }

  private settle(t: OwedStop): void {
    const id = t.sessionId ?? this.running(t)?.id ?? null;
    const last = this.asks.get(t.id);
    const recent = last !== undefined && this.now() - last.at < STOP_MS;
    const told = Boolean(this.hub.nodes.get(t.nodeId)?.online) && this.hub.reported.has(t.nodeId); // what runs there is known
    if (told && id !== null && !this.runs(id)) { this.hasEnded(t, id); return; }
    if (recent) return; // a stop is under way that may still end it, theirs or not
    if (this.theirs(t, id)) { this.over(t, id, false); return; }
    if (!told) return;
    // The owner holds its browser (ADR-040): the stop would end it under their hand. It is asked for once they let go (the next look).
    if (id !== null && browserHeldAmong(this.hub.sessions.get(id), this.hub.sessions.values())) return;
    // It ended before a worker of it was known. One that a start with a lost answer left shows within a lease, as while the task ran.
    if (id !== null) this.ask(t, id);
    else if (this.now() - Date.parse(t.finishedAt ?? t.updatedAt) >= TASK_LIMITS.leaseMs) this.over(t, id, false);
  }

  /** Where the owner wrote, or nobody noted whether they did. */
  private theirs(t: OwedStop, id: string | null): boolean { return t.ownerWrote === null || t.ownerWrote === id; }

  /**
   * It ended: by Fleet, where a stop that may have done it was asked for. Where the owner wrote meanwhile, only by the first one: after
   * one that did nothing it was theirs, and they closed it.
   */
  private hasEnded(t: OwedStop, id: string): void { this.over(t, id, t.asked && (!this.theirs(t, id) || this.asks.get(t.id)?.why === null)); }

  /** Has its computer stop the session. The answer can be there before the session's own end: that is then told by itself, or shows at a later tick. */
  private ask(t: OwedStop, id: string): void {
    const a = this.asked(t);
    if (a.done) { a.vain = true; this.failed(t, id, 'its computer says it stopped, and it still runs'); }
    Object.assign(a, { at: this.now(), done: false });
    this.note(t, a, id, !a.vain);
    this.hub.rpc(t.nodeId, 'session.kill', { sessionId: id }, STOP_MS).then(() => {
      a.done = true;
      if (!this.runs(id)) this.ended(id, t.nodeId);
    }, (e: unknown) => {
      if (e instanceof HttpError && e.unsent) this.note(t, a, id, false); // its computer refused or was not asked; without an answer it may have done it
      this.failed(t, id, said(e));
    }).catch((e: unknown) => this.log(`task ${t.id}: ${said(e)}`)); // the store went away (shutting down)
  }

  /** Whether the session runs, as its computer last told; one this hub cannot read runs unless its state reads as ended. */
  private runs(id: string): boolean {
    const s = this.hub.sessions.get(id);
    return s ? s.state !== 'exited' : this.hub.unread.running().some((x) => x.id === id);
  }

  /** No stop is owed any more: the worker has ended (`ours`: by Fleet's stop, which is then written down as its act), or it stays. */
  private over(t: OwedStop, sessionId: string | null, ours: boolean): void {
    this.asks.delete(t.id);
    if (this.store.stopSettled(t.id) && ours) this.audit(t, sessionId, { reason: ENDED[t.status] ?? t.status });
  }

  /** A stop that did nothing stays owed. The timeline says so once, the log each time the reason is another. */
  private failed(t: OwedStop, sessionId: string, why: string): void {
    const a = this.asks.get(t.id);
    if (!a || a.why === why) return;
    if (a.why === null) this.audit(t, sessionId, { failed: why });
    a.why = why;
    this.log(`task ${t.id}: its worker is not stopped yet (${why}); it is asked again until it ends`);
  }

  private audit(t: OwedStop, sessionId: string | null, what: { reason: string } | { failed: string }): void {
    this.hub.audit('system', 'kill', { sessionId, nodeId: t.nodeId, accountId: (sessionId && this.hub.sessions.get(sessionId)?.accountId) || t.accountId }, { task: t.id, ...what });
  }
}

/**
 * The one way a session is stopped for somebody: by hand, the owner's or Lysica's (api/sessions.ts), or under a rule of the owner's (standing-rules/).
 * What becomes of a task's worker is settled first, as its end is told before the answer. Whose act it was the caller logs.
 */
export async function stopSession(hub: Hub, workers: Pick<TaskWorkers, 'stoppedByHand'> | undefined, s: Pick<SessionInfo, 'id' | 'nodeId'>): Promise<{ ok: true }> {
  const didNothing = workers?.stoppedByHand(s.id);
  try { return await hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id }); } catch (e) {
    if (e instanceof HttpError && e.unsent) didNothing?.();
    throw e;
  }
}
