// Reads what the sessions take every 10 s while the node runs (O-12), one question to the operating system for all of them,
// sends it to the hub, and answers whether new work may start under the owner's limit. A question that is slow or fails
// never holds the daemon: readings come one at a time, none is sent for a failed one, and a limit with no recent reading
// refuses nothing.
import type { ResourceReading, SessionRole } from '@fleet/protocol';
import { now } from '../util.ts';
import type { MachineUse, ProcUse, ResourceReader } from './port.ts';
import { cpuPct, mb, memoryOf, overLimit, sessionProcs, type MemoryLimit } from './rules.ts';

const EVERY_MS = 10_000;
/** A reading never takes more than a twentieth of the time: where one takes a second, the next comes 20 s later. */
const SHARE = 20;
/** How long a start under a limit waits for its own reading, at most. */
const WAIT_MS = 3000;
/** The limit is not decided on a reading older than this, which is past the slowest one that still works. */
const STALE_MS = 120_000;

export interface ResourceHost {
  /** The sessions whose claude runs now, with its pid. */
  running(): Array<{ id: string; name: string; pid: number }>;
  send(reading: ResourceReading): void;
}

/** One answer of the operating system. `at`: milliseconds on a clock that never jumps. */
interface Taken { at: number; tookMs: number; procs: Map<string, ProcUse[]>; machine: MachineUse }

export class ResourceWatch {
  private last: Taken | null = null;
  /** The one last sent to the hub: CPU is what was used since then. */
  private sent: Taken | null = null;
  private reading: Promise<boolean> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private failing = false;

  constructor(private readonly reader: ResourceReader, private readonly host: ResourceHost, private readonly limit: MemoryLimit = { mb: null, problem: null }, private readonly everyMs = EVERY_MS) {}

  start(): void { void this.tick(); }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.reader.rest();
  }

  /**
   * Before a start: a reading of now, when there is a limit to hold (a session grows fast in its first seconds, and a
   * reading costs far less than a start). Never rejects, and gives up after WAIT_MS.
   */
  async fresh(): Promise<void> {
    if (this.limit.mb === null) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.read(), new Promise<void>((r) => { timer = setTimeout(r, WAIT_MS); })]);
    clearTimeout(timer);
  }

  /**
   * Why a session with this role may not start now, or null. Only new work is refused: never the supervisor (the owner
   * reaches the fleet through her, and frees memory by asking her), nor a login or a usage check (short, and what makes an
   * account usable). A session counts as what it took in the last reading, so one that just started counts as little.
   */
  refusal(role: SessionRole): string | null {
    if (role !== 'worker') return null;
    if (this.limit.mb === null || this.age() > STALE_MS) return this.limit.problem;
    return overLimit(this.limit.mb, this.host.running().map((s) => ({ name: s.name, memBytes: memoryOf(this.last?.procs.get(s.id) ?? []) })));
  }

  private age(): number { return this.last ? performance.now() - this.last.at : Infinity; }

  private async tick(): Promise<void> {
    const from = performance.now();
    if (await this.read()) this.report(this.last!);
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), Math.max(this.everyMs, SHARE * (performance.now() - from)));
    this.timer.unref();
  }

  /** One reading at a time: whoever asks while one is under way gets that one. False: it failed, and `last` is as it was. */
  private read(): Promise<boolean> {
    this.reading ??= this.take().then(() => { this.failing = false; return !this.stopped; }, (e: unknown) => {
      if (!this.failing && !this.stopped) console.error(`[fleet-node] cannot read what the sessions take: ${e instanceof Error ? e.message : e}`);
      this.failing = true;
      return false;
    }).finally(() => { this.reading = null; });
    return this.reading;
  }

  private async take(): Promise<void> {
    const from = performance.now();
    const sessions = this.host.running();
    if (!sessions.length) this.reader.rest();
    const [table, machine] = await Promise.all([sessions.length ? this.reader.processes() : new Map<number, ProcUse>(), this.reader.machine()]);
    const at = performance.now();
    this.last = { at, tookMs: at - from, procs: sessionProcs(table, sessions, this.last?.procs ?? new Map()), machine };
  }

  private report(t: Taken): void {
    const before = this.sent;
    this.sent = t;
    const elapsed = t.at - (before?.at ?? 0);
    this.host.send({
      at: now(),
      tookMs: Math.round(t.tookMs),
      node: {
        memMb: mb(t.machine.memBytes), totalMb: mb(t.machine.totalBytes), cores: t.machine.cores,
        cpuPct: before && Math.max(0, Math.round(((t.machine.cpuMs - before.machine.cpuMs) / elapsed) * 100)),
        sessionsMb: mb([...t.procs.values()].reduce((n, p) => n + memoryOf(p), 0)), limitMb: this.limit.mb,
      },
      sessions: [...t.procs].map(([sessionId, own]) => {
        const was = before?.procs.get(sessionId);
        return { sessionId, memMb: mb(memoryOf(own)), cpuPct: was ? cpuPct(own, was, elapsed) : null, procs: own.length };
      }),
    });
  }
}
