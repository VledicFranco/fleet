// Linux: every process from /proc, with no process started for it (about 6 ms for 300 processes). Memory is what a
// process keeps of its own, in RAM or swapped out: a computer that runs short swaps sessions out, and they take no less
// for it. `status` says it for every process (RssAnon + RssShmem + VmSwap), but whole in each of those that share a page: a
// 400 MB program forked 8 times read 3,614 MB. So a session's own are weighed from `smaps_rollup`, where a shared page is
// split among them: 413 MB, the kernel's own figure for that container. In a container (or under a systemd limit) the
// computer is the cgroup that is limited: its memory less the file cache it can drop, as `docker stats` counts it, and its
// CPU (cgroup v2 only; on a v1 host the figures are the whole computer's).
import fs from 'node:fs';
import path from 'node:path';
import { osMachine, type MachineUse, type ProcUse, type ResourceReader } from './port.ts';

/** The kernel counts CPU time in hundredths of a second for programs (USER_HZ), on every processor Node runs on. */
const TICK_MS = 10;
/** Reads of /proc are in memory and take microseconds, but there can be thousands: the daemon gets a turn after this many. */
const SLICE = 200;

const text = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** One process from its `stat` and `status`, or null for text that is neither (it ended between the two reads). */
export function procOf(stat: string, status: string): ProcUse | null {
  // "pid (name) state ppid pgrp …": the name may hold spaces and parentheses, so the fields count from the last ")".
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const kb = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(status)?.[1] ?? 0);
  const p: ProcUse = {
    pid: parseInt(stat, 10), ppid: Number(f[1]), pgid: Number(f[2]), started: Number(f[19]),
    memBytes: (kb('RssAnon') + kb('RssShmem') + kb('VmSwap')) * 1024, cpuMs: (Number(f[11]) + Number(f[12])) * TICK_MS, endedCpuMs: (Number(f[13]) + Number(f[14])) * TICK_MS,
  };
  return Object.values(p).every(Number.isFinite) ? p : null;
}

/** The program's file, from where `/proc/<pid>/exe` leads: a file replaced since the program started (an update) is marked behind its name. */
export const nameOf = (exe: string): string => path.posix.basename(exe.replace(/ \(deleted\)$/, ''));
/** Not `cmdline`: that waits for the process, and one that is stuck would hold the daemon's own thread. */
const exeOf = (dir: string): string | null => { try { return fs.readlinkSync(path.join(dir, 'exe')); } catch { return null; } }; // the kernel's own thread, or another user's

/**
 * What a process holds, from its `smaps_rollup`: its part of each page it shares. Null where that does not say it: an
 * older kernel, or a process the node may not look into (another user's, a browser's sandboxed one), which keeps `status`'s.
 */
export function weightOf(rollup: string): number | null {
  const kb = ['Pss_Anon', 'Pss_Shmem', 'SwapPss'].map((key) => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(rollup)?.[1] ?? NaN));
  const bytes = (kb[0] + kb[1] + kb[2]) * 1024;
  return Number.isNaN(bytes) ? null : bytes;
}

/** The cgroups this process is in, its own first and then each one above it, as folders of `root`. */
function cgroups(proc: string, root: string): string[] {
  const own = /^0::(\/.*)$/m.exec(text(path.join(proc, 'self/cgroup')) ?? '')?.[1] ?? '/';
  const out = [];
  for (let dir = own; ; dir = path.posix.dirname(dir)) { out.push(path.join(root, dir)); if (dir === '/') return out; }
}

const field = (stat: string | null, key: string): number | null => { const m = new RegExp(`^${key} (\\d+)$`, 'm').exec(stat ?? ''); return m && Number(m[1]); };

/** `all`, with the memory and the CPU of the nearest cgroup that limits each in place of the computer's. */
export function limited(all: MachineUse, proc: string, root: string): MachineUse {
  const out = { ...all };
  const groups = cgroups(proc, root);
  for (const dir of groups) {
    const max = Number(text(path.join(dir, 'memory.max'))?.trim() || NaN); // "max": no limit
    const used = Number(text(path.join(dir, 'memory.current'))?.trim() || NaN);
    if (!(max < all.totalBytes) || Number.isNaN(used)) continue;
    out.totalBytes = max;
    out.memBytes = Math.max(0, used - (field(text(path.join(dir, 'memory.stat')), 'inactive_file') ?? 0));
    break;
  }
  for (const dir of groups) {
    const [quota, period] = (text(path.join(dir, 'cpu.max')) ?? '').trim().split(' ').map(Number);
    const usec = field(text(path.join(dir, 'cpu.stat')), 'usage_usec');
    if (!(quota / period < all.cores) || usec === null) continue;
    out.cores = quota / period;
    out.cpuMs = usec / 1000;
    break;
  }
  return out;
}

export function linuxReader(proc = '/proc', cgroup = '/sys/fs/cgroup'): ResourceReader {
  return {
    async processes(named = false) {
      const table = new Map<number, ProcUse>();
      const pids = fs.readdirSync(proc).filter((d) => /^\d+$/.test(d));
      for (let i = 0; i < pids.length; i += SLICE) {
        if (i) await new Promise((r) => setImmediate(r));
        for (const pid of pids.slice(i, i + SLICE)) {
          const p = procOf(text(path.join(proc, pid, 'stat')) ?? '', text(path.join(proc, pid, 'status')) ?? '');
          if (!p) continue;
          const exe = named && exeOf(path.join(proc, pid));
          table.set(p.pid, exe ? { ...p, name: nameOf(exe) } : p);
        }
      }
      if (!table.size) throw new Error(`nothing to read in ${proc}`);
      return table;
    },
    async machine() { return limited(osMachine(), proc, cgroup); },
    // The kernel walks all of a process's memory for this (1 to 9 ms each): off the daemon's thread, and one at a time.
    async weigh(own) {
      for (const p of own) p.memBytes = weightOf(await fs.promises.readFile(path.join(proc, String(p.pid), 'smaps_rollup'), 'utf8').catch(() => '')) ?? p.memBytes;
    },
    rest() { /* keeps nothing */ },
  };
}
