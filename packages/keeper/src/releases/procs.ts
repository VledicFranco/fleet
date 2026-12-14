// The tools a release's build runs (git, tar, npm, node). Each one runs in its own process group with an environment
// that carries no credential (buildEnv, P-3), and is tracked: a timeout ends its whole group (npm's install scripts
// included), and so does the keeper stopping (stopAll). Once a tool exits, whatever it left in its group is ended too,
// and a group that keeps its output open cannot hold the build up. A build never outlives a keeper that stops (a
// signal, an exit); one whose keeper is killed hard (SIGKILL) runs on to its own end, with no timeout left to end it.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { buildEnv } from '../rules.ts';

export interface Ran { code: number | null; out: string; err: string }

const live = new Set<ChildProcess>();
/** Set by stopAll: a build step that would start after it (the next tool of a build) fails instead. */
let stopped = false;

/** Ends everything in the group the process led, even after the process itself has exited (its leftovers). */
function killGroup(p: ChildProcess): void {
  if (!p.pid) return;
  if (process.platform === 'win32') { try { p.kill('SIGKILL'); } catch { /* gone */ } return; }
  try { process.kill(-p.pid, 'SIGKILL'); } catch { /* the group is empty */ }
}

/** After its exit, how long a tool's output may stay open (a leftover holding it) before the group is ended. */
const DRAIN_MS = 2000;

/** Runs `cmd` to the end and collects its output (the last MiB). A timeout kills its group and says so in `err`. */
/** `outside`: git looks for no repository above `cwd`, so no repository's config applies to it. */
export function capture(cmd: string, args: string[], o: { cwd?: string; timeoutMs: number; git?: boolean; outside?: boolean; extraEnv?: Record<string, string> }): Promise<Ran> {
  return new Promise((resolve) => {
    if (stopped) { resolve({ code: -1, out: '', err: 'the keeper is stopping' }); return; }
    const env = buildEnv(process.env, o.git);
    if (o.outside && o.cwd) env.GIT_CEILING_DIRECTORIES = path.dirname(path.resolve(o.cwd));
    Object.assign(env, o.extraEnv);
    const p = spawn(cmd, args, {
      cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
      shell: cmd.endsWith('.cmd'), detached: process.platform !== 'win32',
    });
    live.add(p);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 1 << 20) out = out.slice(-(1 << 19)); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 1 << 16) err = err.slice(-(1 << 15)); });
    let exitCode: number | null = null;
    let settled = false;
    const done = (r: Ran) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      clearTimeout(drain);
      killGroup(p);
      live.delete(p);
      resolve(r);
    };
    let drain: NodeJS.Timeout | undefined;
    const t = setTimeout(() => {
      err += `\n(timed out after ${o.timeoutMs / 1000}s)`;
      killGroup(p);
      drain = setTimeout(() => done({ code: null, out, err }), DRAIN_MS);
    }, o.timeoutMs);
    p.on('error', (e) => done({ code: -1, out, err: e.message }));
    p.on('exit', (code) => { exitCode = code; drain ??= setTimeout(() => done({ code: exitCode, out, err }), DRAIN_MS); });
    p.on('close', (code) => done({ code, out, err }));
  });
}

/** Like capture, but a failure is an error carrying the last lines it printed. */
/** `extraEnv`: variables the keeper itself sets for the tool (never from its own environment), such as the release. */
export async function run(cmd: string, args: string[], cwd: string, timeoutMs: number, extraEnv?: Record<string, string>): Promise<void> {
  const r = await capture(cmd, args, { cwd, timeoutMs, extraEnv });
  if (r.code !== 0) throw new Error(`${path.basename(cmd)} ${args[0] ?? ''} failed (${r.code}): ${(r.err || r.out).trim().split('\n').slice(-5).join(' | ')}`);
}

export function git(repo: string, args: string[], timeoutMs = 30_000): Promise<Ran> {
  return capture('git', ['-C', repo, ...args], { timeoutMs, git: true });
}

/** Ends every build tool still running and refuses new ones (the keeper is stopping). */
export function stopAll(): void {
  stopped = true;
  for (const p of live) killGroup(p);
}
