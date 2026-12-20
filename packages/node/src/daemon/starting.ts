// The spawns under way. Making a session's worktree takes git up to minutes, and until it is done the session is in no
// list: an update waits for these, a stop ends their git and waits until the half-made worktree is taken away, and the
// node's inventory names them, so a hub that lost the call keeps their place.
import path from 'node:path';
import type { SpawnParams } from '@fleet/protocol';

export class Starting {
  private readonly open = new Set<{ name: string; spawnId?: string; work: Promise<unknown> }>();
  private readonly stop = new AbortController();

  /** Runs a spawn; `signal` aborts when the node stops. */
  run<T>(p: Pick<SpawnParams, 'name' | 'cwd' | 'spawnId'>, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const work = start(this.stop.signal);
    const entry = { name: p.name || path.basename(p.cwd), spawnId: p.spawnId, work };
    this.open.add(entry);
    return work.finally(() => { this.open.delete(entry); });
  }

  names(): string[] { return [...this.open].map((e) => e.name); }

  /** The hub's ids of these spawns (SpawnParams.spawnId), for the inventory. */
  spawnIds(): string[] { return [...this.open].flatMap((e) => e.spawnId ?? []); }

  /** The node stops: ends their work; resolves once each has cleaned up after itself. Never rejects. */
  async end(): Promise<void> {
    this.stop.abort();
    await Promise.allSettled([...this.open].map((e) => e.work));
  }
}
