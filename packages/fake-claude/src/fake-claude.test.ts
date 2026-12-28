// Self-test: drive fake-claude through a real PTY + headless xterm, exactly like the fleet node does (pty.testkit.ts).
// What a SessionStart hook tells the conversation: context.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fakeClaudeBin } from './index.ts';
import { hooksFor, MAIN, seed, settingsFor, sleep, start, tmp, waitHook } from './pty.testkit.ts';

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
    await s.waitFor(/Light mode \(colorblind-friendly\)/);
    assert.match(s.screen(), /Let's get started\./);
    assert.match(s.screen(), /Choose the text style that looks best with your terminal/);
    assert.match(s.raw(), /\x1b\[\?1049h/);
    await s.type('\r');
    await s.waitFor(/3\. 3rd-party platform/);
    assert.match(s.screen(), /Select login method:/);
    assert.match(s.screen(), /❯ 1\. Claude account with subscription · Individual, Team, or Enterprise/);
    await s.type('\r');
    await s.waitFor(/Browse to the following URL to sign in:/);
    await s.waitFor(/Paste code here if prompted >/);
    await s.type('abc-123');
    await s.waitFor(/Paste code here if prompted > abc-123/);
    await s.type('\r');
    await s.waitFor(/Login successful\. Press Enter to continue…/);
    await s.type('\r');
    await s.waitFor(/enter to confirm · esc to cancel/);
    assert.match(s.screen(), /Quick safety check: Is this a project you created or one you trust\?/);
    assert.match(s.screen(), /❯ No, exit/);
    await s.type('\x1b[B');
    await s.waitFor(/❯ Yes, I trust this folder/);
    await s.type('\r');
    await s.waitFor(MAIN);
    assert.match(s.screen(), /Claude Code v2\.1\.999/);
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
  await missing.waitFor(/No conversation found with session ID: 00000000-0000-4000-8000-00000000dead/);
});

