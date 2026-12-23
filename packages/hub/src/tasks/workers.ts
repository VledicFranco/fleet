// What becomes of a task's worker (A-24): which session it is, whether the owner wrote in it, and its stop once Fleet
// ended the task (which ends stop it: rules/tasks.ts). The stop is owed on the task's record until the session has
// ended, so a computer that was away, a stop that failed and a hub that restarted each get it asked again, and only the
// hub its computer reports to can ask. Where the owner wrote, the session is theirs and nothing is owed any more.
// Nothing here throws into the hub.
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { sameFolder, TASK_LIMITS } from '../rules/index.ts';
import type { OwedStop, TaskStore } from '../store/index.ts';

/** How long a computer has to answer a stop, and how long after one the next is asked: with a tick every 5 s, a stop that failed twice is still done within 30 s. */
const STOP_MS = 10_000;

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class TaskWorkers {
  /** The stops this hub asked for and has not seen done, by task: when it last asked, and what it last wrote in its log of it. */
  private readonly asked = new Map<number, { at: number; why: string | null }>();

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
  ownerWrote(sessionId: string): void {
    const s = this.hub.sessions.get(sessionId);
    const task = s?.role === 'worker' ? /^task-([1-9]\d*)$/.exec(s.name ?? '')?.[1] : undefined;
    if (!task) return;
    try { this.store.ownerWrote(Number(task), sessionId); } catch (e) { this.log(`task ${task}: it could not be written down that the owner wrote in its worker (${said(e)})`); }
  }

  /** Asks for every stop still owed whose computer can be asked now, and settles those that are over. */
  stopOwed(): void {
    for (const t of this.store.owed()) {
      try { this.settle(t); } catch (e) { this.log(`task ${t.id}: ${said(e)}`); }
    }
  }

  private settle(t: OwedStop): void {
    const id = t.sessionId ?? this.running(t)?.id ?? null;
    const told = Boolean(this.hub.nodes.get(t.nodeId)?.online) && this.hub.reported.has(t.nodeId); // what runs there is known
    if (told && id !== null && !this.runs(id)) { this.over(t, id); return; }
    if (id !== null && t.ownerWrote === id) { this.asked.delete(t.id); this.store.stopSettled(t.id); return; }
    if (!told) return;
    if (id === null) {
      // It ended before a worker of it was known. One that a start with a lost answer left shows within a lease, as while the task ran.
      if (this.now() - Date.parse(t.finishedAt ?? t.updatedAt) >= TASK_LIMITS.leaseMs) this.store.stopSettled(t.id);
      return;
    }
    const before = this.asked.get(t.id);
    if (before && this.now() - before.at < STOP_MS) return;
    this.asked.set(t.id, { at: this.now(), why: before?.why ?? null });
    this.hub.rpc(t.nodeId, 'session.kill', { sessionId: id }, STOP_MS)
      .then(() => { if (this.runs(id)) this.failed(t.id, 'its computer says so and it still runs'); else this.over(t, id); })
      .catch((e: unknown) => this.failed(t.id, said(e)));
  }

  /** Whether the session runs, as its computer last told; one this hub cannot read runs unless its state reads as ended. */
  private runs(id: string): boolean {
    const s = this.hub.sessions.get(id);
    return s ? s.state !== 'exited' : this.hub.unread.running().some((x) => x.id === id);
  }

  /** The worker has ended: no stop is owed. Written down as Fleet's act where this hub asked for it. */
  private over(t: OwedStop, sessionId: string): void {
    const mine = this.asked.delete(t.id);
    if (this.store.stopSettled(t.id) && mine) this.hub.audit('system', 'kill', { sessionId, nodeId: t.nodeId, accountId: this.hub.sessions.get(sessionId)?.accountId ?? t.accountId }, { task: t.id, reason: `its task ended (${t.status})` });
  }

  /** A stop that did nothing stays owed; the same reason is logged once, however often it is asked. */
  private failed(task: number, why: string): void {
    const a = this.asked.get(task);
    if (!a || a.why === why) return;
    a.why = why;
    this.log(`task ${task}: its worker is not stopped yet (${why}); it is asked again until it ends`);
  }
}
