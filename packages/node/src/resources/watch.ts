// Reads what the sessions take every 10 s while the node runs (O-12), one question to the operating system for all of them,
// sends it to the hub, and answers whether new work may start under the owner's limit. A question that is slow or fails
// never holds the daemon: readings come one at a time and none is sent for a failed one. A limit is never lifted by one:
// the last reading holds for 2 minutes, and after that new work is refused until there is another. A start asks for no
// reading and waits for none: it is judged on the last one, and what started since holds a place until it has grown (rules.ts).
import type { ResourceReading, SessionRole } from '@fleet/protocol';
import { now, safely } from '../util.ts';
import { QUERY_MS, type MachineUse, type ProcUse, type ReadingListener, type ResourceReader } from './port.ts';
import { cpuPct, firstSentence, isLeftover, isYoung, mb, memoryOf, nextReadingIn, overLimit, sessionProcs, unmeasured, type MemoryLimit } from './rules.ts';

const EVERY_MS = 10_000;
/** The limit is not judged on a reading older than this, which is past the slowest one that still works. */
const STALE_MS = 120_000;

export interface ResourceHost {
  /**
   * The sessions whose claude runs now or is being replaced: its name (null: a hidden one), its pid (-1: none yet) and when
   * it started (performance.now). `outlived`: its stop is over, and it runs on.
   */
  running(): Array<{ id: string; name: string | null; pid: number; startedAt: number; outlived?: boolean }>;
  send(reading: ResourceReading): void;
  /** Goes by each reading too. A fault of its own costs the reading and the limit nothing. */
  beside?: ReadingListener;
}

/** One answer of the operating system. `at`: milliseconds on a clock that never jumps. `table`: every process, null when they were not asked for. */
interface Taken { at: number; tookMs: number; table: Map<number, ProcUse> | null; procs: Map<string, ProcUse[]>; machine: MachineUse }

export class ResourceWatch {
  private last: Taken | null = null;
  /** When what the sessions take was last known: the last reading, or the start of the watch. */
  private readAt = performance.now();
  /** The one last sent to the hub: CPU is what was used since then. */
  private sent: Taken | null = null;
  /** The question the system has not answered yet, one given up included. */
  private asked: Promise<Taken> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  /** What the last reading failed with; null once one works. */
  private failure: string | null = null;

  constructor(private readonly reader: ResourceReader, private readonly host: ResourceHost, private readonly limit: MemoryLimit = { mb: null, problem: null }, private readonly everyMs = EVERY_MS) {}

  start(): void { void this.tick(); }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.reader.rest();
  }

  /** What is wrong with a limit the owner wrote (rules.ts limitsOf): it refuses new work however much room there is. */
  get unreadable(): string | null { return this.limit.problem; }

  /**
   * Why a session with this role may not start now, or null. Only new work is refused: never the supervisor (the owner
   * reaches the fleet through her, and frees memory by asking her), nor a login or a usage check (short, and what makes an
   * account usable), nor a reader (one at a time on a node, which account-book.ts holds; over in minutes, with no tool to
   * grow by). A session counts as what it took in the last reading, and one that started less than a minute before that, or
   * since, holds a place (rules.ts overLimit). Where nothing runs there is nothing to measure, and nothing is refused.
   */
  refusal(role: SessionRole): string | null {
    if (role !== 'worker') return null;
    if (this.limit.mb === null) return this.limit.problem;
    const running = this.host.running();
    const unread = performance.now() - this.readAt;
    if (running.length && unread > STALE_MS) return unmeasured(this.limit.mb, unread, this.failure);
    const last = this.last;
    return overLimit(this.limit.mb, running.map((s) => {
      const own = last?.procs.get(s.id);
      return { name: s.name, memBytes: memoryOf(own ?? []), young: !last || !own || isYoung(s.startedAt, last.at), leftover: s.name === null && isLeftover(s.startedAt, performance.now(), !!s.outlived) };
    }));
  }

  private async tick(): Promise<void> {
    const from = performance.now();
    if (await this.read()) this.report(this.last!);
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), nextReadingIn(performance.now() - from, this.everyMs));
    this.timer.unref();
  }

  /** One reading, as `tick` takes them in turn. False: it failed, and `last` is as it was. */
  async read(): Promise<boolean> {
    try { this.last = await this.answer(); } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (this.failure === null && !this.stopped) console.error(`[fleet-node] cannot read what the sessions take: ${why}`);
      this.failure = why;
      return false;
    }
    this.readAt = this.last.at;
    this.failure = null;
    if (this.stopped) return false;
    const { table, machine } = this.last;
    safely('what goes by the reading', () => this.host.beside?.read(table, machine));
    return true;
  }

  /**
   * What the system says, or a failure once QUERY_MS have gone, whatever part of the reading stalls. One given up cannot be
   * called back, and may hold one of the few threads Node reads files with: until it ends no other is asked, and its answer
   * is dropped.
   */
  private async answer(): Promise<Taken> {
    const late = () => new Error(`no answer in ${QUERY_MS / 1000} s`);
    if (this.asked) throw late();
    this.asked = this.take().finally(() => { this.asked = null; });
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(late()), QUERY_MS); });
    try { return await Promise.race([this.asked, deadline]); } finally { clearTimeout(timer); }
  }

  private async take(): Promise<Taken> {
    const from = performance.now();
    const sessions = this.host.running();
    let named = false;
    safely('what goes by the reading', () => { named = this.host.beside?.begin() ?? false; });
    const asks = named || sessions.length > 0;
    if (!asks) this.reader.rest();
    const [table, machine] = await Promise.all([asks ? this.reader.processes(named) : null, this.reader.machine()]);
    const at = performance.now();
    const procs = sessionProcs(table ?? new Map(), sessions, this.last?.procs ?? new Map());
    await this.reader.weigh?.([...procs.values()].flat());
    return { at, tookMs: performance.now() - from, table, procs, machine };
  }

  private report(t: Taken): void {
    const before = this.sent;
    this.sent = t;
    const elapsed = t.at - (before?.at ?? 0);
    const refused = this.refusal('worker');
    this.host.send({
      at: now(),
      tookMs: Math.round(t.tookMs),
      node: {
        memMb: mb(t.machine.memBytes), totalMb: mb(t.machine.totalBytes), cores: t.machine.cores,
        cpuPct: before && Math.max(0, Math.round(((t.machine.cpuMs - before.machine.cpuMs) / elapsed) * 100)),
        sessionsMb: mb([...t.procs.values()].reduce((n, p) => n + memoryOf(p), 0)), limitMb: this.limit.mb,
        refuses: refused && firstSentence(refused),
      },
      sessions: [...t.procs].map(([sessionId, own]) => {
        const was = before?.procs.get(sessionId);
        return { sessionId, memMb: mb(memoryOf(own)), cpuPct: was ? cpuPct(own, was, elapsed) : null, procs: own.length };
      }),
    });
  }
}
