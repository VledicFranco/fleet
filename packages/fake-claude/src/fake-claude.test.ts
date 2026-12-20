// Self-test: drive fake-claude through a real PTY + headless xterm, exactly like the fleet node does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fakeClaudeBin } from './index.ts';

const require = createRequire(import.meta.url);
const pty = require('node-pty') as typeof import('node-pty');
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Every temp folder is named fleet-… (what /auto-close sweeps) and removed when the file's tests end.
const made: string[] = [];
const tmp = (p: string) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `fleet-${p}`))); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// ---- hook receiver -----------------------------------------------------------------------
type Hook = { url: string; auth?: string; body: any };
const hooks: Hook[] = [];
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    hooks.push({ url: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(b || '{}') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port as number;
after(() => server.close());

const HTTP_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd'];
function settingsFor(tag: string, extra: Record<string, unknown> = {}) {
  const s: any = { hooks: {}, ...extra };
  for (const ev of HTTP_EVENTS) s.hooks[ev] = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook/${tag}`, headers: { Authorization: `Bearer ${tag}` } }] }];
  return s;
}
const hooksFor = (tag: string, ev?: string) => hooks.filter((h) => h.url === `/hook/${tag}` && (!ev || h.body.hook_event_name === ev));

function seed(configDir: string, cwd: string, usage?: { weekPct: number; sessionPct: number }) {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, '.fake-onboarded'), 'x');
  fs.writeFileSync(path.join(configDir, '.fake-credentials.json'), '{"fake":true}');
  fs.writeFileSync(path.join(configDir, '.fake-trusted.json'), JSON.stringify([cwd]));
  if (usage) fs.writeFileSync(path.join(configDir, '.fake-usage.json'), JSON.stringify(usage));
}

// ---- PTY driver ----------------------------------------------------------------------------
/** A wait of `ms` in looks 10 ms apart, not by the clock: a busy computer holds the looks up as it holds fake-claude up. */
const looks = (ms: number) => ms / 10;
function start(opts: { args?: string[]; cwd: string; configDir: string; env?: Record<string, string> }) {
  const cols = 110, rows = 32;
  const term = new Terminal({ cols, rows, allowProposedApi: true });
  const p = pty.spawn(process.execPath, [fakeClaudeBin, ...(opts.args ?? [])], {
    name: 'xterm-256color', cols, rows, cwd: opts.cwd,
    env: { ...process.env, CLAUDE_CONFIG_DIR: opts.configDir, FAKE_CLAUDE_DELAY_MS: '60', ...(opts.env ?? {}) } as Record<string, string>,
  });
  let exit: { exitCode: number } | null = null;
  let raw = '';
  p.onData((d) => { raw += d; term.write(d); });
  p.onExit((e) => { exit = e; });
  const screen = () => {
    const b = term.buffer.active;
    const out: string[] = [];
    for (let i = 0; i < term.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? '');
    return out.join('\n');
  };
  const waitFor = async (re: RegExp, timeout = 6000) => {
    for (let n = 0; n < looks(timeout); n++) { if (re.test(screen())) return; await sleep(10); }
    throw new Error(`timeout waiting for ${re}\n----- screen -----\n${screen()}`);
  };
  const waitExit = async (timeout = 4000) => {
    for (let n = 0; !exit && n < looks(timeout); n++) await sleep(10);
    return exit;
  };
  const type = async (s: string) => { p.write(s); await sleep(80); };
  const kill = async () => { if (!exit) { p.kill('SIGHUP'); await waitExit(); } };
  return { p, term, screen, waitFor, waitExit, type, kill, raw: () => raw };
}
async function waitHook(tag: string, ev: string, n = 1, timeout = 6000) {
  for (let i = 0; i < looks(timeout); i++) { if (hooksFor(tag, ev).length >= n) return hooksFor(tag, ev); await sleep(10); }
  throw new Error(`timeout waiting for hook ${ev} x${n} (${tag}); got ${hooksFor(tag).map((h) => h.body.hook_event_name).join(',')}`);
}

// ---- tests ---------------------------------------------------------------------------------
test('--version and auth status exit codes', () => {
  const dir = tmp('fc-auth-');
  const v = spawnSync(process.execPath, [fakeClaudeBin, '--version'], { encoding: 'utf8' });
  assert.equal(v.stdout.trim(), '2.1.999 (Claude Code)');
  const out = spawnSync(process.execPath, [fakeClaudeBin, 'auth', 'status'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir } });
  assert.equal(out.status, 1);
  assert.equal(JSON.parse(out.stdout).loggedIn, false);
  fs.writeFileSync(path.join(dir, '.fake-credentials.json'), '{}');
  const ok = spawnSync(process.execPath, [fakeClaudeBin, 'auth', 'status', '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir } });
  assert.equal(ok.status, 0);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.loggedIn, true);
  assert.equal(j.email, `fake+${path.basename(dir)}@example.com`);
  assert.equal(j.projectsDirectory, path.join(dir, 'projects'));
});

const flow = { configDir: '', cwd: '', sessionId: 'c0ffee00-0000-4000-8000-000000000001' };

test('fresh config: onboarding → login → trust → main, hooks + statusline + echo turn', async () => {
  flow.configDir = tmp('fc-cfg-');
  flow.cwd = tmp('fc-cwd-');
  const marker = path.join(flow.configDir, 'cmdhook.jsonl'); // outside the project, inside a folder the test removes
  const statusFile = path.join(flow.configDir, 'status.json');
  const settings = settingsFor('flow', {
    statusLine: { type: 'command', command: `cat > '${statusFile}'; echo fleet-status-ok` },
  });
  settings.hooks.SessionStart.push({ hooks: [{ type: 'command', command: `cat >> '${marker}'; echo >> '${marker}'` }] });
  const settingsFile = path.join(flow.configDir, 'settings-flow.json');
  fs.writeFileSync(settingsFile, JSON.stringify(settings));
  const s = start({ cwd: flow.cwd, configDir: flow.configDir, args: ['--session-id', flow.sessionId, '-n', 'flow', '--settings', settingsFile, '--model', 'haiku'] });
  try {
    await s.waitFor(/Let's get started\./);
    assert.match(s.screen(), /Choose the text style that looks best with your terminal/);
    assert.match(s.raw(), /\x1b\[\?1049h/);
    await s.type('\r');
    await s.waitFor(/Select login method:/);
    assert.match(s.screen(), /❯ 1\. Claude account with subscription · Individual, Team, or Enterprise/);
    await s.type('\r');
    await s.waitFor(/Browse to the following URL to sign in:/);
    await s.waitFor(/Paste code here if prompted >/);
    await s.type('abc-123');
    await s.waitFor(/Paste code here if prompted > abc-123/);
    await s.type('\r');
    await s.waitFor(/Login successful\. Press Enter to continue…/);
    await s.type('\r');
    await s.waitFor(/Quick safety check: Is this a project you created or one you trust\?/);
    assert.match(s.screen(), /❯ No, exit/);
    assert.match(s.screen(), /enter to confirm · esc to cancel/);
    await s.type('\x1b[B');
    await s.waitFor(/❯ Yes, I trust this folder/);
    await s.type('\r');
    await s.waitFor(/Claude Code v2\.1\.999/);
    assert.match(s.screen(), /Haiku 5\.5 · Claude Max/);
    assert.ok(s.screen().includes(flow.cwd));
    const start0 = await waitHook('flow', 'SessionStart');
    assert.equal(start0[0].auth, 'Bearer flow');
    assert.equal(start0[0].body.session_id, flow.sessionId);
    assert.equal(start0[0].body.source, 'startup');
    assert.ok(start0[0].body.transcript_path.endsWith(`${flow.sessionId}.jsonl`));
    await s.waitFor(/fleet-status-ok/);
    assert.ok(fs.readFileSync(marker, 'utf8').includes('"hook_event_name":"SessionStart"'), 'command hook ran');
    // a prompt: text, then a separate Enter
    await s.type('hello world');
    await s.waitFor(/❯ hello world/);
    await s.type('\r');
    await s.waitFor(/⏺ Echo: hello world/);
    await s.waitFor(/✻ Baked for 1s/);
    const ups = await waitHook('flow', 'UserPromptSubmit');
    assert.equal(ups[0].body.prompt, 'hello world');
    const stop = await waitHook('flow', 'Stop');
    assert.equal(stop[0].body.last_assistant_message, 'Echo: hello world');
    // statusline after the first turn carries rate_limits
    const t0 = Date.now();
    let st: any = {};
    while (Date.now() - t0 < 3000) {
      try { st = JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch { st = {}; } // file may be mid-rewrite
      if (st.rate_limits) break;
      await sleep(30);
    }
    assert.equal(st.rate_limits.seven_day.used_percentage, 11);
    assert.equal(st.rate_limits.five_hour.used_percentage, 6);
    assert.equal(st.session_id, flow.sessionId);
    // bracketed paste keeps newlines inside a single prompt
    await s.type('\x1b[200~line one\nline two\x1b[201~');
    await s.type('\r');
    const ups2 = await waitHook('flow', 'UserPromptSubmit', 2);
    assert.equal(ups2[1].body.prompt, 'line one\nline two');
    await waitHook('flow', 'Stop', 2);
    // shift+tab cycles the mode footer
    await s.type('\x1b[Z');
    await s.waitFor(/⏵⏵ acceptEdits mode on \(shift\+tab to cycle\)/);
    // transcript on disk
    const tr = path.join(flow.configDir, 'projects', flow.cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${flow.sessionId}.jsonl`);
    assert.ok(fs.existsSync(tr), 'transcript written');
  } finally {
    await s.kill();
  }
  await waitHook('flow', 'SessionEnd');
  const auth = spawnSync(process.execPath, [fakeClaudeBin, 'auth', 'status'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: flow.configDir } });
  assert.equal(auth.status, 0);
});

