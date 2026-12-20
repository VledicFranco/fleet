// Which hub runs the connections (ADR-006, ADR-017): during a release two hubs share the database and, for a moment, both
// serve. A connection open twice costs a login (WhatsApp) or a token that works once, so the one that runs them holds a
// lease in that database: the other waits until it is given back, or until a hub that was killed has not renewed it.
import crypto from 'node:crypto';
import { z } from '@fleet/plugin-kit';

import type { FeatureState } from '../store/index.ts';
import type { StateOf } from './store.ts';

const Held = z.object({ by: z.string(), until: z.number() });

export class Lease {
  private readonly me = crypto.randomUUID();
  private readonly row: FeatureState<z.infer<typeof Held>>;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wanted = false;
  private until = 0;
  held = false;

  constructor(db: StateOf, private readonly o: { holdMs?: number; now?: () => number } = {}) { this.row = db.state('plugins.lease', (v) => Held.parse(v)); }

  private get holdMs() { return this.o.holdMs ?? 20_000; }
  private now() { return this.o.now?.() ?? Date.now(); }

  /**
   * Calls `granted` once the lease is this hub's; it is renewed until `release`. `lost`: another hub took it while this one
   * could not renew it (the computer slept); it is asked for again.
   */
  take(granted: () => void, lost: () => void): void {
    this.wanted = true;
    const step = () => {
      if (!this.wanted) return;
      let others: boolean;
      try {
        const now = this.now(), row = this.row.get('hub');
        others = !!row && row.by !== this.me && row.until > now;
        if (!others) { this.row.set('hub', { by: this.me, until: now + this.holdMs }); this.until = now + this.holdMs; }
      } catch {
        // A disk that is full or busy stops no hub. What could not be renewed is anybody's once it has run out.
        this.again(step, this.holdMs / 4);
        if (this.held && this.now() >= this.until) { this.held = false; lost(); }
        return;
      }
      this.again(step, others ? Math.min(250, this.holdMs / 4) : this.holdMs / 4);
      if (others && this.held) { this.held = false; lost(); }
      if (!others && !this.held) { this.held = true; granted(); }
    };
    step();
  }

  /** Gives it back (the connections are closed by now). */
  release(): void {
    this.wanted = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.held) return;
    this.held = false;
    if (this.row.get('hub')?.by === this.me) this.row.delete('hub');
  }

  private again(step: () => void, ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(step, ms);
    this.timer.unref?.();
  }
}
