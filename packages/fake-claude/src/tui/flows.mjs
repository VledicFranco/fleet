// What happens between screens: onboarding, login and trust lead to the main screen; a prompt runs a turn (echo,
// a file write behind a permission dialog, a limit notice when usage is spent), and exit fires SessionEnd.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FILES, LIMIT_MSG, DELAY, PCT_PER_PROMPT, COLOR, cwd, sessionId, transcriptPath, opts, log, sleep, readJson, writeJson } from './config.mjs';
import { S, isTrusted, readUsage } from './state.mjs';
import { fireHook, runStatusline } from './hooks.mjs';
import { L, render } from './render.mjs';
import { clearConversation, compactConversation, startConversation } from './context.mjs';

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
    await startConversation(opts.resume ? 'resume' : 'startup');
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

/** A tool called by name, for what its hooks tell: Claude Code runs them for its own tools too, ToolSearch before any MCP tool. */
async function doUse(tool) {
  for (const hook of ['PreToolUse', 'PostToolUse']) await fireHook(hook, { tool_name: tool, tool_input: {} });
  return `Used ${tool}`;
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
  // The screen says «esc to interrupt» from here on, so an Esc counts from here on, the hook's wait included.
  let early = false;
  S.interrupt = () => { early = true; };
  render();
  await fireHook('UserPromptSubmit', { prompt: text });
  if (S.compacted) { S.compacted = false; appendTranscript('compacted', ''); }
  for (const t of S.unsaved.splice(0)) appendTranscript('context', t); // nothing is written before the first prompt
  appendTranscript('user', text);
  const create = /create (?:a )?file (?:named )?([\w.\-\/]+)/i.exec(text);
  const slp = /^sleep (\d+)/i.exec(text);
  const tool = /^use (\w+)$/.exec(text);
  const envName = /^env ([A-Z_][A-Z0-9_]*)$/.exec(text);
  S.interrupt = null;
  const r = early ? 'interrupted' : await busyWait(slp ? Number(slp[1]) : DELAY);
  let answer;
  if (r === 'interrupted') answer = '[interrupted]';
  else if (create) answer = await doCreate(create[1]);
  else if (tool) answer = await doUse(tool[1]);
  else if (envName) answer = `env ${envName[1]}=${process.env[envName[1]] ?? '(unset)'}`;
  else if (text === 'context') answer = S.context.join('\n') || '(no context)';
  else answer = `Echo: ${text}`;
  S.busy = false;
  S.conv.push(L(`⏺ ${answer}`), L('✻ Baked for 1s', COLOR.dim));
  appendTranscript('assistant', answer);
  S.lastReplyAt = Date.now();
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
  if (S.busy || S.permission || S.starting || S.screen !== 'main' || !S.started) return;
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
    const anew = { '/clear': clearConversation, '/compact': compactConversation }[cmd];
    if (anew && !S.busy && !S.permission) { void anew().then(processQueue); return; }
    S.conv.push(L(`❯ ${text}`, COLOR.gray), L(`  ⎿ Unknown command: ${cmd}`, COLOR.gray));
    render();
    return;
  }
  if (S.busy || S.permission || S.starting) { S.queue.push(text); render(); return; }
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

export { nextAfterLogin, afterOnboarding, enterMain, submit, exit };
