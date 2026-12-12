// What the node sends the hub. Straight down the link when it is up. Events raised while it is down (startup
// resume, a hub restart) are queued, at most 1000, oldest dropped first, and flushed on reconnect; other messages
// are dropped, because the inventory sent on reconnect carries the current state.
import type { NodeToHub } from '@fleet/protocol';
import type { HubLink } from './hub-link.ts';

const MAX_QUEUED = 1000;

export class Outbox {
  private pending: NodeToHub[] = [];

  constructor(private readonly link: () => HubLink | null) {}

  send(m: NodeToHub): void {
    const l = this.link();
    if (l?.connected) { l.send(m); return; }
    if (m.t === 'event') { this.pending.push(m); if (this.pending.length > MAX_QUEUED) this.pending.shift(); }
  }

  /** On reconnect, after hello and inventory: the events that waited. */
  flush(): void {
    const queued = this.pending;
    this.pending = [];
    for (const m of queued) this.send(m);
  }
}
