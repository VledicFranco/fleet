// What the node sends the hub. Straight down the link when it is up. Events raised while it is down (startup
// resume, a hub restart) are queued, at most 1000, oldest dropped first, and flushed on reconnect; other messages
// are dropped, because the inventory sent on reconnect carries the current state. What waits is
// written to <data>/outbox.json with the node's state (it quotes prompts and replies: mode 0600), and what a stop leaves
// there is sent by the next start (ADR-016).
import fs from 'node:fs';
import type { NodeToHub } from '@fleet/protocol';
import { writeJsonAtomic } from '../util.ts';
import type { HubLink } from './hub-link.ts';

const MAX_QUEUED = 1000;

export class Outbox {
  private pending: NodeToHub[] = [];

  constructor(private readonly link: () => Pick<HubLink, 'connected' | 'send'> | null, private readonly file: string) {}

  /** At the start: what the last run could not send goes first. An unreadable file is dropped with a message, not fatal. */
  load(): void {
    if (!fs.existsSync(this.file)) return;
    try {
      const v: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(v)) throw new Error('not a list');
      this.pending = [...(v as NodeToHub[]), ...this.pending].slice(-MAX_QUEUED);
    } catch (e) {
      console.error(`[fleet-node] ${this.file} is unreadable (${e instanceof Error ? e.message : e}): its events are lost`);
      this.drop();
    }
  }

  /** Never fatal: a file that stays (held by another program) is sent again by the next start, at worst. */
  private drop(): void {
    try { fs.rmSync(this.file, { force: true }); } catch (e) { console.error(`[fleet-node] could not delete ${this.file}: ${e instanceof Error ? e.message : e}`); }
  }

  /** With the node's state, and at its stop: what waits is kept for the next start. */
  save(): void {
    if (this.pending.length) writeJsonAtomic(this.file, this.pending, 0o600);
  }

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
    if (!this.pending.length) this.drop(); // handed to the link
  }
}
