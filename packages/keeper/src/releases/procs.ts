// The tools a release's build runs (git, tar, npm, node). Each one runs in its own process group with an environment
// that carries no credential (buildEnv, P-3), and is tracked: a timeout ends its whole group (npm's install scripts
// included), and so does the keeper stopping (stopAll). A build never outlives its keeper.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { buildEnv } from '../rules.ts';

export interface Ran { code: number | null; out: string; err: string }

const live = new Set<ChildProcess>();

/** Ends a process and everything it started (it leads its own group). */
function killGroup(p: ChildProcess): void {
  if (!p.pid || p.exitCode !== null || p.signalCode !== null) return;
  try { process.kill(process.platform === 'win32' ? p.pid : -p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* gone */ } }
}

/** Runs `cmd` to the end and collects its output (the last MiB). A timeout kills its group and says so in `err`. */
export function capture(cmd: string, args: string[], o: { cwd?: string; timeoutMs: number }): Promise<Ran> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, {
      cwd: o.cwd, env: buildEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'],
      shell: cmd.endsWith('.cmd'), detached: process.platform !== 'win32',
    });
    live.add(p);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 1 << 20) out = out.slice(-(1 << 19)); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 1 << 16) err = err.slice(-(1 << 15)); });
    const t = setTimeout(() => { err += `\n(timed out after ${o.timeoutMs / 1000}s)`; killGroup(p); }, o.timeoutMs);
    const done = (r: Ran) => { clearTimeout(t); live.delete(p); resolve(r); };
    p.on('error', (e) => done({ code: -1, out, err: e.message }));
    p.on('close', (code) => done({ code, out, err }));
  });
}

/** Like capture, but a failure is an error carrying the last lines it printed. */
export async function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<void> {
  const r = await capture(cmd, args, { cwd, timeoutMs });
  if (r.code !== 0) throw new Error(`${path.basename(cmd)} ${args[0] ?? ''} failed (${r.code}): ${(r.err || r.out).trim().split('\n').slice(-5).join(' | ')}`);
}

export function git(repo: string, args: string[], timeoutMs = 30_000): Promise<Ran> {
  return capture('git', ['-C', repo, ...args], { timeoutMs });
}

/** Ends every build tool still running (the keeper is stopping). */
export function stopAll(): void {
  for (const p of live) killGroup(p);
}
