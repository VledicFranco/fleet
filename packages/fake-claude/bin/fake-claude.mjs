#!/usr/bin/env node
// fake-claude — scripted stand-in for the Claude Code CLI, used by Fleet e2e tests.
// Reproduces the screens, hooks, statusline and transcript behaviour the fleet depends on
// (see docs/spec.md "Screens fake-claude must reproduce"). Zero dependencies.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const VERSION = '2.1.999';
const LIMIT_MSG = "You've hit your weekly limit · resets Dec 16 at 10pm";
const argv = process.argv.slice(2);
const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.fake-claude');
const FILES = {
  onboarded: path.join(configDir, '.fake-onboarded'),
  creds: path.join(configDir, '.fake-credentials.json'),
  trusted: path.join(configDir, '.fake-trusted.json'),
  usage: path.join(configDir, '.fake-usage.json'),
};
const LOG = process.env.FAKE_CLAUDE_LOG;
const log = (...a) => { if (LOG) try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`); } catch {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const fileOrJson = (v) => { if (v == null) return null; const s = String(v).trim(); try { return s.startsWith('{') ? JSON.parse(s) : JSON.parse(fs.readFileSync(s, 'utf8')); } catch { return null; } };

// ------------------------------------------------------------------ non-interactive commands
if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(`${VERSION} (Claude Code)\n`); process.exit(0); }

if (argv[0] === 'auth' && argv[1] === 'status') {
  const creds = readJson(FILES.creds, null);
  const projectsDirectory = path.join(configDir, 'projects');
  if (argv.includes('--text')) {
    if (creds) process.stdout.write(`Login method: Claude Max account\nEmail: fake+${path.basename(configDir)}@example.com\n`);
    else process.stdout.write('Not logged in\n');
  } else {
    const out = creds
      ? { loggedIn: true, authMethod: 'claude.ai', email: `fake+${path.basename(configDir)}@example.com`, subscriptionType: 'max', planTier: 'max_20x', loginExpiresAt: new Date(Date.now() + 30 * 86400e3).toISOString(), configDirectory: configDir, projectsDirectory }
      : { loggedIn: false, authMethod: 'none', configDirectory: configDir, projectsDirectory, loginExpiresAt: null };
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  }
  process.exit(creds ? 0 : 1);
}

// ------------------------------------------------------------------ interactive flags
const opts = { sessionId: null, resume: null, name: null, model: null, mode: null, settings: null, mcp: null, appendSystemPrompt: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === '--session-id') opts.sessionId = next();
  else if (a === '--resume' || a === '-r') opts.resume = next();
  else if (a === '-n' || a === '--name') opts.name = next();
  else if (a === '--model') opts.model = next();
  else if (a === '--permission-mode') opts.mode = next();
  else if (a === '--settings') opts.settings = fileOrJson(next());
  else if (a === '--mcp-config') opts.mcp = next();
  else if (a === '--append-system-prompt') opts.appendSystemPrompt = next();
}
const sessionId = opts.resume || opts.sessionId || crypto.randomUUID();
const cwd = process.cwd();
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
const transcriptPath = path.join(configDir, 'projects', slug, `${sessionId}.jsonl`);
const settings = opts.settings || {};
const modelId = opts.model || 'claude-opus-5-5';
const modelDisplay = /haiku/i.test(modelId) ? 'Haiku 5.5' : /sonnet/i.test(modelId) ? 'Sonnet 5.5' : 'Opus 5.5';
const DELAY = Number(process.env.FAKE_CLAUDE_DELAY_MS ?? 400);
const PCT_PER_PROMPT = Number(process.env.FAKE_CLAUDE_PCT_PER_PROMPT ?? 1);
let mcpLine = null;
if (opts.mcp != null) {
  const m = fileOrJson(opts.mcp);
  mcpLine = m && m.mcpServers ? `MCP servers: ${Object.keys(m.mcpServers).join(', ')}` : 'MCP servers: (invalid config)';
}

// Resume: the transcript must exist in this config dir (that is what a handoff copies).
const history = [];
if (opts.resume) {
  if (!fs.existsSync(transcriptPath)) { process.stdout.write(`No conversation found with session ID: ${opts.resume}\n`); process.exit(1); }
  for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { history.push(JSON.parse(line)); } catch {}
  }
}

// ------------------------------------------------------------------ process-hygiene test switches
// FAKE_CLAUDE_LINGER=1: start two helpers that do not exit with us, like an MCP server or a tool shell that
//   ignores the hangup. One stays in our process group and ignores SIGHUP and SIGTERM (only SIGKILL ends it);
//   one runs in its own session, like a background job that left the group. Pids go to <cwd>/.fake-claude-procs.json.
// FAKE_CLAUDE_STUCK=1: ignore SIGHUP, SIGTERM and a closed terminal, like a claude hung while shutting down.
// Everything started this way exits on its own after 120s, so a broken test run cannot leak processes.
const STUCK = process.env.FAKE_CLAUDE_STUCK === '1';
if (process.env.FAKE_CLAUDE_LINGER === '1') {
  const linger = (ignore) => `${ignore.map((sig) => `process.on('${sig}',()=>{});`).join('')}setTimeout(()=>{},120000)`;
  const inGroup = spawn(process.execPath, ['-e', linger(['SIGHUP', 'SIGTERM']), 'fake-claude-helper-group'], { stdio: 'ignore' });
  const escaped = spawn(process.execPath, ['-e', linger(['SIGHUP']), 'fake-claude-helper-detached'], { stdio: 'ignore', detached: true });
  inGroup.unref(); escaped.unref();
  try { writeJson(path.join(cwd, '.fake-claude-procs.json'), { claude: process.pid, sessionId, helpers: [inGroup.pid, escaped.pid] }); } catch {}
}
if (STUCK) setTimeout(() => process.exit(0), 120000);

// ------------------------------------------------------------------ state
const COLOR = { orange: '\x1b[38;2;215;119;87m', gray: '\x1b[38;5;245m', dim: '\x1b[38;5;240m', red: '\x1b[38;2;255;107;128m', yellow: '\x1b[38;2;255;193;7m', blue: '\x1b[38;2;177;185;249m', bold: '\x1b[1m', reset: '\x1b[0m' };
const MODES = ['default', 'acceptEdits', 'plan', 'auto'];
const S = {
  screen: 'main', themeSel: 0, loginSel: 0, code: '', trustSel: 0,
  input: '', conv: [], busy: false, mode: opts.mode || 'default', permission: null, usagePanel: false,
  statusText: null, turns: 0, queue: [], interrupt: null, started: false, exiting: false, ctrlCAt: 0, note: null,
};
for (const h of history) {
  const content = typeof h.message?.content === 'string' ? h.message.content : '';
  if (h.type === 'user') S.conv.push({ text: `❯ ${content}`, color: COLOR.gray });
  else if (h.type === 'assistant') S.conv.push({ text: `⏺ ${content}` }, { text: '✻ Baked for 1s', color: COLOR.dim });
}
const isTrusted = () => {
  const list = readJson(FILES.trusted, []);
  let real = cwd; try { real = fs.realpathSync(cwd); } catch {}
  return Array.isArray(list) && list.some((t) => { if (t === cwd || t === real) return true; try { return fs.realpathSync(t) === real; } catch { return false; } });
};
const readUsage = () => ({ weekPct: 10, sessionPct: 5, ...readJson(FILES.usage, {}) });

// ------------------------------------------------------------------ hooks + statusline
function runCommand(command, input, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code, out }); };
    let child;
    try { child = spawn('sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'], cwd }); } catch { return resolve({ code: -1, out: '' }); }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(-1); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => finish(-1));
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function fireHook(event, extra = {}) {
  const groups = settings.hooks?.[event];
  if (!Array.isArray(groups)) return;
  const payload = { session_id: sessionId, transcript_path: transcriptPath, cwd, hook_event_name: event, permission_mode: S.mode, ...extra };
  const body = JSON.stringify(payload);
  for (const g of groups) {
    for (const h of g?.hooks ?? []) {
      try {
        if (h.type === 'http' && h.url) {
          await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(h.headers || {}) }, body, signal: AbortSignal.timeout(5000) }).then((r) => r.text()).catch(() => {});
        } else if (h.type === 'command' && h.command) {
          await runCommand(h.command, body);
        }
      } catch (e) { log('hook error', event, String(e)); }
    }
  }
  log('hook', event);
}

async function runStatusline() {
  const cmd = settings.statusLine?.command;
  if (!cmd) return;
  const u = readUsage();
  const now = Math.floor(Date.now() / 1000);
  const input = {
    session_id: sessionId, transcript_path: transcriptPath, cwd, session_name: opts.name, version: VERSION,
    model: { id: modelId, display_name: modelDisplay }, cost: { total_cost_usd: Number((S.turns * 0.0012).toFixed(6)) },
    context_window: { used_percentage: Math.min(100, S.turns * 2) },
  };
  if (S.turns > 0) input.rate_limits = { five_hour: { used_percentage: u.sessionPct, resets_at: now + 3 * 3600 }, seven_day: { used_percentage: u.weekPct, resets_at: now + 5 * 86400 } };
  const { out } = await runCommand(cmd, JSON.stringify(input));
  S.statusText = out.split('\n')[0] ?? '';
  render();
}

// ------------------------------------------------------------------ rendering
const cols = () => process.stdout.columns || 80;
const rows = () => process.stdout.rows || 24;
const L = (text = '', color) => ({ text, color });

function wrap(line, width) {
  const { text, color } = line;
  if (text.length <= width) return [line];
  const out = [];
  let rest = text;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(' ', width);
    if (cut <= 0) cut = width;
    out.push({ text: rest.slice(0, cut), color });
    rest = rest.slice(cut).replace(/^ /, ' ');
    if (rest.trim() === '') { rest = ''; break; }
  }
  if (rest) out.push({ text: rest, color });
  return out;
}

function screenLines() {
  const W = cols();
  const rule = (ch = '─') => L(ch.repeat(W), COLOR.dim);
  const sel = (on, text) => L(`${on ? ' ❯ ' : '   '}${text}`, on ? COLOR.blue : undefined);
  switch (S.screen) {
    case 'onboarding':
      return [
        L(' Welcome to Claude Code v' + VERSION, COLOR.bold), L('.'.repeat(Math.min(58, W)), COLOR.dim),
        L('       █████████', COLOR.orange), L('      ██▄█████▄██', COLOR.orange), L('       █████████', COLOR.orange), L('.......█ █   █ █' + '.'.repeat(Math.max(0, Math.min(58, W) - 16)), COLOR.orange),
        L(), L(" Let's get started."), L(), L(' Choose the text style that looks best with your terminal', COLOR.bold), L(' To change this later, run /theme', COLOR.gray), L(),
        ...['✔ Auto (match terminal)', '  Dark mode', '  Light mode', '  Dark mode (colorblind-friendly)', '  Light mode (colorblind-friendly)'].map((t, i) => sel(S.themeSel === i, t)),
      ];
    case 'login-method':
      return [
        L(' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.'), L(),
        L(' Select login method:', COLOR.bold), L(),
        ...['1. Claude account with subscription · Individual, Team, or Enterprise', '2. Anthropic Console account · API usage billing', '3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI'].map((t, i) => sel(S.loginSel === i, t)),
      ];
    case 'login-code':
      return [L(' Browse to the following URL to sign in:'), L(), L(' https://claude.ai/oauth/authorize?fake=1&code=true', COLOR.blue), L(), L(` Paste code here if prompted > ${S.code}`)];
    case 'login-done':
      return [L(' Login successful. Press Enter to continue…', COLOR.bold)];
    case 'trust':
      return [
        rule(), L(' Accessing workspace:', COLOR.yellow), L(), L(` ${cwd}`, COLOR.bold), L(),
        L(" Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first."),
        L(), L(" Claude Code'll be able to read, edit, and execute files here."), L(), L(' Security guide', COLOR.gray), L(),
        sel(S.trustSel === 0, 'No, exit'), sel(S.trustSel === 1, 'Yes, I trust this folder'), L(), L(' enter to confirm · esc to cancel', COLOR.gray),
      ];
    default:
      return mainLines(W, rule);
  }
}

function mainLines(W, rule) {
  const top = [
    L(` ▐▛███▜▌   Claude Code v${VERSION}`, COLOR.orange),
    L(`▝▜█████▛▘  ${modelDisplay} · Claude Max`, COLOR.gray),
    L(`  ▘▘ ▝▝    ${cwd}`, COLOR.gray),
  ];
  if (mcpLine) top.push(L(mcpLine, COLOR.gray));
  if (opts.appendSystemPrompt != null) top.push(L(`System prompt appended (${opts.appendSystemPrompt.length} chars)`, COLOR.gray));
  top.push(L());
  let bottom;
  let cursorLine = -1;
  let cursorCol = 1;
  if (S.usagePanel) {
    const u = readUsage();
    const bar = (pct) => '█'.repeat(Math.max(0, Math.min(50, Math.round(pct / 2)))).padEnd(50);
    bottom = [
      rule('▔'), L('  Settings  Status   Config   Usage   Stats', COLOR.bold), L(),
      L('  Current session', COLOR.bold), L(`  ${bar(u.sessionPct)} ${u.sessionPct}% used`), L('  Resets 3pm (Etc/UTC)', COLOR.gray), L(),
      L('  Current week (all models)', COLOR.bold), L(`  ${bar(u.weekPct)} ${u.weekPct}% used`), L('  Resets Dec 16 at 10pm (Etc/UTC)', COLOR.gray), L(),
      L('  ←/→ to switch · esc to close', COLOR.gray),
    ];
  } else if (S.permission) {
    const p = S.permission;
    const opt = (i, t) => L(`${p.sel === i ? ' ❯ ' : '   '}${t}`, p.sel === i ? COLOR.blue : undefined);
    bottom = [
      rule(), L(' Create file', COLOR.blue), L(` ${p.file}`), L('╌'.repeat(W), COLOR.dim), L('  1 ok'), L('╌'.repeat(W), COLOR.dim),
      L(` Do you want to create ${p.file}?`, COLOR.bold),
      opt(0, '1. Yes'), opt(1, '2. Yes, and switch to accept edits (auto-approve file edits) for this session (shift+tab)'), opt(2, '3. No'),
      L(), L(' esc to cancel', COLOR.gray),
    ];
  } else {
    const inputLines = S.input.split('\n');
    bottom = [];
    if (S.busy) bottom.push(L('✻ Thinking… (esc to interrupt)', COLOR.orange));
    else if (S.note) bottom.push(L(S.note, COLOR.gray));
    bottom.push(rule());
    cursorLine = bottom.length + inputLines.length - 1;
    inputLines.forEach((t, i) => bottom.push(L(`${i === 0 ? '❯ ' : '  '}${t}`)));
    cursorCol = 3 + inputLines[inputLines.length - 1].length;
    bottom.push(rule());
    if (S.statusText != null && settings.statusLine?.command) bottom.push(L(`  ${S.statusText}`));
    bottom.push(S.mode === 'default' ? L('  ? for shortcuts', COLOR.gray) : L(`  ⏵⏵ ${S.mode} mode on (shift+tab to cycle)`, COLOR.yellow));
  }
  const wrapAll = (ls) => ls.flatMap((l) => wrap(l, W));
  const topW = wrapAll(top);
  const bottomW = wrapAll(bottom);
  const room = Math.max(0, rows() - topW.length - bottomW.length);
  const visibleConv = room === 0 ? [] : wrapAll(S.conv).slice(-room);
  const filler = Array.from({ length: Math.max(0, room - visibleConv.length) }, () => L());
  const lines = [...topW, ...visibleConv, ...filler, ...bottomW].slice(-rows());
  const row = Math.max(0, lines.length - bottomW.length + cursorLine);
  return { lines, cursor: cursorLine >= 0 ? { row, col: cursorCol } : null };
}

function render() {
  if (S.exiting) return;
  const W = cols();
  const res = screenLines();
  const lines = Array.isArray(res) ? res.flatMap((l) => wrap(l, W)).slice(0, rows()) : res.lines;
  const cursor = Array.isArray(res) ? null : res.cursor;
  const body = lines.map((l) => (l.color ? `${l.color}${l.text.slice(0, W)}${COLOR.reset}` : l.text.slice(0, W))).join('\r\n');
  const cur = cursor ? `\x1b[${Math.min(rows(), cursor.row + 1)};${Math.min(W, cursor.col)}H` : '';
  try { process.stdout.write(`\x1b[H\x1b[2J${body}${cur}`); } catch {}
}

// ------------------------------------------------------------------ flows
function nextAfterLogin() {
  if (!isTrusted()) { S.screen = 'trust'; S.trustSel = 0; render(); return; }
  enterMain();
}
function afterOnboarding() {
  if (!readJson(FILES.creds, null)) { S.screen = 'login-method'; S.loginSel = 0; render(); return; }
  nextAfterLogin();
}
async function enterMain() {
  S.screen = 'main';
  render();
  if (!S.started) {
    S.started = true;
    await fireHook('SessionStart', { source: opts.resume ? 'resume' : 'startup', model: modelId });
    runStatusline();
    processQueue();
  }
}

function appendTranscript(type, content) {
  try {
    fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
    fs.appendFileSync(transcriptPath, JSON.stringify({ type, sessionId, timestamp: new Date().toISOString(), cwd, message: { role: type, content } }) + '\n');
  } catch (e) { log('transcript error', String(e)); }
}

function busyWait(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { S.interrupt = null; resolve('done'); }, ms);
    S.interrupt = () => { clearTimeout(t); S.interrupt = null; resolve('interrupted'); };
  });
}

async function doCreate(file) {
  const abs = path.resolve(cwd, file);
  const toolInput = { file_path: abs, content: 'ok\n' };
  S.conv.push(L(`⏺ Write(${file})`, COLOR.bold));
  render();
  await fireHook('PreToolUse', { tool_name: 'Write', tool_input: toolInput, tool_use_id: `toolu_${crypto.randomBytes(6).toString('hex')}` });
  let decision;
  if (S.mode === 'dontAsk') decision = 'deny';
  else if (['acceptEdits', 'auto', 'bypassPermissions'].includes(S.mode)) decision = 'allow';
  else {
    S.busy = false;
    const pending = new Promise((resolve) => { S.permission = { file, sel: 0, resolve }; });
    render();
    await fireHook('PermissionRequest', { tool_name: 'Write', tool_input: toolInput });
    decision = await pending;
    S.permission = null;
    S.busy = true;
    render();
  }
  if (decision === 'deny') return `Permission denied for ${file}`;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'ok\n');
  await fireHook('PostToolUse', { tool_name: 'Write', tool_input: toolInput, tool_response: { filePath: abs, success: true } });
  return `Created ${file}`;
}

async function runTurn(text) {
  const u = readUsage();
  if (u.weekPct >= 100 || u.sessionPct >= 100) {
    S.conv.push(L(`❯ ${text}`, COLOR.gray), L(`  ⎿ ${LIMIT_MSG}`, COLOR.red));
    render();
    await fireHook('StopFailure', { error: 'rate_limit', error_message: LIMIT_MSG });
    processQueue();
    return;
  }
  S.conv.push(L(`❯ ${text}`, COLOR.gray));
  S.busy = true;
  S.note = null;
  render();
  await fireHook('UserPromptSubmit', { prompt: text });
  appendTranscript('user', text);
  const create = /create (?:a )?file (?:named )?([\w.\-\/]+)/i.exec(text);
  const slp = /^sleep (\d+)/i.exec(text);
  const r = await busyWait(slp ? Number(slp[1]) : DELAY);
  let answer;
  if (r === 'interrupted') answer = '[interrupted]';
  else if (create) answer = await doCreate(create[1]);
  else answer = `Echo: ${text}`;
  S.busy = false;
  S.conv.push(L(`⏺ ${answer}`), L('✻ Baked for 1s', COLOR.dim));
  appendTranscript('assistant', answer);
  const nu = readUsage();
  nu.weekPct = Math.min(100, nu.weekPct + PCT_PER_PROMPT);
  nu.sessionPct = Math.min(100, nu.sessionPct + PCT_PER_PROMPT);
  writeJson(FILES.usage, nu);
  S.turns++;
  render();
  await fireHook('Stop', { last_assistant_message: answer, stop_hook_active: false });
  await runStatusline();
  processQueue();
}

function processQueue() {
  if (S.busy || S.permission || S.screen !== 'main' || !S.started) return;
  const next = S.queue.shift();
  if (next != null) runTurn(next);
}

function submit() {
  const text = S.input.trim();
  S.input = '';
  if (!text) { render(); return; }
  if (text.startsWith('/')) {
    const cmd = text.split(/\s+/)[0];
    if (cmd === '/usage') { S.usagePanel = true; render(); return; }
    if (cmd === '/exit') { exit(0, 'prompt_input_exit'); return; }
    S.conv.push(L(`❯ ${text}`, COLOR.gray), L(`  ⎿ Unknown command: ${cmd}`, COLOR.gray));
    render();
    return;
  }
  if (S.busy || S.permission) { S.queue.push(text); render(); return; }
  runTurn(text);
}

async function exit(code, reason) {
  if (S.exiting) return;
  if (S.started) await Promise.race([fireHook('SessionEnd', { reason }), sleep(1000)]);
  S.exiting = true;
  try { process.stdout.write('\x1b[?2004l\x1b[?1049l'); } catch {}
  log('exit', code, reason);
  process.exit(code);
}

// ------------------------------------------------------------------ input handling
function onKey(k) {
  log('key', k.type, k.ch ?? '');
  if (k.type === 'ctrl-c') {
    if (S.screen === 'main' && S.input) { S.input = ''; render(); return; }
    const now = Date.now();
    if (now - S.ctrlCAt < 1000) { exit(0, 'prompt_input_exit'); return; }
    S.ctrlCAt = now; S.note = 'Press Ctrl-C again to exit'; render();
    return;
  }
  switch (S.screen) {
    case 'onboarding':
      if (k.type === 'up') S.themeSel = Math.max(0, S.themeSel - 1);
      else if (k.type === 'down') S.themeSel = Math.min(4, S.themeSel + 1);
      else if (k.type === 'enter') { fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(FILES.onboarded, new Date().toISOString()); afterOnboarding(); return; }
      render();
      return;
    case 'login-method':
      if (k.type === 'up') S.loginSel = Math.max(0, S.loginSel - 1);
      else if (k.type === 'down') S.loginSel = Math.min(2, S.loginSel + 1);
      else if (k.type === 'char' && /^[123]$/.test(k.ch)) { S.loginSel = Number(k.ch) - 1; S.screen = 'login-code'; S.code = ''; }
      else if (k.type === 'enter') { S.screen = 'login-code'; S.code = ''; }
      render();
      return;
    case 'login-code':
      if (k.type === 'char' || k.type === 'paste') S.code += k.ch.replace(/[\r\n]/g, '');
      else if (k.type === 'backspace') S.code = S.code.slice(0, -1);
      else if (k.type === 'esc') S.screen = 'login-method';
      else if (k.type === 'enter' && S.code.trim()) {
        writeJson(FILES.creds, { fake: true, createdAt: new Date().toISOString() });
        S.screen = 'login-done';
      }
      render();
      return;
    case 'login-done':
      if (k.type === 'enter') { nextAfterLogin(); return; }
      return;
    case 'trust':
      if (k.type === 'up' || k.type === 'down') S.trustSel = S.trustSel ? 0 : 1;
      else if (k.type === 'esc') { exit(1, 'other'); return; }
      else if (k.type === 'enter') {
        if (S.trustSel === 1) {
          const list = readJson(FILES.trusted, []);
          writeJson(FILES.trusted, [...(Array.isArray(list) ? list : []), cwd]);
          enterMain();
          return;
        }
        exit(1, 'other');
        return;
      }
      render();
      return;
    default:
      return onMainKey(k);
  }
}

function onMainKey(k) {
  if (S.usagePanel) { if (k.type === 'esc') { S.usagePanel = false; render(); } return; }
  if (S.permission) {
    const p = S.permission;
    const choose = (i) => { if (i === 1) S.mode = 'acceptEdits'; p.resolve(i === 2 ? 'deny' : 'allow'); };
    if (k.type === 'up') { p.sel = Math.max(0, p.sel - 1); render(); }
    else if (k.type === 'down') { p.sel = Math.min(2, p.sel + 1); render(); }
    else if (k.type === 'char' && /^[123]$/.test(k.ch)) choose(Number(k.ch) - 1);
    else if (k.type === 'enter') choose(p.sel);
    else if (k.type === 'esc') p.resolve('deny');
    return;
  }
  switch (k.type) {
    case 'char': case 'paste': S.input += k.ch; S.note = null; break;
    case 'backspace': S.input = S.input.slice(0, -1); break;
    case 'enter': submit(); return;
    case 'shift-tab': { const i = MODES.indexOf(S.mode); S.mode = MODES[(i + 1) % MODES.length] ?? 'default'; break; }
    case 'esc': if (S.busy && S.interrupt) S.interrupt(); else S.input = ''; break;
    default: return;
  }
  render();
}

// Escape-sequence parser over the utf8 input stream.
let buf = '';
let escTimer = null;
function feed(chunk) {
  buf += chunk;
  if (escTimer) { clearTimeout(escTimer); escTimer = null; }
  while (buf.length) {
    if (buf.startsWith('\x1b[200~')) {
      const end = buf.indexOf('\x1b[201~');
      if (end < 0) return; // wait for the rest of the paste
      onKey({ type: 'paste', ch: buf.slice(6, end).replace(/\r\n?/g, '\n') });
      buf = buf.slice(end + 6);
      continue;
    }
    const c = buf[0];
    if (c === '\x1b') {
      if (buf.length === 1) { escTimer = setTimeout(() => { escTimer = null; if (buf === '\x1b') { buf = ''; onKey({ type: 'esc' }); } }, 30); return; }
      const csi = /^\x1b\[[0-9;?]*[ -\/]*[@-~]/.exec(buf) || /^\x1bO[A-Z]/.exec(buf);
      if (csi) {
        const fin = csi[0][csi[0].length - 1];
        const map = { A: 'up', B: 'down', C: 'right', D: 'left', Z: 'shift-tab' };
        if (map[fin]) onKey({ type: map[fin] });
        buf = buf.slice(csi[0].length);
        continue;
      }
      if (buf[1] === '[' || buf[1] === 'O') { if (buf.length < 8) return; buf = buf.slice(2); continue; }
      onKey({ type: 'esc' });
      buf = buf.slice(1);
      continue;
    }
    buf = buf.slice(1);
    if (c === '\r' || c === '\n') onKey({ type: 'enter' });
    else if (c === '\x7f' || c === '\b') onKey({ type: 'backspace' });
    else if (c === '\x03') onKey({ type: 'ctrl-c' });
    else if (c === '\t') onKey({ type: 'tab' });
    else if (c >= ' ') onKey({ type: 'char', ch: c });
  }
}

// ------------------------------------------------------------------ start
process.stdout.on('error', () => {});
for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => { if (!STUCK) exit(0, 'other'); });
process.stdin.on('end', () => { if (!STUCK) exit(0, 'other'); });
process.stdin.on('error', () => { if (!STUCK) exit(0, 'other'); });
process.stdout.on('resize', () => render());
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdin.on('data', feed);
process.stdout.write('\x1b[?1049h\x1b[?2004h');
log('start', { argv, configDir, sessionId, cwd });

if (!fs.existsSync(FILES.onboarded)) { S.screen = 'onboarding'; render(); }
else if (!readJson(FILES.creds, null)) { S.screen = 'login-method'; render(); }
else nextAfterLogin();
