import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaudeEnv, isDefaultConfigDir } from './launch.ts';

test('per-account config dirs are passed as CLAUDE_CONFIG_DIR; credentials-bearing env is stripped', () => {
  const env = buildClaudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'y', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/elsewhere', GEMINI_API_KEY: 'g' }, '/data/accounts/acc_1', {}, '/home/me');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/data/accounts/acc_1');
  assert.equal(env.PATH, '/bin');
  for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDECODE', 'GEMINI_API_KEY']) assert.equal(env[k], undefined, k);
});

test('the default ~/.claude dir runs with CLAUDE_CONFIG_DIR unset (its login is keyed to the unset variable)', () => {
  assert.equal(isDefaultConfigDir('/home/me/.claude/', '/home/me'), true);
  assert.equal(isDefaultConfigDir('/home/me/.claude-work', '/home/me'), false);
  const env = buildClaudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/home/me/.claude' }, '/home/me/.claude', {}, '/home/me');
  assert.equal('CLAUDE_CONFIG_DIR' in env, false);
});

test('findExecutable resolves PATH lookups and explicit paths, and reports a missing binary', async () => {
  const { findExecutable } = await import('./cli.ts');
  assert.equal(findExecutable('sh', '/nonexistent-dir:/bin'), '/bin/sh');
  assert.equal(findExecutable('/bin/sh'), '/bin/sh');
  assert.equal(findExecutable('definitely-not-a-fleet-binary', '/bin:/usr/bin'), null);
  assert.equal(findExecutable('/nonexistent/claude'), null);
  assert.equal(findExecutable('/etc/hosts'), null, 'not executable');
});

test('findExecutable on Windows: a bare name matches its PATHEXT extensions (claude → claude.exe), PATH splits on ;', async () => {
  const { findExecutable } = await import('./cli.ts');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-findexe-'));
  try {
    const exe = path.join(dir, 'tool.EXE');
    fs.writeFileSync(exe, '', { mode: 0o755 });
    const win = { platform: 'win32' as const, pathExt: '.COM;.EXE' };
    assert.equal(findExecutable('tool', `nonexistent-dir;${dir}`, win), exe);
    assert.equal(findExecutable(path.join(dir, 'tool'), '', win), exe, 'an explicit path without its extension');
    assert.equal(findExecutable('tool.exe2', dir, win), null, 'a name with an extension gets no other');
    assert.equal(findExecutable('tool', dir, { platform: 'linux' }), null, 'elsewhere no extension is added');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('authStatus: "logged out" only when claude says so; a missing or garbled claude is an error, not a logout', async () => {
  const { authStatus } = await import('./cli.ts');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  try {
    const script = (name: string, body: string) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
    const out = await authStatus(script('loggedout', `echo '{"loggedIn": false}'; exit 1`), dir);
    assert.equal(out.loggedIn, false);
    assert.equal(out.error, undefined);
    const missing = await authStatus(path.join(dir, 'no-such-claude'), dir);
    assert.match(missing.error ?? '', /not found/);
    const garbled = await authStatus(script('garbled', 'echo "segmentation fault"; exit 139'), dir);
    assert.match(garbled.error ?? '', /could not read/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
