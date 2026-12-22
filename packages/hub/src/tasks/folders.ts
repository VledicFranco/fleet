// One writer per folder: which folders the active tasks and the running workers hold, and why a session, a task or a
// worktree may not start (or be removed) beside them. It only reads; the runner and the routes act on its answer.
import type { TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { sameFolder, worktreeBesideTask, worktreeRemovalBesideTask } from '../rules/index.ts';
import type { TaskStore } from '../store/index.ts';

export class TaskFolders {
  constructor(private readonly hub: Hub, private readonly store: TaskStore) {}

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
   * Why a session's own worktree from `cwd` may not be made on `nodeId` beside an active task, or null (N-7, ADR-025): the
   * folder and the repository the node says it would make it in (`workdirs.resolve` with `repository`), against each
   * task's folder. A node away, or one that refuses (no repository there), fails the spawn here, as it would there.
   */
  async worktreeBlocked(nodeId: string, cwd: string): Promise<string | null> {
    const at = await this.hub.rpc(nodeId, 'workdirs.resolve', { cwd, repository: true });
    const own = this.taskIn(nodeId, at.cwd);
    if (own) return `task ${own.id} is working in that folder`;
    if (typeof at.repository !== 'string') throw new HttpError(409, 'that computer did not say which repository the folder is in, and a task is active there: update its Fleet, or start without a worktree');
    const os = this.hub.nodes.get(nodeId)?.os;
    for (const t of this.holding(nodeId)) {
      const why = worktreeBesideTask(t, { cwd: at.cwd, repository: at.repository }, os);
      if (why) return why;
    }
    return null;
  }

  /**
   * Why removing the sessions' own worktrees `trees` on `nodeId` must wait for an active task, or null (N-7, ADR-025):
   * removing one writes in its repository, as making one does (rules/tasks.ts worktreeRemovalBesideTask). The hub knows
   * each worktree's folder and repository, as the node resolved them, so it asks the node nothing.
   */
  worktreeRemovalBlocked(nodeId: string, trees: ReadonlyArray<{ path: string; repo: string }>): string | null {
    const os = this.hub.nodes.get(nodeId)?.os;
    for (const t of this.holding(nodeId)) {
      for (const w of trees) {
        const why = worktreeRemovalBesideTask(t, w, os);
        if (why) return why;
      }
    }
    return null;
  }

  /** The active tasks on `nodeId` that hold their folder: a task waiting for the owner holds nothing. */
  private holding(nodeId: string): TaskInfo[] {
    return this.store.list({ active: true, limit: 200 }).filter((t) => t.status !== 'suspended' && t.nodeId === nodeId);
  }

  private workerIn(nodeId: string, cwd: string, ownSession: string | null): string | null {
    const os = this.hub.nodes.get(nodeId)?.os;
    const worker = [...this.hub.sessions.values()].find((s) => s.id !== ownSession && s.nodeId === nodeId && s.role === 'worker' && s.state !== 'exited' && sameFolder(s.cwd, cwd, os));
    return worker ? 'a worker is already running in that folder' : null;
  }
}
