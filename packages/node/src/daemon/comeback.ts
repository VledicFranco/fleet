// The sessions a node brings back when it starts (durability v1, RFC §4.1): those that ran when it stopped. It keeps what
// state.json must say about one that is down: as a release's trial found it, so that a rollback resumes it (ADR-006), or
// as it was when Claude Code's version was blocked (O-3), so that it comes back when Claude Code may run again.
import type { ManagedSession } from '../session/index.ts';
import type { PersistedSession } from '../store/index.ts';
import { errorText } from '../util.ts';
import { RESUMABLE_ROLES } from './saved.ts';

export interface ComebackHost {
  /** On a release's trial (DaemonConfig.onTrial). */
  onTrial: boolean;
  hasAccount(id: string): boolean;
  create(ps: PersistedSession): ManagedSession;
  session(id: string): ManagedSession | undefined;
  /** Throws (and leaves the session not running) if the process cannot be started. */
  start(s: ManagedSession): void;
  /** Why a revive would be refused now (its place, its browser profile, its account), or null. */
  cannotRevive(s: ManagedSession): string | null;
  revive(id: string): void;
  event(s: ManagedSession, kind: string, data: Record<string, unknown>): void;
}

export class Comeback {
  /** Those it tried to bring back: each must be running for a new release to pass its canary. */
  readonly counted = new Set<string>();
  /** On trial: each resumed session as it was (renewed by a handoff), saved for one that dies before the commit. */
  private readonly held = new Map<string, PersistedSession>();
  /** Down because Claude Code's version is blocked, as they were. */
  private readonly waiting = new Map<string, PersistedSession>();

  constructor(private readonly host: ComebackHost) {}

  /**
   * One session that cannot come back (workdir deleted, claude missing) must not keep the node down. `refused`: why none
   * may start now. `known`: Claude Code's version was read; until it is, what waited for it goes on waiting.
   */
  start(saved: PersistedSession[], refused: string | null, known: boolean): void {
    for (const ps of saved) {
      if (!RESUMABLE_ROLES.has(ps.info.role) || !this.host.hasAccount(ps.info.accountId)) continue;
      const s = this.host.create(ps);
      if (ps.info.state === 'exited') continue;
      // A release that blocks what the one before ran is to blame for it; one that finds it waiting is not.
      if (!ps.waiting) this.counted.add(s.id);
      if (this.host.onTrial) this.held.set(s.id, ps);
      if (refused || ps.waiting) this.waiting.set(s.id, { ...ps, waiting: true });
      if (refused) s.failed('resume after node restart', refused);
      if (refused || ps.waiting) continue; // one that may come back now does after the others
      try {
        this.host.start(s);
        this.host.event(s, 'session.resumed', { reason: 'node-restart' });
      } catch (e) {
        console.error(`[fleet-node] could not resume session ${s.info.name}: ${errorText(e)}`);
        s.failed('resume after node restart', errorText(e));
      }
    }
    if (!refused && known) this.resume();
    for (const id of this.waiting.keys()) {
      const s = this.host.session(id);
      if (s && s.info.state !== 'exited') s.failed('resume after node restart', this.host.cannotRevive(s) ?? 'the version of Claude Code could not be read yet');
    }
  }

  /**
   * Claude Code may run: what waited for it is revived. One that cannot be now (its account logged out, no place, its
   * browser profile in use) keeps waiting for the next call; one whose start fails does not, as any resume that failed.
   */
  resume(): void {
    for (const id of [...this.waiting.keys()]) {
      const s = this.host.session(id);
      if (s && !s.pty && !s.killRequested) {
        if (this.host.cannotRevive(s)) continue;
        this.counted.add(id);
        try { this.host.revive(id); } catch (e) { console.error(`[fleet-node] ${errorText(e)}`); } // it says so on the timeline itself
      }
      this.waiting.delete(id);
    }
  }

  /** It runs: nothing waits for it any more. */
  runs(id: string): void { this.waiting.delete(id); }

  /** On trial: should it die before the commit, the rollback resumes it on its new account, not the one it left. */
  movedTo(id: string, now: PersistedSession): void { if (this.held.has(id)) this.held.set(id, now); }

  /** The release was committed: one that dies from now on is saved as it is. */
  committed(): void { this.held.clear(); }

  /** What to save in place of a session that is down (saved.ts). */
  records(): ReadonlyMap<string, PersistedSession> { return new Map([...this.held, ...this.waiting]); }
}
