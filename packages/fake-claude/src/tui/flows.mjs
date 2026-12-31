// What happens between screens: onboarding, login and trust lead to the main screen; a prompt runs a turn (echo,
// a file write behind a permission dialog, a plan behind its own, a website behind the sandbox's, a page in its browser, a limit notice when usage is spent), and exit fires SessionEnd.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ANSWERS, FILES, LIMIT_MSG, REFUSED_MSG, DELAY, PCT_PER_PROMPT, COLOR, cwd, email, sessionId, transcriptPath, opts, log, sleep, readJson, writeJson } from './config.mjs';
import { S, isTrusted, readUsage } from './state.mjs';
import { fireHook, runStatusline } from './hooks.mjs';
import { L, render } from './render.mjs';
import { clearConversation, compactConversation, copyConversation, startConversation } from './context.mjs';
import { COPY, EXIT, LOGIN, goOn, isAnothers } from './account.mjs';
import { callTool, stopServers } from './mcp.mjs';
import { tell, work } from './words.mjs';
import { shown } from './pictures.mjs';
import { openUsage } from './usage.mjs';

function nextAfterLogin() {
  if (!isTrusted()) { S.screen = 'trust'; S.trustSel = 0; render(); return; }
  enterMain();
}
function afterOnboarding() {
  if (!readJson(FILES.creds, null)) { S.screen = 'login-method'; S.loginSel = 0; render(); return; }
  nextAfterLogin();
}
/** The conversation, or first whose it is: its SessionStart hooks run while that question stands (a node was seen to call such a session idle, and then at a question). */
async function enterMain() {
  S.screen = isAnothers() ? 'another-account' : 'main';
  render();
  if (!S.started) {
    S.started = true;
    await startConversation(opts.resume ? 'resume' : 'startup');
    runStatusline();
    processQueue();
  }
}

/** An answer to «This session belongs to another account» (account.mjs). */
async function answerAccount(i) {
  if (i === EXIT) { exit(0, 'other'); return; }
  if (i === LOGIN) { S.screen = 'login-method'; S.loginSel = 0; render(); return; }
  S.screen = 'main';
  render();
  if (i === COPY) await copyConversation(); else goOn();
  processQueue();
}

function appendTranscript(type, content) {
  try {
    fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
    fs.appendFileSync(transcriptPath, JSON.stringify({ type, sessionId, timestamp: new Date().toISOString(), cwd, account: email() ?? undefined, message: { role: type, content } }) + '\n');
  } catch (e) { log('transcript error', String(e)); }
}

function busyWait(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { S.interrupt = null; resolve('done'); }, ms);
    S.interrupt = () => { clearTimeout(t); S.interrupt = null; resolve('interrupted'); };
  });
}

/** Opens a question in the place of the prompt box; resolves with 'allow', 'always' (any yes after the first) or 'deny'. `modes`: what each yes switches to; the no comes after them. No call: no hook tells of it. */
async function ask(question, tool_name, tool_input) {
  S.busy = false;
  const pending = new Promise((resolve) => { S.permission = { ...question, sel: 0, resolve }; });
  render();
  if (tool_name) await fireHook('PermissionRequest', { tool_name, tool_input });
  const decision = await pending;
  S.permission = null;
  S.busy = true;
  render();
  return decision;
}

/** How plan mode ends: the plan, and whether to go on. Null where the owner said no, which ends the turn with no hook at all. */
async function doPlan(plan) {
  const call = { tool_name: 'ExitPlanMode', tool_input: { plan } };
  await fireHook('PreToolUse', call);
  if (await ask({ plan, modes: ['auto', 'default'] }, call.tool_name, call.tool_input) === 'deny') return null;
  await fireHook('PostToolUse', call);
  return 'Plan approved';
}

/** A shell command behind its dialog. It is never run: that it was allowed is all a test needs. */
async function doBash(command) {
  const call = { tool_name: 'Bash', tool_input: { command, description: 'Run it' }, tool_use_id: `toolu_${crypto.randomBytes(6).toString('hex')}` };
  await fireHook('PreToolUse', call);
  if (await ask({ command, description: 'Run it', modes: [null, null, 'auto'] }, call.tool_name, call.tool_input) === 'deny') return `Permission denied for ${command}`;
  await fireHook('PostToolUse', call);
  return `Ran ${command}`;
}

