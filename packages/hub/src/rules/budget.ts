// The supervisor's budget (V-4): how many workers it may have running at once, how many it may start in an hour, and
// how many Gemini studio calls it may make in a day (ADR-005 leaves her spending to this). Pure: the counts come from
// the audit log and the starts in flight (fleet/budget.ts). Unset limits cap nothing; the owner is never limited.

/** The owner's limits on the supervisor; a limit left out caps nothing. */
export interface SupervisorLimits {
  /** Worker sessions it started (itself, or through a task it filed) running at once. */
  workers?: number;
  /** Sessions and tasks it starts in any 60 minutes. */
  startsPerHour?: number;
  /** Gemini studio calls (paint, edit, look, ask) in any 24 hours. */
  studioPerDay?: number;
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** The audited actions that count as a start: a session spawned, a task filed (its worker comes later). */
export const START_ACTIONS = ['spawn', 'task'] as const;
/** The audited actions that call Gemini for her (her voice is the owner's, and is not hers to spend). */
export const STUDIO_ACTIONS = ['lysica.image', 'lysica.edit', 'lysica.look', 'lysica.ask'] as const;

/** One limit as the owner and the supervisor see it: how much is used (in flight included) and the cap, or null. */
export interface BudgetLine { used: number; cap: number | null }

/** Where the supervisor stands against each limit. */
export interface BudgetUsage { workers: BudgetLine; startsLastHour: BudgetLine; studioLastDay: BudgetLine }

/**
 * What a request of the supervisor's would spend: a spawn (a start and a worker), a task filed (a start: it waits in
 * the queue for a worker), a filed task's worker (the task runner starting it), or a studio call.
 */
export type BudgetSpend = 'spawn' | 'task' | 'worker' | 'studio';

export interface BudgetRefusal { status: 429; error: string }

/**
 * Why the supervisor may not spend this now, or null. `oldest` gives, for each windowed limit, when its oldest counted
 * use was (ISO), so the refusal can say when a place frees up; a full worker cap frees when one of them ends.
 */
export function budgetRefusal(spend: BudgetSpend, u: BudgetUsage, oldest: { starts: string | null; studio: string | null }): BudgetRefusal | null {
  const full = (l: BudgetLine) => l.cap !== null && l.used >= l.cap;
  const after = (iso: string | null, ms: number) => (iso ? ` (the next place frees at ${new Date(Date.parse(iso) + ms).toISOString()})` : '');
  if ((spend === 'spawn' || spend === 'worker') && full(u.workers)) {
    return { status: 429, error: `the supervisor's budget allows ${u.workers.cap} workers of its own at once, and ${u.workers.used} are running or starting: stop one first` };
  }
  if ((spend === 'spawn' || spend === 'task') && full(u.startsLastHour)) {
    return { status: 429, error: `the supervisor's budget allows ${u.startsLastHour.cap} starts (sessions and tasks) an hour${after(oldest.starts, HOUR_MS)}` };
  }
  if (spend === 'studio' && full(u.studioLastDay)) {
    return { status: 429, error: `the supervisor's budget allows ${u.studioLastDay.cap} studio calls a day${after(oldest.studio, DAY_MS)}` };
  }
  return null;
}