test('--resume renders history; missing session exits 1', async () => {
  const s = start({ cwd: flow.cwd, configDir: flow.configDir, args: ['--resume', flow.sessionId, '--settings', JSON.stringify(settingsFor('resume'))] });
  try {
    await s.waitFor(/⏺ Echo: hello world/);
    assert.match(s.screen(), /❯ hello world/);
    const st = await waitHook('resume', 'SessionStart');
    assert.equal(st[0].body.source, 'resume');
    assert.equal(st[0].body.session_id, flow.sessionId);
  } finally { await s.kill(); }
  const missing = start({ cwd: flow.cwd, configDir: flow.configDir, args: ['--resume', '00000000-0000-4000-8000-00000000dead'] });
  const ex = await missing.waitExit();
  assert.equal(ex?.exitCode, 1);
  assert.match(missing.screen(), /No conversation found with session ID: 00000000-0000-4000-8000-00000000dead/);
});

test('permission dialog: approve creates the file', async () => {
  const configDir = tmp('fc-perm-');
  const cwd = tmp('fc-permcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('perm'))] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('create a file named out/perm.txt');
    await s.type('\r');
    await s.waitFor(/Do you want to create out\/perm\.txt\?/);
    assert.match(s.screen(), /❯ 1\. Yes/);
    assert.match(s.screen(), /2\. Yes, and switch to accept edits/);
    assert.match(s.screen(), /3\. No/);
    const pr = await waitHook('perm', 'PermissionRequest');
    assert.equal(pr[0].body.tool_name, 'Write');
    assert.equal((await waitHook('perm', 'PreToolUse'))[0].body.tool_input.file_path, path.join(cwd, 'out/perm.txt'));
    await s.type('1');
    await s.waitFor(/⏺ Created out\/perm\.txt/);
    assert.equal(fs.readFileSync(path.join(cwd, 'out/perm.txt'), 'utf8'), 'ok\n');
    await waitHook('perm', 'PostToolUse');
    assert.equal((await waitHook('perm', 'Stop'))[0].body.last_assistant_message, 'Created out/perm.txt');
    // deny path via Esc
    await s.type('create file denied.txt');
    await s.type('\r');
    await s.waitFor(/Do you want to create denied\.txt\?/);
    await s.type('\x1b');
    await s.waitFor(/⏺ Permission denied for denied\.txt/);
    assert.ok(!fs.existsSync(path.join(cwd, 'denied.txt')));
  } finally { await s.kill(); }
});

