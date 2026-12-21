// The terminals the hub is watching (`term.sub`): while it does, each chunk a session prints goes up as a binary frame.
import { encodeTermFrame } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';

export class WatchedTerminals {
  private readonly stops = new Map<string, () => void>();

  constructor(private readonly send: (frame: Uint8Array) => void) {}

  /** A sealed session (a reader of other people's words) is nobody's to watch: `s.watch` gives nothing for it. */
  watch(s: ManagedSession): void {
    if (this.stops.has(s.id)) return;
    const stop = s.watch((c) => this.send(encodeTermFrame({ sessionId: s.id, seq: c.seq, data: c.data })));
    if (stop) this.stops.set(s.id, stop);
  }

  leave(sessionId: string): void {
    this.stops.get(sessionId)?.();
    this.stops.delete(sessionId);
  }

  /** The link is gone, and with it whoever watched. */
  leaveAll(): void { for (const id of [...this.stops.keys()]) this.leave(id); }
}
