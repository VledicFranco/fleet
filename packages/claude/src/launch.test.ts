import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_FILES, BROWSER_TOOLS, buildClaudeArgs, buildClaudeEnv, isDefaultConfigDir, buildSessionSettings, tellsWords } from './launch.ts';

test('per-account config dirs are passed as CLAUDE_CONFIG_DIR; credentials-bearing env is stripped', () => {
  const env = buildClaudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'y', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/elsewhere', GEMINI_API_KEY: 'g' }, '/data/accounts/acc_1', {}, '/home/me');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/data/accounts/acc_1');
  assert.equal(env.PATH, '/bin');
  for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDECODE', 'GEMINI_API_KEY']) assert.equal(env[k], undefined, k);
});

test('every claude is started with its question whose account a conversation is turned off, whatever this computer\'s own environment says of it (ADR-036)', () => {
  for (const base of [{}, { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '0' }]) assert.equal(buildClaudeEnv(base, '/data/accounts/acc_1', {}, '/home/me').CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG, '1');
});

test('a session never inherits Fleet\'s own secrets: the node and API tokens, the owner\'s, the datastores\' URLs', () => {
  const secret = { FLEET_NODE_TOKEN: 'n', FLEET_API_TOKEN: 'a', FLEET_OWNER_TOKEN: 'o', FLEET_HUB_PASSWORD: 'p', FLEET_MONGO_URL: 'mongodb://u:p@m/fleet', FLEET_PG_URL: 'postgres://u:p@pg/fleet' };
  const env = buildClaudeEnv({ PATH: '/bin', FLEET_HUB_URL: 'ws://hub:7300', ...secret }, '/data/accounts/acc_1', {}, '/home/me');
  for (const k of Object.keys(secret)) assert.equal(env[k], undefined, k);
  assert.equal(env.FLEET_HUB_URL, 'ws://hub:7300', 'where the hub is stays: it is no secret');
});

test('a vault grant is never inherited from the node, only passed for the session it was granted to (ADR-010)', () => {
  const base = { PATH: '/bin', FLEET_VAULT_URL: 'http://inherited', FLEET_VAULT_TOKEN: 'inherited' };
  const plain = buildClaudeEnv(base, '/data/accounts/acc_1', {}, '/home/me');
  assert.equal(plain.FLEET_VAULT_URL, undefined);
  assert.equal(plain.FLEET_VAULT_TOKEN, undefined);
  const granted = buildClaudeEnv(base, '/data/accounts/acc_1', { FLEET_VAULT_URL: 'http://hub/api/vault/session', FLEET_VAULT_TOKEN: 'mine' }, '/home/me');
  assert.equal(granted.FLEET_VAULT_URL, 'http://hub/api/vault/session');
  assert.equal(granted.FLEET_VAULT_TOKEN, 'mine');
});

test('the default ~/.claude dir runs with CLAUDE_CONFIG_DIR unset (its login is keyed to the unset variable)', () => {
  assert.equal(isDefaultConfigDir('/home/me/.claude/', '/home/me'), true);
  assert.equal(isDefaultConfigDir('/home/me/.claude-work', '/home/me'), false);
  const env = buildClaudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/home/me/.claude' }, '/home/me/.claude', {}, '/home/me');
  assert.equal('CLAUDE_CONFIG_DIR' in env, false);
});

test('a sealed launch can only answer: its whole line, with no tool, no MCP server and no slash command', () => {
  // All that Fleet's reader gives besides (packages/node/src/daemon/account-book.ts, managed-session.ts).
  const i = { sessionId: 'x', resume: false, name: 'reader-a', model: 'haiku', permissionMode: null, settingsFile: '/s.json' };
  const args = buildClaudeArgs({ ...i, sealed: true });
  assert.deepEqual(args, [
    '--session-id', 'x', '-n', 'reader-a', '--settings', '/s.json', '--model', 'haiku',
    '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
  ]);
  const asked = { mcpConfigFile: '/m.json', appendSystemPrompt: 'p', allowedTools: ['Bash'] };
  assert.deepEqual(buildClaudeArgs({ ...i, ...asked, sealed: true }), args, 'a caller that asks for tools as well gets none');
  // «No tool» is the empty word by itself: left out, the next flag would be read as the list, or every tool would stay.
  assert.equal(args[args.indexOf('--tools') + 1], '');
  // With --strict-mcp-config only servers named by --mcp-config count, so without one there is none, the account's own included.
  for (const never of ['--mcp-config', '--allowedTools', '--allowed-tools', '--add-dir', '--permission-mode', '--dangerously-skip-permissions', '--resume', '--continue']) assert.ok(!args.includes(never), never);
});