test('a prompt that begins with «plan» ends in the plan dialog: a yes goes on in the chosen mode, a no brings the box back with no hook at all', async () => {
  const configDir = tmp('fc-plan-');
  const cwd = tmp('fc-plancwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('plan'))] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('plan fill the table');
    await s.type('\r');
    await s.waitFor(/Would you like to proceed\?/);
    await s.waitFor(/esc to cancel/);
    assert.match(s.screen(), /Ready to code\?[^]*Here is Claude's plan:[^]*fill the table[^]*❯ 1\. Yes, and use auto mode\n +2\. Yes, manually approve edits\n +3\. No, keep planning/);
    assert.doesNotMatch(s.screen(), /for shortcuts/, 'it stands in the place of the prompt box');
    assert.deepEqual((await waitHook('plan', 'PermissionRequest'))[0].body.tool_input, { plan: 'fill the table' });
    await s.type('3');
    await s.waitFor(/User rejected Claude's plan/);
    await s.waitFor(/\? for shortcuts/);
    await sleep(200);
    assert.equal(hooksFor('plan', 'Stop').length + hooksFor('plan', 'PostToolUse').length, 0);
    await s.type('plan fill it twice');
    await s.type('\r');
    await s.waitFor(/Would you like to proceed\?/);
    await s.type('1');
    await s.waitFor(/⏺ Plan approved/);
    await s.waitFor(/⏵⏵ auto mode on/);
    assert.equal((await waitHook('plan', 'PostToolUse'))[0].body.tool_name, 'ExitPlanMode');
  } finally { await s.kill(); }
});

test('«use ToolSearch» calls that tool as Claude Code does: its two hooks within the turn', async () => {
  const configDir = tmp('fc-use-');
  const cwd = tmp('fc-usecwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('use'))] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('use ToolSearch');
    await s.type('\r');
    assert.equal((await waitHook('use', 'Stop'))[0].body.last_assistant_message, 'Used ToolSearch');
    assert.deepEqual(hooksFor('use').filter((h) => h.body.tool_name).map((h) => [h.body.hook_event_name, h.body.tool_name]), [['PreToolUse', 'ToolSearch'], ['PostToolUse', 'ToolSearch']]);
  } finally { await s.kill(); }
});

test('limit reached: limit text + StopFailure, no Stop', async () => {
  const configDir = tmp('fc-limit-');
  const cwd = tmp('fc-limitcwd-');
  seed(configDir, cwd, { weekPct: 100, sessionPct: 40 });
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('limit'))] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('do some work');
    await s.type('\r');
    await s.waitFor(/You've hit your weekly limit · resets Dec 16 at 10pm/);
    const sf = await waitHook('limit', 'StopFailure');
    assert.equal(sf[0].body.error, 'rate_limit');
    await sleep(200);
    assert.equal(hooksFor('limit', 'Stop').length, 0);
    assert.equal(hooksFor('limit', 'UserPromptSubmit').length, 0);
  } finally { await s.kill(); }
});

