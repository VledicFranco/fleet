// The node's end of the keeper channel (ADR-006), when fleet-keeper runs it. It is the KeeperPort the daemon updates
// through (build a release, switch to it, say the hub accepted the link), and it hands the keeper's questions and
// verdicts to the daemon: health, committed, rolled back.
import { FromKeeper, type ToKeeper } from '@fleet/protocol';
import type { Daemon, KeeperPort } from '../daemon/index.ts';

/** The process side of the channel: Node's own `process` when a keeper started this node with an IPC channel. */
export interface KeeperProcess {
  send?(m: unknown, cb?: (e: Error | null) => void): boolean;
  on(event: 'message', fn: (m: unknown) => void): unknown;
}

/** Building a release may mean `npm ci`. */
const PREPARE_MS = 30 * 60_000;

export class KeeperChannel implements KeeperPort {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private daemon: Daemon | null = null;

  /** `onSwitch` stops the node (sessions saved) once the keeper knows what to start next. */
  constructor(private readonly proc: KeeperProcess, private readonly onSwitch: (release: string) => void) {
    proc.on('message', (raw) => {
      const p = FromKeeper.safeParse(raw);
      if (!p.success) return;
      const m = p.data;
      if (m.t === 'prepared') {
        const w = this.pending.get(m.id);
        if (!w) return;
        this.pending.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(); else w.reject(new Error(m.error ?? 'the keeper could not build the release'));
      } else if (m.t === 'health?') {
        const h = this.daemon?.health() ?? { ok: false, detail: 'not started' };
        this.send({ t: 'health', id: m.id, ok: h.ok, detail: h.detail });
      } else if (m.t === 'committed') {
        this.daemon?.updateSettled({ release: m.release, committed: true, previous: m.previous });
      } else if (m.t === 'rolled-back') {
        this.daemon?.updateSettled({ release: m.release, committed: false, reason: m.reason });
      }
    });
  }

  /** The daemon the keeper's questions go to (created after this port, which it takes). */
  serve(daemon: Daemon): void { this.daemon = daemon; }

  prepare(release: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('the keeper did not finish building the release in time')); }, PREPARE_MS);
      this.pending.set(id, { resolve, reject, timer });
      if (!this.send({ t: 'prepare', id, release })) { clearTimeout(timer); this.pending.delete(id); reject(new Error('the keeper is gone')); }
    });
  }

  /** Stops the node only once the keeper has the message: a node that exits first would just be restarted as it was. */
  switchTo(release: string): void {
    const sent = this.send({ t: 'switch', release }, () => this.onSwitch(release));
    if (!sent) this.onSwitch(release);
  }

  up(): void { this.send({ t: 'up' }); }

  private send(m: ToKeeper, done?: () => void): boolean {
    try { return this.proc.send?.(m, done ? () => done() : undefined) ?? false; } catch { return false; }
  }
}
