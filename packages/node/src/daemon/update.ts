// A node updating itself (ADR-006), when the hub asks (`node.update`). It has its keeper build the release, then waits
// until every session is quiet (restartBlocker: nothing mid-turn, mid-permission, starting, logging in, checking usage
// or being typed in, and none whose browser the owner holds), no spawn still has its worktree made and no removed session's worktree is still being removed
// (N-7). Then it asks its keeper to switch, and on yes stops
// with its sessions saved, so the keeper starts the new release, which resumes them. The keeper says "not yet" while it still watches the release this node runs
// (its canary), and the node waits on. Until it stops, a newer release replaces the one it was waiting to go to (the
// owner released again). Whether the new release stays is the keeper's canary; each step is a node.update.* event.
import type { ManagedSession } from '../session/index.ts';
import { restartBlocker } from '../session/index.ts';
import { sleep } from '../util.ts';

/** The keeper's answer to a switch: yes, or why not (`retry`: not yet, ask again). */
export interface SwitchAnswer { ok: boolean; retry?: boolean; error?: string }

/** What the daemon needs from the keeper that runs it. */
export interface KeeperPort {
  /** Build `release` on this computer; rejects with the reason it could not. */
  prepare(release: string): Promise<void>;
  /** May this daemon stop now for `release` to start? Yes means the keeper starts it once the daemon has exited. */
  switchTo(release: string): Promise<SwitchAnswer>;
  /** After a yes: stop the node (sessions saved). Once only. */
  exit(release: string): void;
  /** The hub accepted the link. */
  up(): void;
}

export interface UpdateHost {
  readonly keeper: KeeperPort | null;
  readonly release: string | null;
  sessions(): ManagedSession[];
  /** Spawns not in that list yet: git is still making their worktree (worktrees.ts, N-7). */
  starting(): string[];
  /** The branches of removed sessions' worktrees still being removed (worktrees.ts, ADR-025): a stop does not end that git. */
  removing(): string[];
  /** Whether the owner holds the browser that session works in now (ADR-040). */
  browserHeld(sessionId: string): boolean;
  shuttingDown(): boolean;
  event(kind: string, data: Record<string, unknown>): void;
}

/** By default an update waits up to an hour for the sessions' turns to end. */
const DRAIN_MS = 60 * 60_000;
const POLL_MS = 300;
const HUMAN_ACTIVE_MS = 10_000;

export class Updater {
  private target: string | null = null;
  /** Why the target was dropped, for the run that waited for it (node.update.failed, stage superseded). */
  private dropped = '';
  /** The run that may go on: a newer request or a drop ends the others at their next look. */
  private runId = 0;
  /** Asking the keeper, or told yes and stopping: the release can no longer change. */
  private switched = false;
  /** While the run waits for turns to end: what it waits for, said again to a hub that asks again (its wait restarts). */
  private waitingFor: string[] | null = null;

  constructor(private readonly host: UpdateHost) {}

  request(release: string, drainMs = DRAIN_MS, humanActiveMs = HUMAN_ACTIVE_MS): { started: boolean; reason?: string } {
    if (!this.host.keeper) throw new Error('this node does not run under fleet-keeper, so it cannot update itself');
    if (this.host.shuttingDown()) throw new Error('node is shutting down');
    if (this.target === release) {
      // A hub asking again (one rolled back to, resuming its rollout) times this node by what it says: draining, again.
      if (this.waitingFor) this.host.event('node.update.draining', { release, waitingFor: this.waitingFor });
      return { started: true };
    }
    // Asking the keeper, or told yes: the release can no longer change, not even back to the one it runs.
    if (this.switched) throw new Error(`already restarting into ${this.target?.slice(0, 12)}`);
    if (release === this.host.release) {
      // The owner went back to what this node runs: an update still waiting to go elsewhere is dropped.
      this.drop(`the hub asks for ${release.slice(0, 12)}, which this node runs`);
      return { started: false, reason: 'already on this release' };
    }
    // A target still waiting is replaced: its run sees it and steps aside (node.update.failed, stage superseded).
    this.target = release;
    this.waitingFor = null;
    void this.run(this.host.keeper, release, drainMs, humanActiveMs, ++this.runId);
    return { started: true };
  }

  /**
   * The hub this node linked to runs `release` (its welcome): an update still waiting to go to another release is
   * dropped. That hub replaced the one that asked (a newer release, or a rollback), and asks again if it wants one.
   */
  hubRuns(release: string | null | undefined): void {
    if (typeof release === 'string' && this.target !== null && this.target !== release) this.drop(`the hub now runs ${release.slice(0, 12)}`);
  }

  /** Forgets a target still waiting (not once the keeper is asked: then the release can no longer change). */
  private drop(why: string): void {
    if (this.target === null || this.switched) return;
    this.target = null;
    this.waitingFor = null;
    this.dropped = why;
    this.runId++;
  }

  private async run(keeper: KeeperPort, release: string, drainMs: number, humanActiveMs: number, id: number): Promise<void> {
    const superseded = () => {
      if (this.runId === id) return false;
      // Asked again for the same release after a drop: the newer run carries on with it, and this one steps aside.
      if (this.target !== release) this.host.event('node.update.failed', { release, stage: 'superseded', reason: this.target ? `replaced by ${this.target.slice(0, 12)}` : this.dropped });
      return true;
    };
    this.host.event('node.update.preparing', { release, from: this.host.release });
    try {
      await keeper.prepare(release);
    } catch (e) {
      if (!superseded()) this.fail(release, 'prepare', e instanceof Error ? e.message : String(e));
      return;
    }
    const t0 = Date.now();
    let told = false;
    for (;;) {
      if (superseded()) return;
      if (this.host.shuttingDown()) { this.fail(release, 'drain', 'node is shutting down'); return; }
      const now = Date.now();
      const busy = [...this.host.starting().map((name) => `${name} (starting)`), ...this.host.removing().map((branch) => `${branch} (its worktree is being removed)`), ...this.host.sessions().map((s) => restartBlocker(s.base, s.pty !== null, now - s.lastHumanInputAt, humanActiveMs, {
        stateAgeMs: now - s.stateChangedAt,
        limitedAgoMs: s.info.limitHit ? now - Date.parse(s.info.limitHit.at) : undefined,
        handingOff: s.handingOff,
        autoTrust: s.trust.given,
        browserHeld: this.host.browserHeld(s.id),
      })).filter((b): b is string => b !== null)];
      if (busy.length === 0) {
        this.switched = true;
        const a = await keeper.switchTo(release);
        if (a.ok) break;
        this.switched = false;
        if (!a.retry) { this.fail(release, 'switch', a.error ?? 'the keeper said no'); return; }
        busy.push(`the keeper (${a.error ?? 'not yet'})`);
      }
      if (Date.now() - t0 > drainMs) { this.fail(release, 'drain', `sessions stayed busy for ${Math.round(drainMs / 1000)}s: ${busy.join(', ')}`); return; }
      if (!told) { this.host.event('node.update.draining', { release, waitingFor: busy }); told = true; }
      this.waitingFor = busy;
      await sleep(POLL_MS);
    }
    this.waitingFor = null;
    this.host.event('node.update.restarting', { release });
    keeper.exit(release);
  }

  private fail(release: string, stage: string, reason: string): void {
    this.waitingFor = null;
    if (this.target === release) this.target = null;
    this.host.event('node.update.failed', { release, stage, reason });
  }
}
