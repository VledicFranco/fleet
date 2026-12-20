// The rules of what a session takes (O-12; pure): which processes are its own, how much CPU they used between two
// readings, and when the sessions together are past the owner's limit, with the words a refused start gets.
import { treeOf } from '@fleet/terminal';
import type { ProcUse } from './port.ts';

const MB = 1024 * 1024;
export const mb = (bytes: number) => Math.round(bytes / MB);
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
export const memoryOf = (procs: ProcUse[]) => sum(procs.map((p) => p.memBytes));

/**
 * Each session's processes: its claude, what that started (@fleet/terminal's treeOf), and what was the session's in the
 * reading before and still runs though its parent ended (a server left running by a shell that exited). A process counts
 * once; a session whose claude is not there any more is left out.
 */
export function sessionProcs(table: Map<number, ProcUse>, sessions: Array<{ id: string; pid: number }>, before: ReadonlyMap<string, ProcUse[]>): Map<string, ProcUse[]> {
  const out = new Map<string, ProcUse[]>();
  const taken = new Set<number>();
  for (const { id, pid } of sessions) {
    if (!table.has(pid)) continue;
    const known = (before.get(id) ?? []).filter((p) => table.get(p.pid)?.started === p.started).map((p) => p.pid);
    const own: ProcUse[] = [];
    for (const root of new Set([pid, ...known])) {
      for (const p of [table.get(root)!, ...treeOf(table, root)]) if (!taken.has(p.pid)) { taken.add(p.pid); own.push(p); }
    }
    out.set(id, own);
  }
  return out;
}

/**
 * CPU between two readings in % of one core. A process that is new counts whole. One that ended counts only where its
 * parent was given its time (Linux: endedCpuMs), less what the reading before showed of it; elsewhere a command that
 * started and ended between two readings is not seen.
 */
export function cpuPct(now: ProcUse[], before: ProcUse[], elapsedMs: number): number {
  const was = new Map(before.map((p) => [p.pid, p]));
  let running = 0;
  let ended = 0;
  for (const p of now) {
    const b = was.get(p.pid);
    const same = b?.started === p.started ? b : undefined;
    running += p.cpuMs - (same?.cpuMs ?? 0);
    ended += p.endedCpuMs - (same?.endedCpuMs ?? 0);
    if (same) was.delete(p.pid);
  }
  for (const gone of was.values()) ended -= gone.cpuMs + gone.endedCpuMs;
  return Math.round(((running + Math.max(0, ended)) / elapsedMs) * 100);
}

/** The owner's limit on the memory of all sessions together, or what is wrong with the one they wrote. */
export interface MemoryLimit { mb: number | null; problem: string | null }

/** FLEET_MAX_MEMORY_MB. Unset: no limit. One that cannot be read starts no new work: a typo never lifts a limit. */
export function memoryLimitOf(raw: string | undefined): MemoryLimit {
  const s = raw?.trim();
  if (!s) return { mb: null, problem: null };
  if (/^[1-9]\d*$/.test(s)) return { mb: Number(s), problem: null };
  return { mb: null, problem: `FLEET_MAX_MEMORY_MB=${s} is not a whole number of MB, 1 or more: no new work starts on this node until it is fixed` };
}

/** Why no new work may start, or null: the sessions together take more than the limit. "cap reached" makes it the hub's 409. */
export function overLimit(limitMb: number, sessions: Array<{ name: string; memBytes: number }>): string | null {
  const used = sum(sessions.map((s) => s.memBytes));
  if (used <= limitMb * MB) return null;
  const most = [...sessions].sort((a, b) => b.memBytes - a.memBytes).slice(0, 3).map((s) => `${s.name.replace(/\s+/g, ' ').slice(0, 60)} ${mb(s.memBytes)} MB`);
  return `node memory cap reached: its sessions take ${mb(used)} MB and may take ${limitMb} MB together (FLEET_MAX_MEMORY_MB). The most: ${most.join(', ')}. Stop one to start another`;
}
