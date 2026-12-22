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

  /**
   * Each linked node's latest reading, with the sessions of its own that still run: what one that stopped since took is out of
   * their sum, and whether the node refuses is what `refuses` says, so the page and the task runner never tell two stories.
   * The sum is for showing only: what stopped may still be letting go of its memory, so whether a start fits is the node's own check.
   */
  latest(): NodeResources[] {
    return [...this.nodes.keys()].flatMap((nodeId) => {
      const reading = this.reading(nodeId);
      if (!reading) return [];
      const sessions = reading.sessions.filter((s) => this.runs(nodeId, s.sessionId));
      const left = reading.sessions.reduce((n, s) => n + (sessions.includes(s) ? 0 : s.memMb), 0);
      const node = { ...reading.node, sessionsMb: Math.max(0, reading.node.sessionsMb - left) };
      if (node.refuses) node.refuses = this.refuses(nodeId);
      return [{ nodeId, ...reading, node, sessions }];
    });
  }

  /**
   * Why the node would refuse a new worker, by its last reading, or null: it would not, or only asking it tells (there is
   * no reading, or a session in it has stopped since and left room). A limit it cannot read refuses whoever stopped.
   */
  refuses(nodeId: string): string | null {
    const reading = this.reading(nodeId);
    if (!reading) return null;
    return reading.node.limitMb === null || reading.sessions.every((s) => this.runs(nodeId, s.sessionId)) ? reading.node.refuses ?? null : null;
  }

  private reading(nodeId: string): ResourceReading | null {
    const n = this.nodes.get(nodeId);
    return n && performance.now() - n.heard < STALE_MS ? n.reading : null;
  }

  private runs(nodeId: string, id: string): boolean {
    const s = this.sessions.get(id);
    return s?.nodeId === nodeId && s.state !== 'exited';
  }
}
