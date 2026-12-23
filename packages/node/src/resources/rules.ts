// The rules of what a session takes (O-12; pure): which processes are its own, how much CPU they used between two
// readings, and when the sessions together are past the owner's limit, with the words a refused start gets.
import { LEFT_OVER, numberEnv, ROOM_OPENS } from '@fleet/protocol';
import { treesOf } from '@fleet/terminal';
import type { ProcUse } from './port.ts';

const MB = 1024 * 1024;
export const mb = (bytes: number) => Math.round(bytes / MB);
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
export const memoryOf = (procs: ProcUse[]) => sum(procs.map((p) => p.memBytes));

/**
 * Each session's processes: its claude, what that started (@fleet/terminal's treesOf), and what was the session's in the
 * reading before and still runs though its parent ended (a server left running by a shell that exited). A process counts
 * once; a session whose claude is not there any more is left out.
 */
export function sessionProcs(table: Map<number, ProcUse>, sessions: Array<{ id: string; pid: number }>, before: ReadonlyMap<string, ProcUse[]>): Map<string, ProcUse[]> {
  const known = (id: string) => (before.get(id) ?? []).filter((p) => table.get(p.pid)?.started === p.started).map((p) => p.pid);
  return treesOf(table, sessions.filter((s) => table.has(s.pid)).map((s) => ({ id: s.id, roots: [s.pid, ...known(s.id)] })));
}

/** A reading takes a twentieth of the time at most: where one takes a second, the next comes 20 s later. */
const SHARE = 20;
/**
 * The longest wait for the next reading: what one that is given up after 5 s gives. The computer may have slept through
 * a reading, which then looks hours long.
 */
const LONGEST_MS = 100_000;
export const nextReadingIn = (tookMs: number, everyMs: number) => Math.min(LONGEST_MS, Math.max(everyMs, SHARE * tookMs));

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

/** The owner's limit on the memory of all sessions together, or, with no figure, what is wrong with a limit they wrote: no new work starts then. */
export interface MemoryLimit { mb: number | null; problem: string | null }

// Every refusal below but that of a session cap which cannot be read opens with one of ROOM_OPENS (@fleet/protocol room.ts), which says its kind to whoever reads it: the hub answers those words with a 409 and makes a task wait
// (errors.ts noRoom), and gives a task's reason only the first sentence. So what is not Fleet's own words (a session's
// name, the system's error) comes after it.

const unreadable = (opens: string, what: string) => `${opens}: ${what}. No new work starts on this node until it is fixed`;

/** FLEET_MAX_MEMORY_MB. Unset: no limit. One that cannot be read starts no new work: a typo never lifts a limit. */
export function memoryLimitOf(raw: string | undefined): MemoryLimit {
  let problem: string | null = null;
  const mb = numberEnv({ FLEET_MAX_MEMORY_MB: raw }, 'FLEET_MAX_MEMORY_MB', { min: 1, max: 1_000_000, whole: true, unit: 'MB' }, (what) => { problem = unreadable(ROOM_OPENS.unreadable, what); });
  return { mb: mb ?? null, problem };
}

/**
 * Both limits of the node as the owner wrote them. FLEET_MAX_SESSIONS unset is 8. One that cannot be read starts no new work, as
 * FLEET_MAX_MEMORY_MB does (the memory limit carries its problem, so every place that says why says this too), and 8 holds
 * meanwhile for what that never refuses, Lysica. `problems`: what to say in the log.
 */
export function limitsOf(env: Readonly<Record<string, string | undefined>>): { maxSessions: number; memoryLimit: MemoryLimit; problems: string[] } {
  const problems: string[] = [];
  const maxSessions = numberEnv(env, 'FLEET_MAX_SESSIONS', { min: 0, max: 1000, whole: true }, (what) => problems.push(unreadable('node session cap unreadable', what))) ?? 8;
  const memory = memoryLimitOf(env.FLEET_MAX_MEMORY_MB);
  const memoryLimit = problems.length ? { mb: null, problem: problems[0] } : memory;
  if (memory.problem) problems.push(memory.problem);
  return { maxSessions, memoryLimit, problems };
}

const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);

