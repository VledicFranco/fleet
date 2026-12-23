// One writer per folder: which folders the active tasks and the running workers hold, and why a session, a task or a
// worktree may not start (or be removed) beside them. It also knows which removed sessions' worktrees are still being
// removed, since git writes in their repositories meanwhile. The runner and the routes act on its answer.
import type { FleetEvent, SessionInfo, TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { sameFolder, taskBesideRemoval, worktreeBesideTask, worktreeRemovalBesideTask, type ToldTwice } from '../rules/index.ts';
import type { TaskStore } from '../store/index.ts';

/**
 * A removal nobody told the end of stops holding its repository after this: its event can be lost (a node's queue drops
 * its oldest past 1,000, a data dir can go), and no task could be filed there again until the hub restarts.
 */
const REMOVAL_MAX_MS = 3_600_000;

/** A session's worktree the hub asked its node to remove. `asking`: the node has not answered yet. */
interface Removal { nodeId: string; path: string; repo: string; asking: boolean; until: number }

const refused = (t: ToldTwice, then = '') => new HttpError(409, t.anyone + then, false, t.owner + then);

export class TaskFolders {
  /** By session. Kept in memory: a hub that restarts meanwhile no longer knows of it (ADR-025, «What is not guarded»). */
  private readonly removals = new Map<string, Removal>();

  constructor(private readonly hub: Hub, private readonly store: TaskStore, private readonly now: () => number = Date.now) {}

  /**
   * The folder as its computer resolves it (inside its roots, symlinks resolved), so one folder has one spelling for the
   * one-writer rule. A computer that predates `workdirs.resolve`, or is away, leaves it as given.
   */
  async resolveFolder(nodeId: string, cwd: string): Promise<string> {
    try {
      return (await this.hub.rpc(nodeId, 'workdirs.resolve', { cwd })).cwd;
    } catch (e) {
      // Away, disconnected or slow (503/504), or a computer that predates the call: keep the path as given.
      if (e instanceof HttpError && e.status >= 503) return cwd;
      if (e instanceof Error && /^unknown method /.test(e.message)) return cwd;
      throw e instanceof HttpError ? e : new HttpError(400, String(e));
    }
  }

  /**
   * One writer per folder: why a new writer may not start in `cwd` on `nodeId` (another active task, or a running
   * worker that is not `ownSession`), or null. The spawn route asks too, so `fleet_spawn` cannot slip in beside a task.
   */
  folderBusy(nodeId: string, cwd: string, ownSession: string | null, ownTask?: number): string | null {
    return this.taskIn(nodeId, cwd, ownTask) ? 'a task is already working in that folder' : this.workerIn(nodeId, cwd, ownSession);
  }

  /** Whether any task is active on `nodeId`. */
  hasActive(nodeId: string): boolean {
    return this.store.list({ active: true, limit: 200 }).some((t) => t.nodeId === nodeId);
  }

  /**
   * The task holding `cwd` on `nodeId`, if any (the spawn route refuses a second writer beside it). A task waiting for the
   * owner holds nothing: its worker is done, and the owner may open the folder to look before answering.
   */
  taskIn(nodeId: string, cwd: string, ownTask?: number): TaskInfo | undefined {
    const os = this.hub.nodes.get(nodeId)?.os;
    return this.holding(nodeId).find((t) => t.id !== ownTask && sameFolder(t.cwd, cwd, os));
  }

  /**
   * Refuses a session's own worktree from `cwd` on `nodeId` beside an active task (N-7, ADR-025), told twice: the folder
   * and the repository the node says it would make it in (`workdirs.resolve` with `repository`), against each
   * task's folder. A node away, or one that refuses (no repository there), fails the spawn here, as it would there.
   */
  async mayMakeWorktree(nodeId: string, cwd: string): Promise<void> {
    const at = await this.hub.rpc(nodeId, 'workdirs.resolve', { cwd, repository: true });
    const own = this.taskIn(nodeId, at.cwd);
    if (own) throw new HttpError(409, `task ${own.id} is working in that folder`);
    if (typeof at.repository !== 'string') throw new HttpError(409, 'that computer did not say which repository the folder is in, and a task is active there: update its Fleet, or start without a worktree');
    const os = this.hub.nodes.get(nodeId)?.os;
    for (const t of this.holding(nodeId)) {
      const why = worktreeBesideTask(t, { given: cwd, cwd: at.cwd, repository: at.repository }, os);
      if (why) throw refused(why);
    }
  }

  /**
   * Asks the node to remove `sessions`, on `nodeId`, and so their own worktrees (`ask`), and gives its answer. Refused, and
   * the node not asked, beside an active task (N-7, ADR-025): removing one writes in its repository, as making one does
   * (rules/tasks.ts worktreeRemovalBesideTask; `then` ends the refusal). The hub knows each worktree's folder and
   * repository, as the node resolved them. From here until the node says what became of each, no task starts there.
   */
  async removing<T>(nodeId: string, sessions: ReadonlyArray<Pick<SessionInfo, 'id' | 'worktree'>>, then: string, ask: () => Promise<T>): Promise<T> {
    const os = this.hub.nodes.get(nodeId)?.os;
    const trees = sessions.flatMap((s) => (s.worktree ? [{ id: s.id, path: s.worktree.path, repo: s.worktree.repo }] : []));
    for (const t of trees.length ? this.holding(nodeId) : []) {
      for (const w of trees) {
        const why = worktreeRemovalBesideTask(t, w, os);
        if (why) throw refused(why, then);
      }
    }
    // In the same step as the check: a task filed meanwhile sees it.
    const mine = trees.map(({ id, path, repo }) => {
      const r: Removal = { nodeId, path, repo, asking: true, until: this.now() + REMOVAL_MAX_MS };
      this.removals.set(id, r);
      return r;
    });
    // Answered or not, what counts from here on is whether the session is gone (removalNear): a node that refused still
    // has it, and one whose answer was lost says so by its `session.removed` or its next inventory.
    try { return await ask(); } finally { for (const r of mine) r.asking = false; }
  }

  /** The node said what became of a removed session's worktree (`session.worktree`, once for each, kept or not). */
  settled(ev: FleetEvent): void {
    if (ev.kind === 'session.worktree' && ev.sessionId && this.removals.get(ev.sessionId)?.nodeId === ev.nodeId) this.removals.delete(ev.sessionId);
  }

  /** Why no task may start in `cwd` on `nodeId` now: a removed session's worktree is still being removed there; or null. */
  removalNear(nodeId: string, cwd: string): HttpError | null {
    const os = this.hub.nodes.get(nodeId)?.os;
    for (const [id, r] of this.removals) {
      if (r.until <= this.now()) { this.removals.delete(id); continue; }
      const why = r.nodeId === nodeId && (r.asking || !this.hub.sessions.has(id)) ? taskBesideRemoval(cwd, r, os) : null;
      if (why) return refused(why);
    }
    return null;
  }

  /** The active tasks on `nodeId` that hold their folder: a task waiting for the owner holds nothing. */
  private holding(nodeId: string): TaskInfo[] {
    return this.store.list({ active: true, limit: 200 }).filter((t) => t.status !== 'suspended' && t.nodeId === nodeId);
  }

  private workerIn(nodeId: string, cwd: string, ownSession: string | null): string | null {
    const os = this.hub.nodes.get(nodeId)?.os;
    const worker = [...this.hub.sessions.values()].find((s) => s.id !== ownSession && s.nodeId === nodeId && s.role === 'worker' && s.state !== 'exited' && sameFolder(s.cwd, cwd, os))
      // One that runs there and this hub cannot read counts too, unless what can be told of it says otherwise.
      ?? this.hub.unread.running().find((s) => s.id !== ownSession && s.nodeId === nodeId && (s.role ?? 'worker') === 'worker' && (s.cwd === undefined || sameFolder(s.cwd, cwd, os)));
    return worker ? 'a worker is already running in that folder' : null;
  }
}