test('permission dialog: approve creates the file', async () => {
  const configDir = tmp('fc-perm-');
  const cwd = tmp('fc-permcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('perm'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('create a file named out/perm.txt');
    await s.type('\r');
    await s.waitFor(/Do you want to create out\/perm\.txt\?[\s\S]*esc to cancel/);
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

test('a prompt that begins with «bash» ends in the dialog of that command, a tip under its title; a yes and a no are told, and nothing is run', async () => {
  const configDir = tmp('fc-bash-'), cwd = tmp('fc-bashcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('bash'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('bash touch a.txt');
    await s.type('\r');
    await s.waitFor(/esc to cancel/);
    assert.match(s.screen(), /\n Bash command\n Tip: auto mode handles these prompts [^]*\n\n   touch a\.txt\n   Run it\n\n Do you want to proceed\?\n ❯ 1\. Yes\n   2\. Yes, and always allow access to [^]*\n   3\. Yes, and switch to auto mode [^]*\n   4\. No/);
    assert.deepEqual((await waitHook('bash', 'PermissionRequest'))[0].body.tool_input, { command: 'touch a.txt', description: 'Run it' });
    await s.type('1');
    await s.waitFor(/⏺ Ran touch a\.txt/);
    await s.waitFor(MAIN);
    await s.type('bash touch b.txt');
    await s.type('\r');
    await s.waitFor(/esc to cancel/);
    // There is no fifth option; the arrows reach the fourth, the no.
    for (const k of ['5', '\x1b[B', '\x1b[B', '\x1b[B', '\r']) await s.type(k);
    await s.waitFor(/⏺ Permission denied for touch b\.txt/);
    await s.waitFor(MAIN);
    await s.type('bash touch c.txt');
    await s.type('\r');
    await s.waitFor(/esc to cancel/);
    await s.type('3');
    await s.waitFor(/⏺ Ran touch c\.txt/);
    await s.waitFor(/auto mode on/);
    assert.deepEqual(fs.readdirSync(cwd), []);
  } finally { await s.kill(); }
});

test('a prompt that begins with «plan» ends in the plan dialog: a yes goes on in the chosen mode, a no brings the box back with no hook at all', async () => {
  const configDir = tmp('fc-plan-');
  const cwd = tmp('fc-plancwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('plan'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('plan fill the table');
    await s.type('\r');
    await s.waitFor(/Would you like to proceed\?/);
    await s.waitFor(/esc to cancel/);
    assert.match(s.screen(), /Ready to code\?[^]*Here is Claude's plan:[^]*fill the table[^]*❯ 1\. Yes, and use auto mode\n +2\. Yes, manually approve edits\n +3\. No, keep planning/);
    assert.doesNotMatch(s.screen(), /for shortcuts/, 'it stands in the place of the prompt box');
    assert.deepEqual((await waitHook('plan', 'PermissionRequest'))[0].body.tool_input, { plan: 'fill the table' });
    await s.type('3');
    await s.waitFor(/User rejected Claude's plan/);
    await s.waitFor(MAIN);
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

test('«reach …» asks whether its command may reach each website, as the sandbox does: drawn as it was seen, no hook tells of it, and a no goes on with the turn', async () => {
  const configDir = tmp('fc-reach-');
  const cwd = tmp('fc-reachcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('reach'))] });
  const asks = (host: string, count = '') => [
    '─'.repeat(110), ` Network request outside of sandbox${count && count.padStart(74)}`, '', '╌'.repeat(110), ` Host: ${host}`, '╌'.repeat(110), '',
    ' Do you want to allow this connection?', ' ❯ 1. Yes', `   2. Yes, and don't ask again for ${host}`, '   3. No, and tell Claude what to do differently', '', ' enter to confirm · esc to cancel',
  ].join('\n');
  const last = () => s.screen().trimEnd().split('\n').slice(-13).join('\n');
  try {
    await s.waitFor(MAIN);
    await s.type('reach files.example.com other.example.com');
    await s.type('\r');
    await s.waitFor(/Host: files\.example\.com[^]*enter to confirm · esc to cancel/);
    assert.equal(last(), asks('files.example.com', '1 of 2'));
    await s.type('2');
    await s.waitFor(/Host: other\.example\.com[^]*enter to confirm · esc to cancel/);
    assert.equal(last(), asks('other.example.com', '2 of 2'));
    await s.type('\x1b');
    await s.waitFor(/⏺ Reached files\.example\.com, not other\.example\.com/);
    await s.waitFor(MAIN);
    // A website that was allowed for good is not asked about again.
    await s.type('reach files.example.com other.example.com');
    await s.type('\r');
    await s.waitFor(/Host: other\.example\.com[^]*enter to confirm · esc to cancel/);
    assert.equal(last(), asks('other.example.com'));
    await s.type('1');
    await s.waitFor(/⏺ Reached files\.example\.com, other\.example\.com/);
    assert.deepEqual((await waitHook('reach', 'PreToolUse'))[0].body.tool_input, { command: 'curl -s https://files.example.com https://other.example.com' });
    await waitHook('reach', 'Stop');
    assert.deepEqual(['PermissionRequest', 'PostToolUse'].map((h) => hooksFor('reach', h).length), [0, 2]);
  } finally { await s.kill(); }
});

test('«use ToolSearch» calls that tool as Claude Code does: its two hooks within the turn', async () => {
  const configDir = tmp('fc-use-');
  const cwd = tmp('fc-usecwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('use'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('use ToolSearch');
    await s.type('\r');
    assert.equal((await waitHook('use', 'Stop'))[0].body.last_assistant_message, 'Used ToolSearch');
    assert.deepEqual(hooksFor('use').filter((h) => h.body.tool_name).map((h) => [h.body.hook_event_name, h.body.tool_name]), [['PreToolUse', 'ToolSearch'], ['PostToolUse', 'ToolSearch']]);
  } finally { await s.kill(); }
});

test('FAKE_CLAUDE_ANSWERS: a prompt that holds these words gets this answer, any other the echo', async () => {
  const configDir = tmp('fc-answers-');
  const cwd = tmp('fc-answerscwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: [], env: { FAKE_CLAUDE_ANSWERS: JSON.stringify({ 'water the plants': 'It has started.' }) } });
  try {
    await s.waitFor(MAIN);
    for (const [prompt, answer] of [['please water the plants today', /⏺ It has started\./], ['water the garden', /⏺ Echo: water the garden/]] as const) {
      await s.type(prompt);
      await s.type('\r');
      await s.waitFor(answer);
    }
  } finally { await s.kill(); }
});

test('limit reached: limit text + StopFailure, no Stop', async () => {
  const configDir = tmp('fc-limit-');
  const cwd = tmp('fc-limitcwd-');
  seed(configDir, cwd, { weekPct: 100, sessionPct: 40 });
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('limit'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('do some work');
    await s.type('\r');
    await s.waitFor(/You've hit your weekly limit · resets Dec 16 at 10pm/);
    const sf = await waitHook('limit', 'StopFailure');
    assert.deepEqual([sf[0].body.error, sf[0].body.last_assistant_message], ['rate_limit', "You've hit your weekly limit · resets Dec 16 at 10pm"]);
    await sleep(200);
    assert.equal(hooksFor('limit', 'Stop').length, 0);
    assert.equal(hooksFor('limit', 'UserPromptSubmit').length, 0);
    // On a phone's width the notice goes on in the next line, set in under its first words.
    s.term.resize(47, 32);
    s.p.resize(47, 32);
    await s.waitFor(/^ {2}⎿ \u00a0You've hit your weekly limit · resets Dec\n {5}16 at 10pm$/m);
  } finally { await s.kill(); }
});

test('/usage panel shows percentages; esc closes', async () => {
  const configDir = tmp('fc-usage-');
  const cwd = tmp('fc-usagecwd-');
  seed(configDir, cwd, { weekPct: 42, sessionPct: 7 });
  const s = start({ cwd, configDir });
  try {
    await s.waitFor(MAIN);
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
    await s.waitFor(MAIN);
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
    await s.waitFor(MAIN);
    assert.match(s.screen(), /MCP servers: fleet/);
    assert.match(s.screen(), /System prompt appended \(23 chars\)/);
    await s.type('sleep 5000');
    await s.type('\r');
    await s.waitFor(/✻ Thinking… \(esc to interrupt\)/);
    await s.type('\x1b');
    await s.waitFor(/⏺ \[interrupted\]/);
    assert.equal((await waitHook('mcp', 'Stop'))[0].body.last_assistant_message, '[interrupted]');
  } finally { await s.kill(); }
});

test('the prompt box as 2.1.358 draws it where it shows the terminal\'s own cursor: before the first prompt a hint, dim to its last letter, with the cursor on its first; behind what is typed the cursor, and nothing else; ← opens the agent view, its hint grey with its first letter under a caret of its own, Esc returns; «!» is shell mode', async () => {
  const configDir = tmp('fc-hint-');
  const cwd = tmp('fc-hintcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('hint'))] });
  /** The box's line, the one above the last rule, as drawn: each cell with i (inverse), d (dim), g (a colour of 24 bits). */
  const boxLine = (n = 12) => {
    const b = s.term.buffer.active, cell = b.getNullCell(), at = (y: number) => b.getLine(b.viewportY + y)!;
    let end = s.term.rows - 1;
    while (end > 0 && !/^─{10,}/.test(at(end).translateToString(true))) end--;
    const line = at(end - 1);
    return Array.from({ length: n }, (_, x) => { const c = line.getCell(x, cell)!; return `${c.getChars() || ' '}${c.isInverse() ? 'i' : ''}${c.isDim() ? 'd' : ''}${c.isFgRGB() ? 'g' : ''}`; }).join('|');
  };
  const cursorHidden = () => s.raw().lastIndexOf('\x1b[?25l') > s.raw().lastIndexOf('\x1b[?25h');
  /** What stands under the cursor, and how many cells are before it. */
  const cursorOn = () => { const b = s.term.buffer.active; return [b.cursorX, b.getLine(b.baseY + b.cursorY)!.translateToString(true)]; };
  const HINT = '❯| |Td|rd|yd| d|"d|hd|od|wd| d|dd';
  try {
    await s.waitFor(MAIN);
    assert.equal(boxLine(), HINT);
    assert.deepEqual([cursorHidden(), cursorOn()], [false, [2, '❯ Try "how does <filepath> work?"']]);
    await s.type('hi');
    await s.waitFor(/^❯ hi *\n─{10,}\n {2}\? for shortcuts$/m);
    assert.equal(boxLine(6), '❯| |h|i| | ', 'typed words are drawn as they are');
    assert.deepEqual([cursorHidden(), cursorOn()], [false, [4, '❯ hi']], 'the cursor behind them');
    await s.type('\x7f\x7f');
    await s.waitFor(/^❯ Try "how does/m);
    assert.equal(boxLine(), HINT, 'the hint again');
    await s.type('hi');
    await s.type('\r');
    await s.waitFor(/⏺ Echo: hi/);
    await s.waitFor(MAIN);
    // After a turn the fake draws no suggestion either: an assumption, for the recorded run had no turn (its README, «Not seen»).
    assert.equal(boxLine(4), '❯| | | ', 'after a turn: no suggestion, as assumed');
    await s.type('\x1b[D');
    await s.waitFor(/^❯ describe a task for a new session\n─{10,}\n {2}enter to return · space to reply · ctrl\+x to remove · \? for shortcuts$/m);
    assert.equal(boxLine(6), '❯g| g|di|eg|sg|cg', 'the agent view\'s hint: grey, not dim, its first letter inverse');
    assert.ok(cursorHidden(), 'there it draws its own caret');
    assert.match(s.screen(), /Your session moved to the background · enter to open · esc to return/);
    // Keys are handled in order, so a screen drawn for the x would come before Esc's: once Esc's is drawn, it is the only one.
    const mark = s.raw().length;
    await s.type('x');
    await s.type('\x1b');
    await s.waitFor(MAIN);
    assert.equal(s.raw().slice(mark).split('\x1b[2J').length - 1, 1, 'nothing typed there: only Esc drew a screen');
    assert.equal(boxLine(4), '❯| | | ', 'nor in the main box');
    await s.type('!');
    await s.waitFor(/^! *\n─{10,}\n {2}\? for shortcuts$/m);
    assert.equal(boxLine(4), '!| | | ', 'the box holds «!» where the mark was, and the cursor');
    assert.deepEqual([cursorHidden(), cursorOn()[0]], [false, 2]);
  } finally { await s.kill(); }
});

test('«/cd <folder>» asks whether to trust it in the place of the prompt box, and no hook tells of it; an Enter takes what is marked, «No, stay put» first, and Esc is the no', async () => {
  const configDir = tmp('fc-cd-');
  const cwd = tmp('fc-cdcwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('cd'))] });
  /** What stands below the last rule: the question and nothing of the box. */
  const place = () => { const ls = s.screen().split('\n').map((l) => l.trimEnd()); return ls.slice(ls.findLastIndex((l) => /^─{10,}$/.test(l)) + 1).join('\n').trimEnd(); };
  const question = (stay: string, move: string) => ` Moving to a new directory:

 /w/some-cloned-repo

 This session hasn't worked here before. Is this a directory you created or one you trust?

 ${stay} No, stay put
 ${move} Yes, move here

 enter to confirm · esc to cancel`; // packages/claude classify.test.ts, CD
  try {
    await s.waitFor(MAIN);
    for (const answer of ['\x1b', '\r', '\x1b[B\r']) {
      await s.type('/cd /w/some-cloned-repo');
      await s.type('\r');
      await s.waitFor(/enter to confirm · esc to cancel/);
      assert.equal(place(), question('❯', ' '));
      if (answer.length > 1) { await s.type('\x1b[B'); await s.waitFor(/❯ Yes, move here/); assert.equal(place(), question(' ', '❯')); await s.type('\r'); } else await s.type(answer);
      await s.waitFor(MAIN);
      assert.doesNotMatch(s.screen(), /Moving to a new directory/);
    }
    await s.type('hello');
    await s.type('\r');
    await s.waitFor(/⏺ Echo: hello/);
    await waitHook('cd', 'Stop');
    assert.deepEqual(hooksFor('cd').map((h) => h.body.hook_event_name), ['SessionStart', 'UserPromptSubmit', 'MessageDisplay', 'Stop']);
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
    await s.waitFor(MAIN);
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