test('/usage panel shows percentages; esc closes', async () => {
  const configDir = tmp('fc-usage-');
  const cwd = tmp('fc-usagecwd-');
  seed(configDir, cwd, { weekPct: 42, sessionPct: 7 });
  const s = start({ cwd, configDir });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('/usage');
    await s.type('\r');
    await s.waitFor(/Settings {2}Status {3}Config {3}Usage {3}Stats/);
    // The panel can arrive in more than one PTY chunk under load: wait for its last line before asserting.
    await s.waitFor(/←\/→ to switch · esc to close/);
    const scr = s.screen();
    assert.match(scr, /Current session/);
    assert.match(scr, /Resets 3pm \(Etc\/UTC\)/);
    assert.match(scr, /Current week \(all models\)/);
    assert.match(scr, / 42% used/);
    assert.match(scr, / 7% used/);
    assert.match(scr, /Resets Dec 16 at 10pm \(Etc\/UTC\)/);
    assert.match(scr, /←\/→ to switch · esc to close/);
    await s.type('\x1b');
    await s.waitFor(/\? for shortcuts/);
    assert.doesNotMatch(s.screen(), /Current week/);
  } finally { await s.kill(); }
});

test('mcp-config + append-system-prompt lines; sleep turn interrupted by Esc', async () => {
  const configDir = tmp('fc-mcp-');
  const cwd = tmp('fc-mcpcwd-');
  seed(configDir, cwd);
  const mcp = JSON.stringify({ mcpServers: { fleet: { command: 'node', args: ['x.js'] } } });
  const s = start({ cwd, configDir, args: ['--mcp-config', mcp, '--append-system-prompt', 'You are the supervisor.', '--settings', JSON.stringify(settingsFor('mcp'))] });
  try {
    await s.waitFor(/MCP servers: fleet/);
    assert.match(s.screen(), /System prompt appended \(23 chars\)/);
    await s.type('sleep 5000');
    await s.type('\r');
    await s.waitFor(/✻ Thinking… \(esc to interrupt\)/);
    await s.type('\x1b');
    await s.waitFor(/⏺ \[interrupted\]/);
    assert.equal((await waitHook('mcp', 'Stop'))[0].body.last_assistant_message, '[interrupted]');
  } finally { await s.kill(); }
});

