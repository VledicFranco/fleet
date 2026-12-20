// What the nodes' sessions take, as each node last said (O-12): in memory alone, since the next reading is seconds away
// and an old one is worth nothing. A node's word counts for its own sessions only.
import type { NodeResources, ResourceReading, SessionInfo } from '@fleet/protocol';

/** A node sends one every 10 s, or every minute or so when its computer is slow to answer: past this it has stopped. */
const STALE_MS = 120_000;

export class LatestResources {
  private readonly nodes = new Map<string, { heard: number; reading: ResourceReading }>();

  constructor(private readonly sessions: ReadonlyMap<string, SessionInfo>) {}

  take(nodeId: string, reading: ResourceReading): void { this.nodes.set(nodeId, { heard: performance.now(), reading }); }

  /** Its link closed: what it said is not now any more. */
  gone(nodeId: string): void { this.nodes.delete(nodeId); }

  /** Each linked node's latest reading, with the sessions of its own that still run. */
  latest(): NodeResources[] {
    const runs = (nodeId: string, id: string) => { const s = this.sessions.get(id); return s?.nodeId === nodeId && s.state !== 'exited'; };
    return [...this.nodes].filter(([, n]) => performance.now() - n.heard < STALE_MS)
      .map(([nodeId, { reading }]) => ({ nodeId, ...reading, sessions: reading.sessions.filter((s) => runs(nodeId, s.sessionId)) }));
  }
}
