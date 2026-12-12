// A node updating itself (ADR-006), when the hub asks (`node.update`). It has its keeper build the release, then waits
// until every session is quiet (restartBlocker: nothing mid-turn, mid-permission, starting, logging in or checking
// usage). Then it tells the keeper to switch and stops with its sessions saved, so the keeper starts the new release,
// which resumes them. Whether the new release stays is the keeper's canary; each step is a node.update.* event.
import type { ManagedSession } from '../session/index.ts';
import { restartBlocker } from '../session/index.ts';
import { sleep } from '../util.ts';

/** What the daemon needs from the keeper that runs it. */
export interface KeeperPort {
  /** Build `release` on this computer; rejects with the reason it could not. */
  prepare(release: string): Promise<void>;
  /** This daemon is about to stop so that `release` starts; the node stops itself right after (sessions saved). */
  switchTo(release: string): void;
  /** The hub accepted the link. */
  up(): void;
}

export interface UpdateHost {
  readonly keeper: KeeperPort | null;
  readonly release: string | null;
  sessions(): ManagedSession[];
  shuttingDown(): boolean;
  event(kind: string, data: Record<string, unknown>): void;
}

/** By default an update waits up to an hour for the sessions' turns to end. */
const DRAIN_MS = 60 * 60_000;
const POLL_MS = 300;

export class Updater {
  private target: string | null = null;

  constructor(private readonly host: UpdateHost) {}

  request(release: string, drainMs = DRAIN_MS): { started: boolean; reason?: string } {
    if (!this.host.keeper) throw new Error('this node does not run under fleet-keeper, so it cannot update itself');
    if (this.host.shuttingDown()) throw new Error('node is shutting down');
    if (release === this.host.release) return { started: false, reason: 'already on this release' };
    if (this.target === release) return { started: true };
    if (this.target) throw new Error(`an update to ${this.target.slice(0, 12)} is already under way`);
    this.target = release;
    void this.run(this.host.keeper, release, drainMs);
    return { started: true };
  }

  private async run(keeper: KeeperPort, release: string, drainMs: number): Promise<void> {
    this.host.event('node.update.preparing', { release, from: this.host.release });
    try {
      await keeper.prepare(release);
    } catch (e) {
      this.fail(release, 'prepare', e instanceof Error ? e.message : String(e));
      return;
    }
    const t0 = Date.now();
    let told = false;
    for (;;) {
      if (this.host.shuttingDown()) { this.fail(release, 'drain', 'node is shutting down'); return; }
      const busy = this.host.sessions().map((s) => restartBlocker(s.info, s.pty !== null)).filter((b): b is string => b !== null);
      if (busy.length === 0) break;
      if (Date.now() - t0 > drainMs) { this.fail(release, 'drain', `sessions stayed busy for ${Math.round(drainMs / 1000)}s: ${busy.join(', ')}`); return; }
      if (!told) { this.host.event('node.update.draining', { release, waitingFor: busy }); told = true; }
      await sleep(POLL_MS);
    }
    this.host.event('node.update.restarting', { release });
    keeper.switchTo(release);
  }

  private fail(release: string, stage: string, reason: string): void {
    this.target = null;
    this.host.event('node.update.failed', { release, stage, reason });
  }
}