test('any other launch keeps its tools, its servers and its commands', () => {
  const i = { sessionId: 'x', resume: false, settingsFile: '/s.json', mcpConfigFile: '/m.json', allowedTools: ['mcp__fleet'] };
  for (const sealed of [undefined, false]) assert.deepEqual(buildClaudeArgs({ ...i, sealed }), ['--session-id', 'x', '--settings', '/s.json', '--mcp-config', '/m.json', '--allowedTools', 'mcp__fleet']);
});

test('findExecutable resolves PATH lookups and explicit paths, and reports a missing binary', async () => {
  const { findExecutable } = await import('./cli.ts');
  assert.equal(findExecutable('sh', '/nonexistent-dir:/bin'), '/bin/sh');
  assert.equal(findExecutable('/bin/sh'), '/bin/sh');
  assert.equal(findExecutable('definitely-not-a-fleet-binary', '/bin:/usr/bin'), null);
  assert.equal(findExecutable('/nonexistent/claude'), null);
  assert.equal(findExecutable('/etc/hosts'), null, 'not executable');
});

test('findExecutable on Windows: only a .exe or .com counts (claude → claude.exe); npm shims never do', async () => {
  const { findExecutable } = await import('./cli.ts');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-findexe-'));
  const make = (dir: string, ...names: string[]) => { fs.mkdirSync(dir, { recursive: true }); for (const n of names) fs.writeFileSync(path.join(dir, n), '', { mode: 0o755 }); return dir; };
  try {
    const npm = make(path.join(root, 'npm'), 'claude', 'claude.cmd', 'claude.ps1');
    const native = make(path.join(root, 'native'), 'claude.exe');
    assert.equal(findExecutable('claude', npm, 'win32'), null, "npm's sh script and .cmd are not something a PTY may start");
    assert.equal(findExecutable('claude', `${npm};nonexistent-dir;${native}`, 'win32'), path.join(native, 'claude.exe'), 'a later .exe is found');
    assert.equal(findExecutable('claude', `"${native}"`, 'win32'), path.join(native, 'claude.exe'), 'a quoted PATH entry');
    assert.equal(findExecutable(path.join(native, 'claude'), '', 'win32'), path.join(native, 'claude.exe'), 'an explicit path without its .exe');
    assert.equal(findExecutable(path.join(native, 'claude.exe'), '', 'win32'), path.join(native, 'claude.exe'), 'an explicit .exe');
    assert.equal(findExecutable(path.join(npm, 'claude.cmd'), '', 'win32'), null, 'an explicit .cmd is refused');
    assert.equal(findExecutable('claude', native, 'linux'), null, 'elsewhere no extension is added');
    const cwd = process.cwd();
    process.chdir(root);
    try {
      // Compared by real path: on macOS the temp folder is reached through a symlink (/var → /private/var), and cwd is real.
      const found = findExecutable('claude', 'native', 'win32');
      assert.ok(found && path.isAbsolute(found), 'a relative PATH entry gives an absolute path (the PTY starts in another folder)');
      assert.equal(fs.realpathSync(found), fs.realpathSync(path.join(native, 'claude.exe')));
    } finally { process.chdir(cwd); }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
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

test('authStatus gives the process of its check, by which one that hangs is ended', { skip: process.platform === 'win32' && 'its stand-in is a shell script' }, async () => {
  const { authStatus } = await import('./cli.ts');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  try {
    const bin = path.join(dir, 'hangs');
    fs.writeFileSync(bin, '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
    const at = Date.now();
    let signal: unknown;
    const st = await authStatus(bin, dir, (child) => { child.once('exit', (_, by) => { signal = by; }); child.kill(); });
    assert.deepEqual([signal, st.loggedIn, Date.now() - at < 10_000], ['SIGTERM', false, true]);
    assert.ok(st.error, 'which says nothing of the login');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a session of Fleet is given no suggested prompt: grey words in its box can be taken for a draft of the owner\'s, behind which Fleet\'s own notes wait and at times what Lysica sends is refused', () => {
  const s = buildSessionSettings({ hookUrl: 'http://127.0.0.1:1/hook/s', statuslineUrl: 'http://127.0.0.1:1/statusline/s', secret: 'x', nodeBin: '/usr/bin/node' });
  assert.equal(s.promptSuggestionEnabled, false);
});

test('ADR-040: no session of Fleet, with a browser or without, takes a file in the folder a browser\'s server writes into for the project\'s instructions: a page names its downloads, CLAUDE.md among them', () => {
  const base = { hookUrl: 'http://127.0.0.1:1/hook/s', statuslineUrl: 'http://127.0.0.1:1/statusline/s', secret: 'x', nodeBin: '/usr/bin/node' };
  for (const s of [buildSessionSettings(base), buildSessionSettings({ ...base, holdUrl: 'http://127.0.0.1:1/hold/s', holdTimeoutS: 210 })]) assert.deepEqual(s.claudeMdExcludes, [...BROWSER_FILES]);
});

test('ADR-040: the folder is named under every letter case, with a stream\'s name after it, and under both shapes of short name Windows gives it: Claude Code holds a pattern against the path as a read spelled it', () => {
  // Each pattern is «anywhere, a folder of this name, anything in it»; the name as a glob of letters, classes and `*`.
  const names = BROWSER_FILES.map((p) => { const m = /^\*\*\/(.+)\/\*\*$/.exec(p); assert.ok(m, p); return new RegExp(`^${m[1].replace(/[.~]/g, '\\$&').replace(/\*/g, '[^/]*')}$`); });
  const excluded = (folder: string) => names.some((n) => n.test(folder));
  const spellings = ['.playwright-mcp', '.Playwright-MCP', '.PLAYWRIGHT-MCP', '.playwright-MCP', 'PLAYWR~1', 'playwr~1', 'PLAYWR~2', 'PLE94B~1', 'pl0a1f~2',
    '.playwright-mcp::$INDEX_ALLOCATION', '.playwright-mcp:$I30:$INDEX_ALLOCATION', '.Playwright-Mcp::$index_allocation'];
  for (const folder of spellings) assert.equal(excluded(folder), true, folder);
  // Not every folder that begins alike: these stay. (One that begins with `.playwright-mcp`, or whose short name has such a shape, goes too: ADR-040, Consequences.)
  for (const folder of ['playwright-mcp', '.playwright', 'src', 'PLAYWR', 'docs~1', 'plan~1', 'PLUGIN~1', '.claude', 'packages']) assert.equal(excluded(folder), false, folder);
});

test('W-2 AC-3: a session with a browser has a second PreToolUse hook, of its browser\'s tools alone, at its own address and with its own limit; one without has none', () => {
  const base = { hookUrl: 'http://127.0.0.1:1/hook/s', statuslineUrl: 'http://127.0.0.1:1/statusline/s', secret: 'x', nodeBin: '/usr/bin/node' };
  const plain = buildSessionSettings(base).hooks as Record<string, Array<{ matcher?: string; hooks: Array<Record<string, unknown>> }>>;
  assert.equal(plain.PreToolUse.length, 1);
  const s = buildSessionSettings({ ...base, holdUrl: 'http://127.0.0.1:1/hold/s', holdTimeoutS: 210 }).hooks as typeof plain;
  assert.deepEqual(s.PreToolUse[0], plain.PreToolUse[0], 'the hook that tells the node of every call is as it was');
  assert.deepEqual(s.PreToolUse[1], { matcher: '^mcp__playwright__.*', hooks: [{ type: 'http', url: 'http://127.0.0.1:1/hold/s', headers: { Authorization: 'Bearer x' }, timeout: 210 }] });
  // As Claude Code reads a matcher with other characters than letters, digits, `_`, `-`, `,`, `|` and spaces: a regular expression, tested anywhere in the name.
  const m = new RegExp(BROWSER_TOOLS);
  assert.ok(m.test('mcp__playwright__browser_navigate') && m.test('mcp__playwright__browser_click'));
  for (const other of ['Bash', 'mcp__fleet__fleet_status', 'mcp__playwright', 'xmcp__playwright__browser_click', 'mcp__playwrightx__y']) assert.ok(!m.test(other), other);
  for (const ev of ['PostToolUse', 'PermissionRequest', 'Stop']) assert.equal(s[ev].length, 1, ev);
});

test('ADR-043: a session is told what Claude writes as it writes it, and when the calls it made together are all over, only where that was asked for, by a request that Claude Code waits for a second at most; a Claude Code from before that hook is never asked', () => {
  const base = { hookUrl: 'http://127.0.0.1:1/hook/s', statuslineUrl: 'http://127.0.0.1:1/statusline/s', secret: 'x', nodeBin: '/usr/bin/node' };
  for (const ev of ['MessageDisplay', 'PostToolBatch']) {
    assert.equal(ev in (buildSessionSettings(base).hooks as object), false);
    assert.deepEqual((buildSessionSettings({ ...base, words: true }).hooks as Record<string, unknown>)[ev], [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:1/hook/s', headers: { Authorization: 'Bearer x' }, timeout: 1 }] }]);
  }
  for (const [version, tells] of [['2.1.152', true], ['2.1.358', true], ['2.2.0', true], ['3.0.0', true], ['2.1.151', false], ['2.1.99', false], ['2.0.999', false], ['1.9.999', false], ['nonsense', false], [null, false]] as const) assert.equal(tellsWords(version), tells, String(version));
});
