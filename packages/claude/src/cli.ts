// Non-interactive `claude` helpers. Login status comes from `claude auth status` (JSON) — Fleet never
// reads credential files or the Keychain (RFC §6.1 P-3).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildClaudeEnv, DEFAULT_CONFIG_DIR } from './launch.ts';

export interface AuthStatus {
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
  loginExpiresAt: string | null;
  projectsDirectory: string | null;
  /** Set when `claude auth status` could not run or said nothing readable: the login state is unknown, not "logged out". */
  error?: string;
}

function run(bin: string, args: string[], env: Record<string, string>, timeoutMs = 15000): Promise<{ code: number; stdout: string; failure: string | null }> {
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { code?: unknown; killed?: boolean }) | null;
      const code = e ? (typeof e.code === 'number' ? e.code : 1) : 0;
      // Not an exit status: the binary is missing, not executable, or hung past the timeout.
      const failure = !e || typeof e.code === 'number' ? null : e.killed ? `timed out after ${timeoutMs / 1000}s` : e.code === 'ENOENT' ? `${bin} not found` : String(e.code ?? e.message);
      resolve({ code, stdout: String(stdout ?? ''), failure });
    });
  });
}

export async function authStatus(bin: string, configDir: string): Promise<AuthStatus> {
  const { stdout, failure } = await run(bin, ['auth', 'status'], buildClaudeEnv(process.env, configDir));
  try {
    if (failure) throw new Error(failure);
    const j = JSON.parse(stdout.slice(stdout.indexOf('{')));
    return {
      loggedIn: Boolean(j.loggedIn),
      email: j.email ?? null,
      plan: j.planTier ?? j.subscriptionType ?? null,
      loginExpiresAt: j.loginExpiresAt ?? null,
      projectsDirectory: j.projectsDirectory ?? null,
    };
  } catch (e) {
    return { loggedIn: false, email: null, plan: null, loginExpiresAt: null, projectsDirectory: null, error: `could not read \`claude auth status\`: ${e instanceof Error ? e.message : e}` };
  }
}

export async function claudeVersion(bin: string): Promise<string | null> {
  const { code, stdout } = await run(bin, ['--version'], buildClaudeEnv(process.env, DEFAULT_CONFIG_DIR), 10000);
  return code === 0 ? stdout.trim().split(/\s+/)[0] ?? null : null;
}

export interface ExecutableLookup {
  platform?: NodeJS.Platform;
  /** Windows only: the extensions a bare name may carry (`PATHEXT`), e.g. `.COM;.EXE;.CMD`. */
  pathExt?: string;
}

/**
 * Absolute path of an executable: `bin` itself if it contains a slash, else the first match on PATH.
 * On Windows a name without an extension also matches `name` + each `PATHEXT` extension (`claude` → `claude.exe`).
 * null if there is none (a missing binary would otherwise only show up as a PTY that exits with code 1).
 */
export function findExecutable(bin: string, pathEnv = process.env.PATH ?? '', lookup: ExecutableLookup = {}): string | null {
  const win = (lookup.platform ?? process.platform) === 'win32';
  const exts = win && !path.extname(bin)
    ? ['', ...(lookup.pathExt ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)]
    : [''];
  const ok = (f: string) => { try { return fs.statSync(f).isFile() && (fs.accessSync(f, fs.constants.X_OK), true); } catch { return false; } };
  const first = (base: string) => exts.map((e) => base + e).find(ok) ?? null;
  if (bin.includes('/') || bin.includes(path.sep)) return first(path.resolve(bin));
  for (const dir of pathEnv.split(win ? ';' : path.delimiter)) {
    if (!dir) continue;
    const f = first(path.join(dir, bin));
    if (f) return f;
  }
  return null;
}
