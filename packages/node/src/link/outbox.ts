// What the node sends the hub. Straight down the link once the hub welcomed this node on it; before that only its hello and its
// answers to calls, which a hub that cannot take it in settles too. Events raised meanwhile (startup resume, a hub restart) are
// queued, at most 1000, oldest dropped first, and flushed on the welcome; other messages are dropped, because the inventory sent
// then carries the current state. What waits is
// in <data>/outbox.json a moment later (it quotes prompts and replies: mode 0600), since a node may be killed outright (on
// Windows every stop is), and the next start sends it (ADR-016).
import fs from 'node:fs';
import type { NodeToHub } from '@fleet/protocol';
import { writeJsonAtomic } from '../util.ts';
import type { HubLink } from './hub-link.ts';

const MAX_QUEUED = 1000;
/** Events queued within this are written together. */
const SAVE_MS = 100;

export class Outbox {
  private pending: NodeToHub[] = [];
  private timer: NodeJS.Timeout | null = null;
  /** Something was queued since the file was written: the node's state is saved far more often than that. */
  private dirty = false;

  /** `mayWrite`: this daemon holds the data dir (one that lost the race for it writes nothing there). */
  constructor(private readonly link: () => Pick<HubLink, 'connected' | 'welcomed' | 'send'> | null, private readonly file: string, private readonly mayWrite: () => boolean) {}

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

  /** Soon after an event is queued, with the node's state, and at its stop. Never fatal: the next event tries again. */
  save(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty || !this.pending.length || !this.mayWrite()) return;
    try { writeJsonAtomic(this.file, this.pending, 0o600); this.dirty = false; } catch (e) { console.error(`[fleet-node] could not write ${this.file}: ${e instanceof Error ? e.message : e}`); }
  }

  send(m: NodeToHub): void {
    const l = this.link();
    if (l?.connected && (l.welcomed || m.t === 'hello' || m.t === 'rpc.result')) { l.send(m); return; }
    if (m.t !== 'event') return;
    this.pending.push(m);
    this.dirty = true;
    if (this.pending.length > MAX_QUEUED) this.pending.shift();
    if (!this.timer) { this.timer = setTimeout(() => this.save(), SAVE_MS); this.timer.unref(); }
  }

  /** On the hub's welcome, after the inventory: the events that waited. */
  flush(): void {
    const queued = this.pending;
    this.pending = [];
    for (const m of queued) this.send(m);
    if (!this.pending.length) this.drop(); // handed to the link
  }
}
