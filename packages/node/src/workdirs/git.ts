// Runs git for a session's worktree (worktree.ts): without a shell, on a fixed argument list, with an environment that
// names no other repository and holds none of Fleet's or Claude's own variables, and for a limited time unless told
// otherwise. Git starts processes of its own (a checkout, a filter such as Git LFS), so past its limit, or when its signal
// aborts, all of them are ended, and only they: its process group elsewhere; on Windows, which has none, each process
// git started by its own pid, from a reading of every process, if a second reading just before the signal still lists
// it as the same. The caller hears only once they are gone, or END_MS after git was told to end: what it does next never
// races a git still writing. A git that ended well is believed, even when a helper it left in the background (a
// credential cache) lives on. One that failed with no limit is heard a moment after it ended, as perhaps still running:
// nothing waits for ever. Its error says whether its words are git's own line (`saidByGit`): a repository can make
// that say anything.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { systemReader, windowsStarted, type ProcUse, type ResourceReader } from '../resources/index.ts';

export const QUICK_MS = 15_000;
/**
 * Where git looks for hook scripts: the null device, which holds none and takes none (`/dev/null`; on Windows `\\.\nul`,
 * since there `/dev/null` is read as `<drive>:\dev\null`, a folder any account may make and fill).
 */
export const NO_HOOKS = os.devNull;
/**
 * How long ending git may take, from the moment it was told to end, before the caller is told it may still run. On
 * Windows that moment comes after a reading of every process (endTree), which a cold PowerShell may take seconds over.
 */
export const END_MS = 5000;
/** How long a git that ended well may still have output on its way, before a helper it left holding its output is ignored. */
const DRAIN_MS = 1500;

export class GitError extends Error {
  /** Git was told to end and has not, so it may still write. */
  running = false;
  /** Git's exit code, when it ended by itself with one (`merge-base --is-ancestor` answers no with 1). */
  code: number | null = null;
  /**
   * The message is git's own line (what it printed on stderr), which the repository can make say anything: a file's name
   * in a filter's failure, the gitdir a `.git` file names. False for Fleet's own words (its limit, a stop, git missing).
   */
  saidByGit = false;
}

/** What a git that failed with `code` said of it, from what it printed on stderr: its `fatal:` line, else its last. */
export function gitFailure(stderr: string, code: number | null): GitError {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => l.startsWith('fatal:')) ?? lines.at(-1);
  return Object.assign(new GitError(line ?? `git ended with code ${code}`), { code, saidByGit: line !== undefined });
}

/** How to run git: `git()` below, or a stand-in in a test. */
export type GitRun = (dir: string, args: string[], o?: GitOptions) => Promise<string>;
/** `timeout`: null for none (a removal is never cut short); `signal`: ends git, said with its reason; `withoutSystem`: git reads none of the computer's own settings. */
export interface GitOptions { timeout?: number | null; signal?: AbortSignal; withoutSystem?: boolean }

/**
 * The environment git gets: not the variables that would point it at another repository (a node started from a git hook
 * has them), nor Fleet's and Claude's own, which a checkout filter of the repository has no business reading. No optional
 * lock either: a `status` ended at its limit leaves no `index.lock` behind to fail the next git. And no transport: Fleet
 * fetches nothing, but git by itself fetches an object a partial clone lacks, through a command its config may name.
 * GIT_NO_LAZY_FETCH stops that where git knows it; in any git, GIT_ALLOW_PROTOCOL lists the only transports allowed. No
 * value of it means «none»: every word is a transport's name, the empty one too, which a repository can use (url
 * `none::x`) and give a command (`alias.remote-none`). So it lists a name made up for this one call.
 */
export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(base).filter(([k]) => !/^(GIT_|FLEET_|CLAUDE|ANTHROPIC_|GEMINI_)/i.test(k));
  return { ...Object.fromEntries(kept), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: randomUUID() };
}

const over = (child: Pick<ChildProcess, 'exitCode' | 'signalCode'>) => child.exitCode !== null || child.signalCode !== null;

