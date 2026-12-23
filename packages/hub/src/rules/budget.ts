// The supervisor's budget (V-4): how many workers it may have running at once, how many it may start in an hour, and
// how many Gemini studio calls it may make in a day (ADR-005 leaves her spending to this). Pure: the counts come from
// its own records and the starts in flight (fleet/budget.ts). Unset limits cap nothing; the owner is never limited.
import { numberEnv } from '@fleet/protocol';

/** The owner's limits on the supervisor; a limit left out caps nothing. */
export interface SupervisorLimits {
  /** Worker sessions started for it (a spawn, a restart, a task it filed) running at once, its tasks' waiting included. */
  workers?: number;
  /** Sessions and tasks it starts in any 60 minutes. */
  startsPerHour?: number;
  /** Gemini studio calls (paint, edit, look, ask) in any 24 hours. */
  studioPerDay?: number;
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** One limit as the owner and the supervisor see it: how much is used (in flight included) and the cap, or null. */
export interface BudgetLine { used: number; cap: number | null }

/** Where the supervisor stands against each limit. */
export interface BudgetUsage { workers: BudgetLine; startsLastHour: BudgetLine; studioLastDay: BudgetLine }

/**
 * What a request of the supervisor's would spend: a spawn (a start and a worker; a handoff that starts an exited
 * session again is one), a task filed (a start, and a worker's place it holds until its worker runs), a filed task's
 * worker (the task runner starting it: its place is the task's own), or a studio call.
 */
export type BudgetSpend = 'spawn' | 'task' | 'worker' | 'studio';

export interface BudgetRefusal { status: 429; error: string }

/**
 * Why the supervisor may not spend this now, or null. `oldest` gives, for each windowed limit, when its oldest counted
 * use was (ISO), so the refusal can say when a place frees up. A full worker cap frees when a worker ends: stopped by whoever may,
 * or by Fleet once its task ended (A-24), but for those that stay for the owner; the refusal says that.
 */
export function budgetRefusal(spend: BudgetSpend, u: BudgetUsage, oldest: { starts: string | null; studio: string | null }): BudgetRefusal | null {
  const full = (l: BudgetLine) => l.cap !== null && l.used >= l.cap;
  const after = (iso: string | null, ms: number) => (iso ? ` (the next place frees at ${new Date(Date.parse(iso) + ms).toISOString()})` : '');
  if (spend !== 'studio' && full(u.workers)) {
    return { status: 429, error: `the supervisor's budget allows ${u.workers.cap} workers of its own at once, and ${u.workers.used} are running, starting or waiting in its tasks: first stop a worker, or cancel a task. A worker counts until it has ended: Fleet ends a task's own within half a minute of the task's end, but not one the owner wrote in or whose result or retry they refused, and one the supervisor may not drive only the owner can stop` };
  }
  if ((spend === 'spawn' || spend === 'task') && full(u.startsLastHour)) {
    return { status: 429, error: `the supervisor's budget allows ${u.startsLastHour.cap} starts (sessions and tasks) an hour${after(oldest.starts, HOUR_MS)}` };
  }
  if (spend === 'studio' && full(u.studioLastDay)) {
    return { status: 429, error: `the supervisor's budget allows ${u.studioLastDay.cap} studio calls a day${after(oldest.studio, DAY_MS)}` };
  }
  return null;
}

/**
 * A limit as the owner wrote it in the environment: unset (or empty) is none; a whole number from 0 to `max` is that
 * limit; anything else is 0, with a warning, so a typo never lifts a limit the owner meant to set (fails closed).
 */
export function limitFrom(name: string, raw: string | undefined, max: number): { limit?: number; warning?: string } {
  const wrong: string[] = [];
  const limit = numberEnv({ [name]: raw }, name, { min: 0, max, whole: true }, (what) => wrong.push(what));
  if (wrong.length) return { limit: 0, warning: `${wrong[0]}: the supervisor is allowed none until it is fixed` };
  return limit === undefined ? {} : { limit };
}

/**
 * Whether a Gemini call that failed with this status (GeminiError's) still cost the owner: a refusal before any work
 * (400 a bad request, 402 no credit, 429 rate limited) and an unreachable or failing service (502) did not; a reply
 * without what was asked (422, a safety stop) and a timeout (504, the work usually finishes and is billed) did.
 */
export function geminiBilled(status: number): boolean {
  return ![400, 402, 429, 502].includes(status);
}
