// What the resources folder asks of an operating system (linux.ts, macos.ts and windows.ts answer it, a fake in tests), and
// who else goes by its answer (presence/), so that the system is asked once for all.
import os from 'node:os';

/** One process, as the operating system reports it now. Times are totals since it started. */
export interface ProcUse {
  pid: number;
  ppid: number;
  /** Its process group; 0 on Windows, which has none. */
  pgid: number;
  /** When it started, in the system's own unit: with the pid it names one process for good (pids are reused). */
  started: number;
  /** Memory it holds for itself, in RAM or paged out, shared program files left out (weigh: each page once); on macOS, all it has in RAM. */
  memBytes: number;
  cpuMs: number;
  /** CPU of its children that ended, where the system adds it up (Linux); else 0. */
  endedCpuMs: number;
  /** Its program's file, without the folder: only where it was asked for, and the system says. It never leaves the computer (presence/). */
  name?: string;
}

/** The computer, or the container the node runs in where that has a limit. `cpuMs` is a running total of all cores. */
export interface MachineUse { memBytes: number; totalBytes: number; cpuMs: number; cores: number }

export interface ResourceReader {
  /** Every process of this computer, in one query; `named`: with each one's `name`. Rejects when the query fails, or has no answer in time. */
  processes(named?: boolean): Promise<Map<number, ProcUse>>;
  machine(): Promise<MachineUse>;
  /**
   * Where `processes` counts a page that several processes share whole in each (Linux): puts in `memBytes` what each holds
   * with such a page split among them, so that they can be added up. Costs more, so only a session's own are asked about.
   */
  weigh?(own: ProcUse[]): Promise<void>;
  /** No question for now: lets go of what it keeps between two (a helper process). The next one starts it again. */
  rest(): void;
}

/** Who else goes by each reading of the watch. */
export interface ReadingListener {
  /** A reading begins. True: the processes are asked for with their names, also while no session runs. */
  begin(): boolean;
  /** What the system answered, never for a question that failed or was given up. `table` null: the processes were not asked for. */
  read(table: ReadonlyMap<number, ProcUse> | null, machine: MachineUse): void;
}

/** No answer in this long is a failed query, and a reading that took longer a failed one (watch.ts). */
export const QUERY_MS = 5000;

/** The computer's CPU and memory as Node itself reports them, without a query. */
export function osMachine(): MachineUse {
  const cpus = os.cpus();
  const cpuMs = cpus.reduce((ms, c) => ms + c.times.user + c.times.nice + c.times.sys + c.times.irq, 0);
  return { memBytes: os.totalmem() - os.freemem(), totalBytes: os.totalmem(), cpuMs, cores: cpus.length };
}