/**
 * What a git started, from one reading of every process (`pid`, its parent's, when it started, in one unit): the processes
 * reached from `root` parent by parent that started at or after git and not before their parent. Windows keeps a dead
 * parent's pid in its children, and gives that pid to a new process soon: a process that started before git, or before
 * the parent it names, had another parent of that pid, and is never in the list (`taskkill /T` would end it). Git's start
 * is its own in the reading, the clock its children's starts are read on; `since`, git's spawn by the node's clock, only
 * when git is no longer listed (it ended meanwhile, and Node has not let its pid go).
 */
export function startedBy(table: ReadonlyMap<number, Pick<ProcUse, 'pid' | 'ppid' | 'started'>>, root: number, since: number): number[] {
  const under = new Map<number, Array<Pick<ProcUse, 'pid' | 'started'>>>();
  for (const p of table.values()) {
    if (p.pid === root) continue;
    const list = under.get(p.ppid);
    if (list) list.push(p); else under.set(p.ppid, [p]);
  }
  const own: number[] = [];
  const seen = new Set([root]);
  const walk = [{ pid: root, started: table.get(root)?.started ?? since }];
  for (let next = walk.pop(); next; next = walk.pop()) {
    for (const c of under.get(next.pid) ?? []) {
      if (seen.has(c.pid) || c.started < next.started) continue;
      seen.add(c.pid);
      own.push(c.pid);
      walk.push(c);
    }
  }
  return own;
}

/**
 * Of the pids `own` found in reading `first`, those still the same processes in `again`, a reading taken just before they
 * are signalled: listed in both with the same start and parent. A process that ended between the two left its pid free
 * for the system to give to another, which is never signalled.
 */
export function stillTheSame(own: readonly number[], first: ReadonlyMap<number, Pick<ProcUse, 'ppid' | 'started'>>, again: ReadonlyMap<number, Pick<ProcUse, 'ppid' | 'started'>>): number[] {
  return own.filter((pid) => {
    const [was, now] = [first.get(pid), again.get(pid)];
    return was !== undefined && now !== undefined && now.started === was.started && now.ppid === was.ppid;
  });
}

/**
 * Ends this child and everything it started. The child is ours and not reaped yet, so its pid is still its own; `since`
 * is when it was spawned (`Date.now()`). On Windows every process is read (resources/, a PowerShell asking the system),
 * the child is ended through Node's own handle on it, every process is read again, and each process it started is ended
 * by that process's pid if it is still the same one (`stillTheSame`), never by a tree of parent pids. A reading that
 * fails ends the child alone: what it started may then live on, and the caller hears that git may still be writing (END_MS).
 * `told` is called once, as soon as the child itself was told to end (or nothing was left to tell): the caller's END_MS
 * counts from there, not from before the first reading, which a cold PowerShell on a busy computer may take seconds over
 * (at most QUERY_MS). The child is never ended before that reading: while it runs, its pid is still its own, so what
 * names it as parent is git's. `o` (the platform and its reader) is for tests.
 */
export async function endTree(child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'>, since: number, told: () => void, o: { platform?: NodeJS.Platform; reader?: ResourceReader } = {}): Promise<void> {
  let toldYet = false;
  const tell = () => { if (!toldYet) { toldYet = true; told(); } };
  try {
    if (child.pid === undefined || over(child)) return;
    if ((o.platform ?? process.platform) !== 'win32') {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* its group is gone */ }
      return;
    }
    const reader = o.reader ?? systemReader();
    try {
      const table = await reader.processes().catch(() => null);
      // It ended while the reading ran, and Node let its pid go: that pid may be another's by now, and so may what is under it.
      if (over(child)) return;
      const own = table ? startedBy(table, child.pid, windowsStarted(since)) : [];
      child.kill('SIGKILL');
      tell();
      if (!table || !own.length) return;
      // Checked again just before each signal: one that ended since the first reading may have given its pid to another.
      const again = await reader.processes().catch(() => null);
      for (const pid of again ? stillTheSame(own, table, again) : []) if (pid !== process.pid) try { process.kill(pid, 'SIGKILL'); } catch { /* it ended */ }
    } finally { reader.rest(); }
  } finally { tell(); }
}

