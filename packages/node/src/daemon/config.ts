// How a daemon is set up: built from the environment by main.ts (docs/spec.md «Configuration»), by hand in tests.
import type { MemoryLimit } from '../resources/index.ts';
import type { KeeperPort } from './update.ts';

export interface DaemonConfig {
  name: string;
  dataDir: string;
  hubUrl: string;
  nodeToken: string;
  roots: string[];
  claudeBin: string;
  maxSessions: number;
  accountTemplate?: string | null;
  version: string;
  /** Hub link keep-alive: ping interval; a link silent for two intervals is dropped and redialled. */
  heartbeatMs?: number;
  /** The release this daemon runs (ADR-006), or null for a source checkout. */
  release?: string | null;
  /** The keeper that runs this daemon, if one does: it builds releases and restarts the node into them. */
  keeper?: KeeperPort | null;
  /**
   * A new release in its keeper's canary: until it is committed, a resumed session that dies unasked stays saved as it
   * was, so that the release before, started again on a rollback, resumes it.
   */
  onTrial?: boolean;
  /** FLEET_MAX_MEMORY_MB: the memory all sessions may take together; past it no new worker starts (O-12). Absent: no limit. */
  memoryLimit?: MemoryLimit;
  /** FLEET_BROWSER: the browser a session's `@playwright/mcp` runs (ADR-010); null for its default. */
  browser?: string | null;
}

/**
 * FLEET_MAX_SESSIONS: unset or blank, 8; a whole number, 0 or more, that many. Anything else starts no new
 * session and says why, as FLEET_MAX_MEMORY_MB does: a typo never lifts the cap.
 */
export function sessionCapOf(raw: string | undefined): { max: number; problem: string | null } {
  const s = raw?.trim();
  if (!s) return { max: 8, problem: null };
  if (/^\d+$/.test(s)) return { max: Number(s), problem: null };
  return { max: 0, problem: `FLEET_MAX_SESSIONS=${s} is not a whole number, 0 or more: no new session starts on this node until it is fixed` };
}

/** The longest a Node.js timer waits: past it, as for a value that is no number, setInterval fires every millisecond. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** FLEET_HEARTBEAT_MS: unset or blank, 15 s; a number of milliseconds, 100 at least. Anything else is said, and 15 s. */
export function heartbeatOf(raw: string | undefined): { ms: number; problem: string | null } {
  const s = raw?.trim();
  if (!s) return { ms: 15_000, problem: null };
  const n = Number(s);
  if (Number.isFinite(n) && n >= 0 && n <= LONGEST_TIMER_MS) return { ms: Math.max(100, n), problem: null };
  return { ms: 15_000, problem: `FLEET_HEARTBEAT_MS=${s} is not a number from 0 to ${LONGEST_TIMER_MS}: using 15000` };
}