/** The part of a refusal that is Fleet's own words and figures, with no session's name. */
export const firstSentence = (refusal: string) => refusal.split('. ', 1)[0];

/** A session is young until a reading taken this long after its claude started: before that, what it takes says little. */
const YOUNG_MS = 60_000;
export const isYoung = (startedAt: number, readAt: number) => readAt - startedAt < YOUNG_MS;
/** Longer than any check of Fleet's own lasts, with a margin: a reader is over in some 210 s, a usage check sooner (docs/spec.md, «What sessions take»). */
const CHECK_MS = 240_000;
/** Whether a hidden session no longer ends by itself: its stop is over and it runs on (on Windows a stop does not end `claude` yet), or it is older than any check lasts. */
export const isLeftover = (startedAt: number, at: number, outlived: boolean) => outlived || at - startedAt >= CHECK_MS;
/**
 * The least a young session counts as. A claude holds a few MB as it starts and some 430 MB at work (one measured, on
 * Windows), and what it runs comes on top.
 */
const YOUNG_MB = 700;

/**
 * Why no new work may start, or null: the sessions together take more than the limit, or will once the young ones have
 * grown. A young one holds a place: it counts as what the others take on average, YOUNG_MB at least. Else every start
 * asked for within seconds would pass, each before the one before it had grown. A hidden one (`name` null) counts and is
 * not named: whoever is told could not find it. Where the limit holds without those that can still end by themselves, the
 * refusal says to wait for that. One that no longer does (`leftover`, isLeftover) is waited for in vain, so where it is what
 * passes the limit the refusal says that it did not end, and what ends it.
 */
export function overLimit(limitMb: number, sessions: Array<{ name: string | null; memBytes: number; young: boolean; leftover?: boolean }>): string | null {
  const used = sum(sessions.map((s) => s.memBytes));
  if (used > limitMb * MB) {
    const named = sessions.filter((s) => s.name !== null).sort((a, b) => b.memBytes - a.memBytes);
    const passes = (some: typeof sessions) => sum(some.map((s) => s.memBytes)) > limitMb * MB;
    const [opens, then] = passes(named)
      ? [`${ROOM_OPENS.reached}: `, `The most: ${named.slice(0, 3).map((s) => `${oneLine(s.name!, 60)} ${mb(s.memBytes)} MB`).join(', ')}. Stop one to start another`]
      : passes(sessions.filter((s) => s.name !== null || s.leftover))
        // Stopping a session makes room only where those checks alone are within the limit.
        ? [`${ROOM_OPENS.reached}: ${LEFT_OVER}`, `Restart that computer to end the check${passes(sessions.filter((s) => s.leftover)) ? '' : ', or stop a session there'}`]
        : [`${ROOM_OPENS.held}: `, "A short check of Fleet's own is running, and ends by itself. Ask again in a few minutes"];
    return `${opens}its sessions take ${mb(used)} MB and may take ${limitMb} MB together (FLEET_MAX_MEMORY_MB). ${then}`;
  }
  const grown = sessions.filter((s) => !s.young).map((s) => s.memBytes);
  const place = Math.max(YOUNG_MB * MB, grown.length ? sum(grown) / grown.length : 0);
  const counted = sum(sessions.map((s) => (s.young ? Math.max(place, s.memBytes) : s.memBytes)));
  if (counted <= limitMb * MB) return null;
  return `${ROOM_OPENS.held}: its sessions take ${mb(used)} MB and may take ${limitMb} MB together (FLEET_MAX_MEMORY_MB), but ${sessions.length - grown.length} just started and will grow, so they count as ${mb(counted)} MB for now. Ask again in a minute`;
}

/** Why no new work may start under a limit that cannot be held: what the sessions take was not read for `unreadMs`. */
export function unmeasured(limitMb: number, unreadMs: number, failure: string | null): string {
  return `${ROOM_OPENS.unmeasured}: its sessions may take ${limitMb} MB together (FLEET_MAX_MEMORY_MB), and what they take could not be read for ${Math.floor(unreadMs / 60_000)} min. ${failure ? `The system said: ${oneLine(failure, 200)}. ` : ''}No new work starts on this node until it can be read, or the limit is unset`;
}