/** A command in the sandbox that wants to reach websites: each is asked about by the sandbox itself, the ones allowed for good no more. A no fails that one, and the turn goes on. */
async function doReach(hosts) {
  const call = { tool_name: 'Bash', tool_input: { command: `curl -s ${hosts.map((h) => `https://${h}`).join(' ')}` } };
  await fireHook('PreToolUse', call);
  const asked = hosts.filter((h) => !S.hosts.has(h)), refused = new Set();
  for (const [i, host] of asked.entries()) {
    const said = await ask({ host, count: asked.length > 1 ? `${i + 1} of ${asked.length}` : '', modes: [null, null] });
    if (said === 'always') S.hosts.add(host);
    if (said === 'deny') refused.add(host);
  }
  await fireHook('PostToolUse', call);
  return `Reached ${hosts.map((h) => (refused.has(h) ? `not ${h}` : h)).join(', ')}`;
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
  else decision = await ask({ file, modes: [null, 'acceptEdits'] }, 'Write', toolInput);
  if (decision === 'deny') return `Permission denied for ${file}`;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'ok\n');
  await fireHook('PostToolUse', { tool_name: 'Write', tool_input: toolInput, tool_response: { filePath: abs, success: true } });
  return `Created ${file}`;
}

/**
 * Without tools it can only answer, as a model told to answer in a shape would: one item for each numbered note of the
 * prompt, with the note's own last words, or the prompt's first JSON example when it has no notes. Null: no shape asked.
 */
function inShape(text) {
  const example = /```json\n([\s\S]*?)\n```/.exec(text)?.[1] ?? null;
  const notes = [...text.matchAll(/^(\d+): (".*")$/gm)];
  if (example === null || !notes.length) return example;
  return JSON.stringify({ items: notes.map(([, n, s]) => ({ notes: [Number(n)], gist: `In short: ${JSON.parse(s).split(': ').at(-1).split(' ').slice(0, 10).join(' ')}` })) });
}

/** A call waits for its PreToolUse hooks, and one that answers `deny` stops it: the tool does not run (no PostToolUse) and the model is given the reason, which this gives. Null: it may run. */
async function refused(call) {
  const answers = [];
  await fireHook('PreToolUse', call, answers);
  const no = answers.map((a) => a.hookSpecificOutput).find((o) => o?.permissionDecision === 'deny');
  return no ? `Denied ${call.tool_name}: ${no.permissionDecisionReason ?? ''}` : null;
}

/** A tool called by name, for what its hooks tell: Claude Code runs them for its own tools too (ToolSearch, for one). */
async function doUse(tool) {
  const call = { tool_name: tool, tool_input: {} };
  const no = await refused(call);
  if (no) return no;
  await fireHook('PostToolUse', call);
  return `Used ${tool}`;
}

/**
 * A page opened in its browser, as Claude Code calls a tool of an MCP server: the `playwright` server of its --mcp-config is asked
 * to go there (mcp.mjs: started at the first call), after the call's PreToolUse hooks and unless one refused it. A call that fails
 * tells PostToolUseFailure in the place of PostToolUse.
 */
async function doBrowse(url) {
  const call = { tool_name: 'mcp__playwright__browser_navigate', tool_input: { url }, tool_use_id: `toolu_${crypto.randomBytes(6).toString('hex')}` };
  S.conv.push(L(`⏺ playwright - browser_navigate (MCP)(url: "${url}")`, COLOR.bold));
  render();
  const no = await refused(call);
  if (no) return no;
  const r = await callTool('playwright', 'browser_navigate', { url });
  if (r.error) {
    await fireHook('PostToolUseFailure', { ...call, error: r.text });
    // The reason itself, not the heading over it («### Error»): whoever reads a red run needs it.
    return `Could not open ${url}: ${r.text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 3).join(' ').slice(0, 400)}`;
  }
  await fireHook('PostToolUse', { ...call, tool_response: [{ type: 'text', text: r.text }] });
  return `Opened ${url}`;
}

async function runTurn(text) {
  const u = readUsage();
  if (u.refused) {
    S.conv.push(L(`❯ ${text}`, COLOR.gray), { ...L(`  ⎿ \u00a0${REFUSED_MSG}`, COLOR.red), edge: 5 });
    render();
    await fireHook('UserPromptSubmit', { prompt: text });
    await fireHook('StopFailure', { error: 'unknown', last_assistant_message: REFUSED_MSG });
    processQueue();
    return;
  }
  if (u.weekPct >= 100 || u.sessionPct >= 100) {
    S.conv.push(L(`❯ ${text}`, COLOR.gray), { ...L(`  ⎿ \u00a0${LIMIT_MSG}`, COLOR.red), edge: 5 });
    render();
    await fireHook('StopFailure', { error: 'rate_limit', last_assistant_message: LIMIT_MSG });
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
  const example = opts.sealed ? inShape(text) : null;
  const create = opts.sealed ? null : /create (?:a )?file (?:named )?([\w.\-\/]+)/i.exec(text);
  const plan = opts.sealed ? null : /^plan (.+)/i.exec(text);
  const reach = opts.sealed ? null : /^reach ([\w.:[\]-]+(?: [\w.:[\]-]+)*)$/.exec(text);
  const bash = opts.sealed ? null : /^bash (.+)/.exec(text);
  const slp = /^sleep (\d+)/i.exec(text);
  const tool = opts.sealed ? null : /^use (\w+)$/.exec(text);
  const browse = opts.sealed ? null : /^browse (\S+)$/.exec(text);
  const envName = /^env ([A-Z_][A-Z0-9_]*)$/.exec(text);
  S.interrupt = null;
  const r = early ? 'interrupted' : await busyWait(slp ? Number(slp[1]) : DELAY);
  const turn = crypto.randomUUID(), given = ANSWERS.find(([part]) => text.includes(part))?.[1], script = Array.isArray(given) ? given : null;
  let answer, late = null;
  if (r === 'interrupted') answer = '[interrupted]';
  else if (example !== null) answer = example;
  else if (plan) answer = await doPlan(plan[1]);
  else if (reach) answer = await doReach(reach[1].split(' '));
  else if (bash) answer = await doBash(bash[1]);
  else if (create) answer = await doCreate(create[1]);
  else if (tool) answer = await doUse(tool[1]);
  else if (browse) answer = await doBrowse(browse[1]);
  else if (envName) answer = `env ${envName[1]}=${process.env[envName[1]] ?? '(unset)'}`;
  else if (text === 'context') answer = S.context.join('\n') || '(no context)';
  else if (script) ({ answer, late } = await work(script, turn));
  else if (given === undefined && shown(text)) { const { seen, words } = shown(text); answer = `Saw ${seen}.${words ? ` Echo: ${words}` : ''}`; }
  else answer = given ?? `Echo: ${text}`;
  S.busy = false;
  if (!opts.sealed && /\bthen offer$/.test(text)) S.offer = { sel: 0 };
  if (answer === null) { if (plan) S.conv.push(L("  ⎿ \u00a0User rejected Claude's plan", COLOR.red)); render(); processQueue(); return; }
  if (!script) await tell(answer, turn);
  S.conv.push(...(script ? [] : [L(`⏺ ${answer}`)]), L('✻ Baked for 1s', COLOR.dim));
  appendTranscript('assistant', answer);
  S.lastReplyAt = Date.now();
  const nu = readUsage();
  nu.weekPct = Math.min(100, nu.weekPct + PCT_PER_PROMPT);
  nu.sessionPct = Math.min(100, nu.sessionPct + PCT_PER_PROMPT);
  writeJson(FILES.usage, nu);
  S.turns++;
  render();
  await fireHook('Stop', { last_assistant_message: answer, stop_hook_active: false });
  await late?.();
  await runStatusline();
  processQueue();
}

function processQueue() {
  if (S.busy || S.permission || S.moveTo || S.offer || S.starting || S.screen !== 'main' || !S.started) return;
  const next = S.queue.shift();
  if (next != null) runTurn(next);
}

function submit() {
  const text = S.input.trim();
  S.input = '';
  if (!text) { render(); return; }
  if (text.startsWith('/')) {
    const cmd = text.split(/\s+/)[0];
    if (cmd === '/usage') { openUsage(render); return; }
    if (cmd === '/exit') { exit(0, 'prompt_input_exit'); return; }
    if (cmd === '/cd' && text.length > 4 && !S.busy) { S.moveTo = { folder: text.slice(4).trim(), sel: 0 }; render(); return; }
    const anew = { '/clear': clearConversation, '/compact': compactConversation }[cmd];
    if (anew && !S.busy && !S.permission) { void anew().then(processQueue); return; }
    S.conv.push(L(`❯ ${text}`, COLOR.gray), L(`  ⎿ \u00a0Unknown command: ${cmd}`, COLOR.gray));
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
  await stopServers();
  try { process.stdout.write('\x1b[?2004l\x1b[?1049l'); } catch {}
  log('exit', code, reason);
  process.exit(code);
}

export { nextAfterLogin, afterOnboarding, enterMain, answerAccount, processQueue, submit, exit };
