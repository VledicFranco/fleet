// macOS: one `ps` for every process and one `vm_stat` for the computer, at each reading. `ps` gives resident memory, which
// counts a program's shared pages in each process that has it open, so a session reads higher here than on Linux or
// Windows, and the limit refuses a little earlier. It has no figure for what macOS compressed or swapped out, so on a Mac
// that runs short a session reads lower than it takes.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { osMachine, QUERY_MS, type ProcUse, type ResourceReader } from './port.ts';

/** C: dates and decimals the parser knows, whatever the owner's language; and none of the node's secrets. */
const run = (file: string, args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(file, args, { env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, maxBuffer: 32 << 20, timeout: QUERY_MS }, (err, out) => { if (err) reject(err); else resolve(out); });
});

/** "1-02:03:04", "63:04.50" or "0:00.07" as milliseconds. */
export function cpuTimeMs(t: string): number {
  const [, days, rest] = /^(?:(\d+)-)?(.*)$/.exec(t)!;
  return Math.round((Number(days ?? 0) * 86_400 + rest.split(':').reduce((s, x) => s * 60 + Number(x), 0)) * 1000);
}

/** `ps -A -o pid=,ppid=,pgid=,rss=,time=,lstart=`: rss in KB, lstart as "Mon Jan  5 10:00:00 2026"; behind it, where asked for, `comm=`, the program's file with its folder. */
export function psTable(out: string): Map<number, ProcUse> {
  const table = new Map<number, ProcUse>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)(?:\s+(\S.*?))?\s*$/.exec(line);
    if (!m) continue;
    table.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), started: Date.parse(m[6]), memBytes: Number(m[4]) * 1024, cpuMs: cpuTimeMs(m[5]), endedCpuMs: 0, ...(m[7] ? { name: path.posix.basename(m[7]) } : {}) });
  }
  return table;
}

/** Memory used as Activity Monitor says it: programs' own pages, less what they said can go, the system's and the compressed. */
export function usedBytes(vmStat: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]);
  const pages = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)\\.`, 'm').exec(vmStat)?.[1]);
  const used = (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page;
  return Number.isFinite(used) ? used : null;
}

export function macosReader(): ResourceReader {
  return {
    // -ww: the names whole, however long.
    async processes(named = false) { return psTable(await run('/bin/ps', ['-A', ...(named ? ['-ww'] : []), '-o', `pid=,ppid=,pgid=,rss=,time=,lstart=${named ? ',comm=' : ''}`])); },
    async machine() {
      const all = osMachine();
      // Node's own "free" leaves out what macOS would give back at once, and reads almost full on any Mac.
      return { ...all, memBytes: usedBytes(await run('/usr/bin/vm_stat', [])) ?? all.memBytes };
    },
    rest() { /* keeps nothing */ },
  };
}
