// Non-interactive `claude` helpers. Login status comes from `claude auth status` (JSON) — Fleet never
// reads credential files or the Keychain (RFC §6.1 P-3).
import { execFile } from 'node:child_process';
import { buildClaudeEnv, DEFAULT_CONFIG_DIR } from './launch.ts';

export interface AuthStatus {
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
  loginExpiresAt: string | null;
  projectsDirectory: string | null;
}

function run(bin: string, args: string[], env: Record<string, string>, timeoutMs = 15000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout ?? '') });
    });
  });
}

export async function authStatus(bin: string, configDir: string): Promise<AuthStatus> {
  const { stdout } = await run(bin, ['auth', 'status'], buildClaudeEnv(process.env, configDir));
  try {
    const j = JSON.parse(stdout.slice(stdout.indexOf('{')));
    return {
      loggedIn: Boolean(j.loggedIn),
      email: j.email ?? null,
      plan: j.planTier ?? j.subscriptionType ?? null,
      loginExpiresAt: j.loginExpiresAt ?? null,
      projectsDirectory: j.projectsDirectory ?? null,
    };
  } catch {
    return { loggedIn: false, email: null, plan: null, loginExpiresAt: null, projectsDirectory: null };
  }
}

export async function claudeVersion(bin: string): Promise<string | null> {
  const { code, stdout } = await run(bin, ['--version'], buildClaudeEnv(process.env, DEFAULT_CONFIG_DIR), 10000);
  return code === 0 ? stdout.trim().split(/\s+/)[0] ?? null : null;
}
