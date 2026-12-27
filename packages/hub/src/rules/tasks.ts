// What happens to a task next, pure (RFC 002 A-4; Mili's mailbox and claims backstop, CreditComex's outcomes). A task
// is `solved` only when its done-check passes: a worker's «done» (its Stop) is a claim that starts the check, never
// the outcome. A lease is renewed while the worker's session lives and lapses when it is gone; a lapse retries while
// attempts remain. Every way a task ends without being solved has a closed reason (TASK_RESIDUALS).
import path from 'node:path';
import { folderKey, TASK_RESIDUALS, type DoneCheck, type SessionInfo, type TaskInfo, type TaskResidual, type TaskStatus } from '@fleet/protocol';
import { saysNoRoom } from '../errors.ts';

export const TASK_LIMITS = {
  /** A lease outlives a few ticks: renewed every tick while the session lives. */
  leaseMs: 120_000,
  /** A worker idle this long with no check since (a check that could not run, a retry not delivered, a hub restart) is checked again. */
  recheckMs: 60_000,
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

export interface CheckAnswer { exists: boolean; bytes: number | null; contains: boolean | null; fresh?: boolean | null; refused: string | null }

/** Whether a file check passed, and its reason in closed words. */
export function checkVerdict(d: Extract<DoneCheck, { kind: 'file' }>, a: CheckAnswer): { pass: boolean; reason: string } {
  if (a.refused) return { pass: false, reason: `refused: ${a.refused}` };
  if (!a.exists) return { pass: false, reason: 'file missing' };
  if (d.contains && !a.contains) return { pass: false, reason: 'file lacks the words' };
  // A file left from before the task proves nothing: it must have changed since the worker started.
  if (a.fresh === false) return { pass: false, reason: 'file not changed since the task started' }; // since its first worker started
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

/** Whether the worker's computer has yet to type the task in, as it does by itself once the worker's questions are answered: it is not told it yet (docs/spec.md «A spawn's first prompt»). */
export const waitsForTask = (s: Pick<SessionInfo, 'firstPrompt'> | null | undefined): boolean => s?.firstPrompt?.why === null;

export type LeaseStep = 'claim' | 'renew' | 'hold' | 'wait' | 'lapse' | 'deadline' | 'recheck';

/**
 * What a tick does to an active task. `nodeReady`: the task's computer is online and has reported its sessions, so a
 * missing session is really gone (after a hub restart, nothing lapses until the computer has reported). A task waiting
 * for the owner holds no lease: its worker may be closed, and only the owner or the deadline ends it. One its worker was
 * not told yet (`waitsForTask`) is not checked again: however long that worker stands at a question, it did nothing for it.
 */
export function leaseStep(t: Pick<TaskInfo, 'status' | 'leaseUntil' | 'deadlineAt' | 'updatedAt' | 'checkedAt'>, view: { session: SessionInfo | null; nodeReady: boolean }, now: number): LeaseStep {
  if (pastDeadline(t, now)) return 'deadline';
  if (t.status === 'suspended') return 'wait';
  if (t.status === 'queued') return view.nodeReady ? 'claim' : 'wait';
  if (!view.nodeReady) return 'hold';
  const quiet = now - Date.parse(t.checkedAt ?? t.updatedAt) >= TASK_LIMITS.recheckMs; // renewing a lease is not a decision
  // A re-check needs the worker's session; a verifying task whose worker is gone lapses like any other.
  const live = view.session !== null && view.session.state !== 'exited';
  if (quiet && live && !waitsForTask(view.session) && (t.status === 'verifying' || (view.session?.state === 'idle' && t.status === 'working'))) return 'recheck';
  if (view.session && view.session.state !== 'exited') return 'renew';
  return t.leaseUntil && Date.parse(t.leaseUntil) > now ? 'wait' : 'lapse';
}

/** Whether a task's time is up. */
export const pastDeadline = (t: Pick<TaskInfo, 'deadlineAt'>, now: number): boolean => Date.parse(t.deadlineAt) <= now;

/** The ends that are the owner's own no, to a result or to a retry: they look at what the worker did, or go on with it there. */
const OWNERS_NO: readonly string[] = ['owner_rejected', 'retry_dismissed'] satisfies TaskResidual[];

/**
 * Whether the end of a task for `reason` stops its worker (A-24): every end does but the owner's no; a cancel, only
 * where whoever canceled may stop it (arbitration.ts cancelStops). A task that never asked for a worker has none.
 */
export const endStops = (t: Pick<TaskInfo, 'attempts' | 'startLost'>, reason: string): boolean =>
  (t.attempts > 0 || Boolean(t.startLost)) && !OWNERS_NO.includes(reason);

/** How the key of a routine's run begins (ADR-033). What the owner hears of those is the routine's to say. */
export const ROUTINE_KEY = 'routine:';

/** Whether the supervisor is told that this task ended (A-25): of work she started, solved or not. Not of what was canceled, of what the owner filed, nor of a routine's run. */
export const tellsHer = (t: Pick<TaskInfo, 'createdBy' | 'key'>, status: TaskStatus): boolean =>
  t.createdBy === 'supervisor' && status !== 'canceled' && !t.key.startsWith(ROUTINE_KEY);

/** The closed word of a task's reason, without what `deadlineReason` puts behind it; null where it is none of them. */
export const residualOf = (reason: string | null): TaskResidual | null => TASK_RESIDUALS.find((r) => reason === r || reason?.startsWith(`${r}: `)) ?? null;

/** Which task this session works on, or did: only the hub names one `task-<id>`. Null: none. */
export function taskOf(s: Pick<SessionInfo, 'role' | 'name'> | undefined): number | null {
  const id = s?.role === 'worker' ? /^task-([1-9]\d*)$/.exec(s.name ?? '')?.[1] : undefined;
  return id === undefined ? null : Number(id);
}

/** After a lapse: try again with a new worker while attempts remain, else end. */
export const afterLapse = (t: Pick<TaskInfo, 'attempts' | 'maxAttempts'>): TaskMove =>
  t.attempts < t.maxAttempts ? { to: 'retry', reason: 'the worker went away' } : { to: 'residual', reason: 'worker_exited' };

/**
 * Whether a computer's usual file system takes `App` and `app` for one folder, by the system it reports (`win32 x64`). A
 * container that has a folder mounted from such a computer reports Linux: there the node gives the one spelling the disk has.
 */
export const ignoresCase = (nodeOs?: string): boolean => /^(win32|darwin)/.test(nodeOs ?? '');

/**
 * Whether two folders on one computer are the same. Both should come from the node (`workdirs.resolve`, a session's
 * folder), which resolves symlinks; here the protocol's folderKey compares them (a trailing slash, Windows' separators and
 * how an accent is written do not matter, nor does case on Windows and macOS, whose usual file systems ignore it: a
 * case-sensitive volume only gets a stricter rule), with `.` and `..` taken out too.
 */
export function sameFolder(a: string, b: string, nodeOs?: string): boolean {
  return within(a, nodeOs) === within(b, nodeOs);
}

/** What every path inside folder `p`, and itself, starts with: the protocol's key of it, `.` and `..` taken out, then `/`. */
const within = (p: string, nodeOs?: string): string => path.posix.normalize(`${folderKey(p, ignoresCase(nodeOs))}/`);

/** Whether folder `outer` holds folder `inner`, or is it, compared as sameFolder compares. */
export function holdsFolder(outer: string, inner: string, nodeOs?: string): boolean {
  return within(inner, nodeOs).startsWith(within(outer, nodeOs));
}

/**
 * A refusal told twice (ADR-025 decision 9): `anyone` names only what the asker gave and Fleet's own numbers; `owner`
 * also the folders git or the disk named, which a repository can word as it likes (HttpError.forOwner).
 */
export interface ToldTwice { anyone: string; owner: string }

/** Whether a write in repository `w.repo` for its worktree `w.path` is one in `cwd`: either lies in it or holds it. */
const writesNear = (cwd: string, w: { path: string; repo: string }, nodeOs?: string): boolean =>
  [w.path, w.repo].some((p) => holdsFolder(cwd, p, nodeOs) || holdsFolder(p, cwd, nodeOs));

/**
 * Why a session's own worktree may not be made from `at.cwd` beside task `t`, active on that computer, or null (N-7,
 * ADR-025). Making one writes in its repository (`at.repository`, the main checkout: `.claude/worktrees`, git's entry
 * and a `fleet/` branch), so one writer per folder (#216) refuses it when the folder asked for or that repository lies
 * in the task's folder or holds it. The task's own folder is refused before this, as for any spawn. `at.given`: the
 * folder as it was asked for; `at.cwd`: as the computer resolved it.
 */
export function worktreeBesideTask(t: Pick<TaskInfo, 'id' | 'cwd'>, at: { given: string; cwd: string; repository: string }, nodeOs?: string): ToldTwice | null {
  const told = (where: string, owner: string): ToldTwice => ({ anyone: `task ${t.id} is working ${where} (the folders are on the owner's page)`, owner: `task ${t.id} is working in ${t.cwd}, and ${owner}` });
  if (holdsFolder(t.cwd, at.cwd, nodeOs)) return told(`in a folder that holds ${at.given}`, 'this folder lies in it');
  if (holdsFolder(at.cwd, t.cwd, nodeOs)) return told(`in a folder inside ${at.given}`, 'this folder holds it');
  const beside = `where a worktree from ${at.given} would be made`;
  if (holdsFolder(t.cwd, at.repository, nodeOs)) return told(beside, `a worktree from here is made in the repository ${at.repository}, which lies in it`);
  if (holdsFolder(at.repository, t.cwd, nodeOs)) return told(beside, `a worktree from here is made in the repository ${at.repository}, which holds it`);
  return null;
}

/**
 * Why removing a session's own worktree `w` must wait for task `t`, active on that computer, or null (N-7, ADR-025).
 * Removing one writes in its repository as making one does (it deletes `.claude/worktrees/<name>` and git's entry, and
 * `git branch -d` its `fleet/` branch), so one writer per folder (#216) holds it back where that worktree or its
 * repository lies in the task's folder or holds it: the same folders worktreeBesideTask refuses a start in.
 */
export function worktreeRemovalBesideTask(t: Pick<TaskInfo, 'id' | 'cwd'>, w: { path: string; repo: string }, nodeOs?: string): ToldTwice | null {
  if (!writesNear(t.cwd, w, nodeOs)) return null;
  return {
    anyone: `task ${t.id} is working where removing this session's worktree writes (git's entry, its branch)`,
    owner: `task ${t.id} is working in ${t.cwd}, and removing the worktree ${w.path} writes in its repository ${w.repo} (git's entry, its branch)`,
  };
}

/**
 * The other way round: why no task may start in `cwd` while a removed session's own worktree `w` is being removed there,
 * or null (N-7, ADR-025). The same folders hold a removal back beside an active task.
 */
export function taskBesideRemoval(cwd: string, w: { path: string; repo: string }, nodeOs?: string): ToldTwice | null {
  if (!writesNear(cwd, w, nodeOs)) return null;
  const then = 'file the task again once the timeline says what became of it';
  return {
    anyone: `a removed session's worktree is still being removed in that folder's repository: ${then}`,
    owner: `the worktree ${w.path} of a removed session is still being removed, which writes in its repository ${w.repo}: ${then}`,
  };
}

/**
 * Why a task waits for room on its computer (errors.ts noRoom): the node's refusal up to the end of its first sentence,
 * which is Fleet's own words and figures. What follows names sessions, and a name is free text, while a task's reason is
 * read by Lysica as the hub's own word (mcp tasks.ts); she sees who takes what in fleet_status.
 */
export const roomReason = (refusal: string): string => refusal.split('. ', 1)[0];

/** The reason of a task that ran out of time: `deadline`, and for one that only ever waited, what it waited for last. */
export function deadlineReason(t: Pick<TaskInfo, 'attempts' | 'reason'>): string {
  if (t.attempts || !t.reason) return 'deadline';
  return `deadline: ${saysNoRoom(t.reason) ? 'it never had room' : 'it never got a worker'} (${t.reason})`;
}

/** Statuses a task never leaves. */
export const FINAL: readonly TaskStatus[] = ['solved', 'residual', 'canceled'];
