// What happens to a task next, pure (RFC 002 A-4; Mili's mailbox and claims backstop, CreditComex's outcomes). A task
// is `solved` only when its done-check passes: a worker's «done» (its Stop) is a claim that starts the check, never
// the outcome. A lease is renewed while the worker's session lives and lapses when it is gone; a lapse retries while
// attempts remain. Every way a task ends without being solved has a closed reason (TASK_RESIDUALS).
import type { DoneCheck, SessionInfo, TaskInfo, TaskResidual, TaskStatus } from '@fleet/protocol';

export const TASK_LIMITS = {
  /** A lease outlives a few ticks: renewed every tick while the session lives. */
  leaseMs: 120_000,
  /** Tasks running at once, and filed a day: a runaway planner stops at a bound, not at an empty account. */
  maxActive: 8,
  perDay: 60,
  deadlineMinutes: { default: 120, max: 24 * 60 },
  attempts: { default: 2, max: 5 },
  objectiveMax: 4000,
  outputMax: 500,
  keyMax: 200,
} as const;

/** The check in words, for the worker's charter and the owner. */
export function describeCheck(d: DoneCheck): string {
  if (d.kind === 'owner') return 'the owner confirms the result on Fleet\'s page';
  return d.contains ? `the file ${d.path} exists in your folder and contains «${d.contains}»` : `the file ${d.path} exists in your folder`;
}

/** What the worker's session is started with besides its prompt: the brief, and the rule that «done» is checked. */
export function taskCharter(t: Pick<TaskInfo, 'id' | 'objective' | 'output' | 'done'>): string {
  return [
    `You are working on Fleet task ${t.id}.`,
    `Expected output: ${t.output}`,
    `Done when: ${describeCheck(t.done)}. Fleet checks this itself when you stop; saying you are done does not make it done.`,
    'Work only inside your current folder. When you cannot finish, say what is missing and stop.',
  ].join('\n');
}

/** The first prompt: the objective, as the caller wrote it. */
export const taskPrompt = (t: Pick<TaskInfo, 'objective'>): string => t.objective;

/** The prompt that sends a worker back after a failed check. */
export function retryPrompt(t: Pick<TaskInfo, 'done'>, why: string): string {
  return `Fleet checked and the task is not done yet (${why}). It is done when ${describeCheck(t.done)}. Continue until it is.`;
}

export interface CheckAnswer { exists: boolean; bytes: number | null; contains: boolean | null; refused: string | null }

/** Whether a file check passed, and its reason in closed words. */
export function checkVerdict(d: Extract<DoneCheck, { kind: 'file' }>, a: CheckAnswer): { pass: boolean; reason: string } {
  if (a.refused) return { pass: false, reason: `refused: ${a.refused}` };
  if (!a.exists) return { pass: false, reason: 'file missing' };
  if (d.contains && !a.contains) return { pass: false, reason: 'file lacks the words' };
  return { pass: true, reason: 'file found' };
}

export type TaskMove =
  | { to: 'solved'; reason: string }
  | { to: 'retry'; reason: string }
  | { to: 'residual'; reason: TaskResidual; detail?: string };

/** After a check: solved, back to work while attempts remain, or ended. A refusal is never retried. */
export function afterCheck(t: Pick<TaskInfo, 'attempts' | 'maxAttempts'>, v: { pass: boolean; reason: string }): TaskMove {
  if (v.pass) return { to: 'solved', reason: v.reason };
  if (!v.reason.startsWith('refused') && t.attempts < t.maxAttempts) return { to: 'retry', reason: v.reason };
  return { to: 'residual', reason: 'check_failed', detail: v.reason };
}

export type LeaseStep = 'claim' | 'renew' | 'hold' | 'wait' | 'lapse' | 'deadline';

/**
 * What a tick does to an active task. `nodeReady`: the task's computer is online and has reported its sessions, so a
 * missing session is really gone (after a hub restart, nothing lapses until the computer has reported).
 */
export function leaseStep(t: Pick<TaskInfo, 'status' | 'leaseUntil' | 'deadlineAt'>, view: { session: SessionInfo | null; nodeReady: boolean }, now: number): LeaseStep {
  if (Date.parse(t.deadlineAt) <= now) return 'deadline';
  if (t.status === 'queued') return view.nodeReady ? 'claim' : 'wait';
  if (!view.nodeReady) return 'hold';
  if (view.session && view.session.state !== 'exited') return 'renew';
  return t.leaseUntil && Date.parse(t.leaseUntil) > now ? 'wait' : 'lapse';
}

/** After a lapse: try again with a new worker while attempts remain, else end. */
export const afterLapse = (t: Pick<TaskInfo, 'attempts' | 'maxAttempts'>): TaskMove =>
  t.attempts < t.maxAttempts ? { to: 'retry', reason: 'the worker went away' } : { to: 'residual', reason: 'worker_exited' };

/** Statuses a task never leaves. */
export const FINAL: readonly TaskStatus[] = ['solved', 'residual', 'canceled'];
