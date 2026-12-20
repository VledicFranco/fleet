// Test support for the tools/hooks tests: a throwaway git repository in the temp dir (never this checkout, never
// ~/.fleet) and the repository root, so a test can run the hooks' real scripts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The lock reason Claude Code writes when it makes a worktree for a session (`kind` 'session'), or for an isolated
 * subagent (`kind` 'agent', `name` `agent-<id>`, with the parent session's pid), for process `pid`: its start as
 * `ps -o lstart` prints it in the C locale and UTC (as seen in a real lock, 2026-12-17). Built here with its own `ps`
 * call, independently of the hooks' code, so a test pins the hooks to that format.
 */
export function claudeLock(name, pid, kind = 'session') {
  const start = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } }).trim();
  return `claude ${kind} ${name} (pid ${pid} start ${start})`;
}

export function tempRepo() {
  // Git sets these for its hooks and for `rebase -x`; with them a test's git would write into the clone everyone shares.
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete process.env[k];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-'));
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'test');
  g('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  return { dir, g, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
