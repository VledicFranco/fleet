// Non-interactive `claude` helpers. Login status comes from `claude auth status` (JSON) — Fleet never
// reads credential files or the Keychain (RFC §6.1 P-3).
import { execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildClaudeEnv, DEFAULT_CONFIG_DIR } from './launch.ts';

export interface AuthStatus {
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
  loginExpiresAt: string | null;
  /** Set when `claude auth status` could not run or said nothing readable: the login state is unknown, not "logged out". */
  error?: string;
}

function run(bin: string, args: string[], env: Record<string, string>, timeoutMs = 15000, started?: (child: ChildProcess) => void): Promise<{ code: number; stdout: string; failure: string | null }> {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { env, timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { code?: unknown; killed?: boolean }) | null;
      const code = e ? (typeof e.code === 'number' ? e.code : 1) : 0;
      // Not an exit status: the binary is missing, not executable, or hung past the timeout.
      const failure = !e || typeof e.code === 'number' ? null : e.killed ? `timed out after ${timeoutMs / 1000}s` : e.code === 'ENOENT' ? `${bin} not found` : String(e.code ?? e.message);
      resolve({ code, stdout: String(stdout ?? ''), failure });
    });
    started?.(child);
  });
}

/** `started` is given its process: its time limit goes with this one, so whoever ends before it is over ends it too. */
export async function authStatus(bin: string, configDir: string, started?: (child: ChildProcess) => void): Promise<AuthStatus> {
  const { stdout, failure } = await run(bin, ['auth', 'status'], buildClaudeEnv(process.env, configDir), undefined, started);
  try {
    if (failure) throw new Error(failure);
    const j = JSON.parse(stdout.slice(stdout.indexOf('{')));
    return {
      loggedIn: Boolean(j.loggedIn),
      email: j.email ?? null,
      plan: j.planTier ?? j.subscriptionType ?? null,
      loginExpiresAt: j.loginExpiresAt ?? null,
    };
  } catch (e) {
    return { loggedIn: false, email: null, plan: null, loginExpiresAt: null, error: `could not read \`claude auth status\`: ${e instanceof Error ? e.message : e}` };
  }
}

export async function claudeVersion(bin: string): Promise<string | null> {
  const { code, stdout } = await run(bin, ['--version'], buildClaudeEnv(process.env, DEFAULT_CONFIG_DIR), 10000);
  return code === 0 ? stdout.trim().split(/\s+/)[0] ?? null : null;
}

/**
 * Absolute path of an executable: `bin` itself if it contains a slash, else the first match on PATH.
 * null if there is none (a missing binary would otherwise only show up as a PTY that exits with code 1).
 *
 * On Windows only a `.exe` or `.com` counts, and a name without one is tried with each (`claude` → `claude.exe`):
 * that is what CreateProcess starts directly (libuv's rule, the one `execFile` follows). npm's shims next to it
 * never count: the extensionless sh script does not start in a PTY, and a `.cmd` would hand the session's free-text
 * arguments (its name, the appended system prompt) to cmd.exe, whose quoting is not the C runtime's.
 */
export function findExecutable(bin: string, pathEnv = process.env.PATH ?? '', platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32';
  const candidates = (base: string) => !win ? [base] : /^\.(exe|com)$/i.test(path.extname(base)) ? [base] : [`${base}.com`, `${base}.exe`];
  const ok = (f: string) => { try { return fs.statSync(f).isFile() && (fs.accessSync(f, fs.constants.X_OK), true); } catch { return false; } };
  const first = (base: string) => candidates(base).find(ok) ?? null;
  if (bin.includes('/') || bin.includes(path.sep)) return first(path.resolve(bin));
  for (const entry of pathEnv.split(win ? ';' : path.delimiter)) {
    const dir = win ? entry.replace(/^"(.*)"$/, '$1') : entry; // Windows allows a quoted PATH entry
    if (!dir) continue;
    const f = first(path.resolve(dir, bin)); // absolute: the PTY starts it in the session's folder, not ours
    if (f) return f;
  }
  return null;
}
