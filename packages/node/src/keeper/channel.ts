// The node's end of the keeper channel (ADR-006), when fleet-keeper runs it. It is the KeeperPort the daemon updates
// through (build a release, ask to switch to it and then stop, say the hub accepted the link), and it hands the
// keeper's questions and verdicts to the daemon: health, committed, rolled back.
import { DropLog, FromKeeper, RELEASE_PREPARE_MS, type ToKeeper } from '@fleet/protocol';
import type { Daemon, KeeperPort, SwitchAnswer } from '../daemon/index.ts';

/** The process side of the channel: Node's own `process` when a keeper started this node with an IPC channel. */
export interface KeeperProcess {
  send?(m: unknown): boolean;
  on(event: 'message', fn: (m: unknown) => void): unknown;
}

/** Building a release may mean `npm ci`: the keeper's slowest build fits in this. */
const PREPARE_MS = RELEASE_PREPARE_MS;
/** The keeper answers a switch at once. */
const SWITCH_MS = 10_000;

export class KeeperChannel implements KeeperPort {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private readonly switches = new Map<number, { resolve: (a: SwitchAnswer) => void; timer: NodeJS.Timeout }>();
  private daemon: Daemon | null = null;
  private exiting = false;
  private readonly log = new DropLog((line) => console.error(`[fleet-node] ${line}`));

  /** `onExit` stops the node (sessions saved), once the keeper said yes to a switch. */
  constructor(private readonly proc: KeeperProcess, private readonly onExit: (release: string) => void) {
    proc.on('message', (raw) => {
      const p = FromKeeper.safeParse(raw);
      if (!p.success) { this.log.unread('fleet-keeper', raw, p.error); return; }
      const m = p.data;
      if (m.t === 'prepared') {
        const w = this.pending.get(m.id);
        if (!w) return;
        this.pending.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(); else w.reject(new Error(m.error ?? 'the keeper could not build the release'));
      } else if (m.t === 'switched') {
        const w = this.switches.get(m.id);
        if (!w) return;
        this.switches.delete(m.id);
        clearTimeout(w.timer);
        w.resolve({ ok: m.ok, retry: m.retry, error: m.error });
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

  switchTo(release: string): Promise<SwitchAnswer> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.switches.delete(id); resolve({ ok: false, error: 'the keeper did not answer' }); }, SWITCH_MS);
      this.switches.set(id, { resolve, timer });
      if (!this.send({ t: 'switch', id, release })) { clearTimeout(timer); this.switches.delete(id); resolve({ ok: false, error: 'the keeper is gone' }); }
    });
  }

  exit(release: string): void {
    if (this.exiting) return;
    this.exiting = true;
    this.onExit(release);
  }

  up(): void { this.send({ t: 'up' }); }

  private send(m: ToKeeper): boolean {
    try { return this.proc.send?.(m) ?? false; } catch { return false; }
  }
}