test('Esc pressed as soon as the screen offers it interrupts the turn, even while a hook still runs', async () => {
  const configDir = tmp('fc-esc-');
  const cwd = tmp('fc-esccwd-');
  seed(configDir, cwd);
  const settings = settingsFor('esc');
  settings.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command: 'cat >/dev/null; sleep 2' }] });
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settings)] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('hello');
    await s.type('\r');
    await s.waitFor(/✻ Thinking… \(esc to interrupt\)/);
    await s.type('\x1b');
    await s.waitFor(/⏺ \[interrupted\]/);
  } finally { await s.kill(); }
});

test('non-interactive commands answer even from a working directory that no longer exists', () => {
  const gone = tmp('fc-gone-');
  const run = (args: string) => spawnSync('sh', ['-c', `cd "${gone}" && rmdir "${gone}" 2>/dev/null; "${process.execPath}" "${fakeClaudeBin}" ${args}`], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: tmp('fc-cfg-') } });
  const v = run('--version');
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^2\.1\.999 \(Claude Code\)/);
  fs.mkdirSync(gone);
  const st = run('auth status');
  assert.equal(st.status, 1, st.stderr);
  assert.equal(JSON.parse(st.stdout).loggedIn, false);
});

/** A SessionStart command hook that answers with `told: <source>` as Claude Code's hooks do, once `gate` (a file) is gone. */
function contextHook(dir: string, gate = path.join(dir, 'no-gate')): string {
  const file = path.join(dir, 'context-hook.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
while (fs.existsSync(${JSON.stringify(gate)})) await new Promise((r) => setTimeout(r, 10));
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'told: ' + input.source } }));`);
  return `'${process.execPath}' '${file}'`;
}

test('what a SessionStart hook adds is known to the conversation, is gone with a /clear or a /compact, and comes back with a resume', async () => {
  const configDir = tmp('fc-ctx-');
  const cwd = tmp('fc-ctxcwd-');
  const id = 'c0ffee00-0000-4000-8000-0000000000c1';
  seed(configDir, cwd);
  const gate = path.join(configDir, 'gate');
  fs.writeFileSync(gate, '');
  const settings = settingsFor('ctx');
  settings.hooks.SessionStart.push({ hooks: [{ type: 'command', command: contextHook(configDir, gate) }] });
  const file = path.join(configDir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  const asks = async (s: ReturnType<typeof start>, n: number) => {
    await s.type('context');
    await s.type('\r');
    return (await waitHook('ctx', 'Stop', n))[n - 1].body.last_assistant_message as string;
  };
  const s = start({ cwd, configDir, args: ['--session-id', id, '--settings', file] });
  try {
    await waitHook('ctx', 'SessionStart');
    await s.type('context');
    await s.type('\r');
    assert.equal(hooksFor('ctx', 'UserPromptSubmit').length, 0, 'a prompt waits for the hooks of the start');
    fs.rmSync(gate);
    assert.equal((await waitHook('ctx', 'Stop'))[0].body.last_assistant_message, 'told: startup');

    await s.type('/clear');
    await s.type('\r');
    assert.equal(await asks(s, 2), 'told: clear');
    const [first, second] = hooksFor('ctx', 'SessionStart').map((h) => h.body);
    assert.deepEqual([first.source, second.source, first.session_id], ['startup', 'clear', id]);
    assert.equal(hooksFor('ctx', 'SessionEnd')[0].body.reason, 'clear');
    assert.equal(hooksFor('ctx', 'SessionEnd')[0].body.session_id, id);
    assert.notEqual(second.session_id, id, 'a conversation of its own');
    assert.notEqual(second.transcript_path, first.transcript_path);
    assert.ok(fs.existsSync(first.transcript_path), 'the old one can still be resumed');
    assert.doesNotMatch(s.screen(), /told: startup/);

    await s.type('/compact');
    await s.type('\r');
    assert.equal(await asks(s, 3), 'told: compact');
    assert.equal(hooksFor('ctx', 'SessionStart')[2].body.session_id, second.session_id, 'the same conversation');
    await s.kill();

    const r = start({ cwd, configDir, args: ['--resume', second.session_id, '--settings', file] });
    try {
      assert.equal(await asks(r, 4), 'told: compact\ntold: resume', 'the transcript keeps what it was told since the compaction');
      const resumed = hooksFor('ctx', 'SessionStart')[3].body;
      assert.equal(resumed.source, 'resume');
      assert.ok(Number.isInteger(resumed.seconds_since_last_response) && resumed.seconds_since_last_response >= 0);
    } finally { await r.kill(); }
  } finally { await s.kill(); }
});

test('a hook\'s text of 10,000 characters arrives whole; a longer one as a file and its first 2,000; a failed hook adds nothing', async () => {
  const configDir = tmp('fc-big-');
  const cwd = tmp('fc-bigcwd-');
  seed(configDir, cwd);
  const settings = settingsFor('big');
  const prints = (letter: string, n: number, code = 0) => ({ hooks: [{ type: 'command', command: `'${process.execPath}' -e 'process.stdout.write("${letter}".repeat(${n})); process.exitCode = ${code}'` }] });
  settings.hooks.SessionStart.push(prints('a', 10_000), prints('b', 10_001), prints('c', 5, 1));
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settings)] });
  try {
    await s.waitFor(/\? for shortcuts/);
    await s.type('context');
    await s.type('\r');
    const told = (await waitHook('big', 'Stop'))[0].body.last_assistant_message as string;
    const count = (letter: string) => (told.match(new RegExp(`${letter}{50,}`, 'g')) ?? []).map((x) => x.length);
    assert.deepEqual([count('a'), count('b'), told.includes('ccccc')], [[10_000], [2000], false]);
    const saved = told.match(/saved to (\S+\.txt)/)![1];
    assert.equal(fs.readFileSync(saved, 'utf8').length, 10_001);
  } finally { await s.kill(); }
});
