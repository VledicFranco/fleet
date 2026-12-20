// Runs git for a session's worktree (worktree.ts): without a shell, on a fixed argument list, with an environment that
// names no other repository and holds no secret, and for a limited time. Git starts processes of its own (a checkout, a
// filter such as Git LFS), so past its limit, or when the node stops, all of them are ended, by the pid this file
// started, and the caller hears only once they are gone: what it does next never races a git still writing. A git that
// ended well is believed, even when a helper it left in the background (a credential cache) lives on.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

export const QUICK_MS = 15_000;
/** How long ending git may take before the caller is told it may still run. */
const END_MS = 5000;
/** How long a git that ended well may still have output on its way, before a helper it left holding its output is ignored. */
const DRAIN_MS = 1500;

export class GitError extends Error {
  /** Git was told to end and has not, so it may still write. */
  running = false;
}

/**
 * The environment git gets: not the variables that would point it at another repository (a node started from a git hook
 * has them), nor Fleet's and Claude's own, which a checkout filter of the repository has no business reading.
 */
export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(base).filter(([k]) => !/^(GIT_|FLEET_|CLAUDE|ANTHROPIC_|GEMINI_)/i.test(k));
  return { ...Object.fromEntries(kept), GIT_TERMINAL_PROMPT: '0' };
}

const over = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** Ends this child and everything it started. The child is ours and not reaped yet, so its pid is still its own. */
function endTree(child: ChildProcess): void {
  if (child.pid === undefined || over(child)) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  } else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* its group is gone */ }
}

/**
 * Runs git in `dir`. The folder goes in `-C`, not as the process's own: Windows would look for git.exe there first. No
 * hook script of the repository runs (a `post-checkout` could do anything, in the node's name), and no file watcher
 * (`core.fsmonitor`) is left running.
 */
export function git(dir: string, args: string[], o: { timeout?: number; signal?: AbortSignal } = {}): Promise<string> {
  const timeout = o.timeout ?? QUICK_MS;
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) { reject(new GitError('node is shutting down')); return; }
    // A process group of its own where there are groups, so endTree reaches what git started.
    const child = spawn('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
      env: gitEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let ended: string | null = null;
    let stuck: NodeJS.Timeout | undefined;
    /** What a git that failed said of it. */
    const said = (code: number | null) => {
      const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
      return lines.find((l) => l.startsWith('fatal:')) ?? lines.at(-1) ?? `git ended with code ${code}`;
    };
    const end = (why: string) => {
      if (ended) return;
      // It failed by itself and something it left still holds its output: its own reason, not the time, is the news.
      if (over(child)) { settle(() => reject(Object.assign(new GitError(said(child.exitCode)), { running: true }))); return; }
      ended = why;
      stuck = setTimeout(() => settle(() => reject(Object.assign(new GitError(why), { running: true }))), END_MS);
      endTree(child);
    };
    const onAbort = () => end('node is shutting down');
    const limit = setTimeout(() => end(`git took longer than ${Math.max(1, Math.round(timeout / 1000))} s`), timeout);
    const settle = (how: () => void) => {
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
      reject(new GitError(said(code)));
    });
    // `close` waits for everything that holds git's output, the processes git started included: for one that was ended or
    // failed (killed from outside, its checkout may work on), the sign that all are gone.
    child.on('close', finish);
    child.on('exit', (code) => {
      if (ended || code !== 0) return;
      clearTimeout(limit);
      o.signal?.removeEventListener('abort', onAbort);
      stuck = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish(code); }, DRAIN_MS);
    });
  });
}
