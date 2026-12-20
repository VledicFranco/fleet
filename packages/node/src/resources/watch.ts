// Reads what the sessions take every 10 s while the node runs (O-12), one question to the operating system for all of them,
// sends it to the hub, and answers whether new work may start under the owner's limit. A question that is slow or fails
// never holds the daemon: readings come one at a time and none is sent for a failed one. A limit is never lifted by one:
// the last reading holds for 2 minutes, and after that new work is refused until there is another. However much work is
// asked for, reading stays a small part of the time, and what just started holds a place until it has grown (rules.ts).
import type { ResourceReading, SessionRole } from '@fleet/protocol';
import { now } from '../util.ts';
import { QUERY_MS, type MachineUse, type ProcUse, type ResourceReader } from './port.ts';
import { cpuPct, firstSentence, isYoung, mb, memoryOf, nextReadingIn, overLimit, sessionProcs, unmeasured, type MemoryLimit } from './rules.ts';

const EVERY_MS = 10_000;
/** How long a start under a limit waits for its own reading, at most. */
const WAIT_MS = 3000;
/** The limit is not judged on a reading older than this, which is past the slowest one that still works. */
const STALE_MS = 120_000;

export interface ResourceHost {
  /** The sessions whose claude runs now or is being replaced, with its pid (-1: none yet) and when it started (performance.now). */
  running(): Array<{ id: string; name: string; pid: number; startedAt: number }>;
  send(reading: ResourceReading): void;
}

/** One answer of the operating system. `at`: milliseconds on a clock that never jumps. */
interface Taken { at: number; tookMs: number; procs: Map<string, ProcUse[]>; machine: MachineUse }

export class ResourceWatch {
  private last: Taken | null = null;
  /** When what the sessions take was last known: the last reading, or the start of the watch. */
  private readAt = performance.now();
  /** The one last sent to the hub: CPU is what was used since then. */
  private sent: Taken | null = null;
  private reading: Promise<boolean> | null = null;
  /** The question the system has not answered yet, one given up included. */
  private asked: Promise<Taken> | null = null;
  /** Before this a start is judged on the last reading: another would take more than its share of the time (rules.ts). */
  private restUntil = 0;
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

  /**
   * Before a start, when there is a limit to hold: a reading of now (it costs far less than a start), or the last one
   * while that is younger than twenty times what it took, so that many starts asked for in a row, refused or not, do not
   * keep the computer reading. Never rejects, and gives up after WAIT_MS.
   */
  async fresh(): Promise<void> {
    if (this.limit.mb === null || performance.now() < this.restUntil) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.read(), new Promise<void>((r) => { timer = setTimeout(r, WAIT_MS); })]);
    clearTimeout(timer);
  }

  /**
   * Why a session with this role may not start now, or null. Only new work is refused: never the supervisor (the owner
   * reaches the fleet through her, and frees memory by asking her), nor a login or a usage check (short, and what makes an
   * account usable). A session counts as what it took in the last reading, and one that started less than a minute before
   * that, or since, holds a place (rules.ts overLimit). Where nothing runs there is nothing to measure, and nothing is
   * refused.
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
      return { name: s.name, memBytes: memoryOf(own ?? []), young: !last || !own || isYoung(s.startedAt, last.at) };
    }));
  }

  private async tick(): Promise<void> {
    const from = performance.now();
    if (await this.read()) this.report(this.last!);
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), nextReadingIn(performance.now() - from, this.everyMs));
    this.timer.unref();
  }

  /** One reading at a time: whoever asks while one is under way gets that one. False: it failed, and `last` is as it was. */
  private read(): Promise<boolean> {
    if (this.reading) return this.reading;
    const from = performance.now();
    this.reading = this.answer().then((t) => { this.last = t; this.readAt = t.at; this.failure = null; return !this.stopped; }, (e: unknown) => {
      const why = e instanceof Error ? e.message : String(e);
      if (this.failure === null && !this.stopped) console.error(`[fleet-node] cannot read what the sessions take: ${why}`);
      this.failure = why;
      return false;
    }).finally(() => {
      this.reading = null;
      const end = performance.now();
      this.restUntil = end + nextReadingIn(end - from, 0);
    });
    return this.reading;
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
    if (!sessions.length) this.reader.rest();
    const [table, machine] = await Promise.all([sessions.length ? this.reader.processes() : new Map<number, ProcUse>(), this.reader.machine()]);
    const at = performance.now();
    const procs = sessionProcs(table, sessions, this.last?.procs ?? new Map());
    await this.reader.weigh?.([...procs.values()].flat());
    return { at, tookMs: performance.now() - from, procs, machine };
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