/** Why a signal aborted: its reason's own words. */
const abortReason = (s: AbortSignal) => (s.reason instanceof Error ? s.reason.message : typeof s.reason === 'string' ? s.reason : 'node is shutting down');

/**
 * Runs git in `dir`. The folder goes in `-C`, not as the process's own: Windows would look for git.exe there first. No
 * hook script of the repository runs (a `post-checkout` could do anything, in the node's name), and no file watcher
 * (`core.fsmonitor`) is left running or asked: empty is «none» in every git, where one before 2.36 takes `false` for a
 * command's name. A `-c` wins over the repository's settings, in what git itself starts too. Nor does a fetch git makes by
 * itself (gitEnv) ask the address in `fetch.bundleURI` first, which no list of transports stops (seen on git 2.43). That
 * and gitEnv are a second lock: which settings a repository may bring at all is repo-settings.ts's to say; without
 * `--no-pager` its look would have git open the files they include, for a pager's name.
 */
export function git(dir: string, args: string[], o: GitOptions = {}): Promise<string> {
  // A timer of Infinity fires at once: no limit means no timer.
  const timeout = o.timeout === undefined ? QUICK_MS : o.timeout;
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) { reject(new GitError(abortReason(o.signal))); return; }
    // A process group of its own where there are groups, so endTree reaches what git started; elsewhere the time it started.
    const spawnedAt = Date.now();
    const child = spawn('git', ['-C', dir, '--no-pager', '-c', `core.hooksPath=${NO_HOOKS}`, '-c', 'core.fsmonitor=', '-c', 'fetch.bundleURI=', ...args], {
      env: { ...gitEnv(process.env), ...(o.withoutSystem ? { GIT_CONFIG_NOSYSTEM: '1' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let ended: string | null = null;
    let stuck: NodeJS.Timeout | undefined;
    let settled = false;
    const failed = (code: number | null) => gitFailure(stderr, code);
    const end = (why: string) => {
      if (ended) return;
      // It failed by itself and something it left still holds its output: its own reason, not the time, is the news.
      if (over(child)) { settle(() => reject(Object.assign(failed(child.exitCode), { running: true }))); return; }
      ended = why;
      // The wait for it to end starts once it was told to (on Windows after a reading of every process).
      void endTree(child, spawnedAt, () => {
        if (!settled) stuck = setTimeout(() => settle(() => reject(Object.assign(new GitError(why), { running: true }))), END_MS);
      });
    };
    const onAbort = () => end(o.signal ? abortReason(o.signal) : 'node is shutting down');
    const limit = timeout === null ? undefined : setTimeout(() => end(`git took longer than ${Math.max(1, Math.round(timeout / 1000))} s`), timeout);
    const settle = (how: () => void) => {
      settled = true;
      clearTimeout(limit);
      clearTimeout(stuck);
      o.signal?.removeEventListener('abort', onAbort);
      how();
    };
    o.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr = (stderr + d).slice(-65_536); });
    child.on('error', (e: NodeJS.ErrnoException) => settle(() => reject(new GitError(e.code === 'ENOENT' ? 'git is not installed on this computer' : `git did not start: ${e.message}`))));
    const finish = (code: number | null) => settle(() => {
      if (ended) { reject(new GitError(ended)); return; }
      if (code === 0) { resolve(stdout); return; }
      reject(failed(code));
    });
    // `close` waits for everything that holds git's output, the processes git started included: for one that was ended or
    // failed (killed from outside, its checkout may work on), the sign that all are gone.
    child.on('close', finish);
    child.on('exit', (code) => {
      if (ended) return;
      const letGo = () => { child.stdout.destroy(); child.stderr.destroy(); };
      if (code !== 0) {
        // Failed, with no limit to wait out (a removal's git): what it left holding its output is waited for as briefly as
        // after a git that ended well, then the caller hears git's reason, and that something it left may still run.
        if (timeout === null) stuck = setTimeout(() => { letGo(); settle(() => reject(Object.assign(failed(code), { running: true }))); }, DRAIN_MS);
        return;
      }
      clearTimeout(limit);
      o.signal?.removeEventListener('abort', onAbort);
      stuck = setTimeout(() => { letGo(); finish(code); }, DRAIN_MS);
    });
  });
}
