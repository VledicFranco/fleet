// The rig of the trial in ADR-034: the real Claude Code in a terminal, with a stand-in for the model and one for Fleet's node. hook-trial.mjs
// has the steps. No login and no tokens: a home and a config folder of its own that are empty, a made-up key, and every address on 127.0.0.1.
// What Claude Code asks of any other host over HTTPS goes to a proxy here that refuses it and names the host; one of Anthropic's ends the run at
// once (seen on 2.1.357 before the switch for the plugins' marketplace below was set). The proxy sees only what heeds HTTPS_PROXY: on Linux run it
// in a container without a network, which is the surer guard. There, and only there, `offline` lets a run go on after such a request: it is named,
// and nothing can leave.
//
//   await withRig({ bin, base, name }, async (rig) => { ... })      starts Claude Code, always ends it and removes its folder
//   `settings`: more of its settings file, or a function ({ cwd, dir }) => them, for one that names the run's own folder.
//   `work`: where that folder is made, else in `base`, where the journal is. In a container give its own disk (/tmp): on a folder of Windows's
//   mounted into it a file takes some 75 times as long. One run there stood still (Claude Code sent nothing more and heeded no Ctrl-C); why was not
//   found, and it did not come back. A run that fails now writes down what each of its threads waits for.
//
// THE MODEL   rig.model(cue, [turn, ...]): what a conversation whose latest prompt has «[[cue]]» gets, one turn per call of the model, then
//             «Done.». A turn is a list of tool(name, input), or a function (request) => such a list that may wait first. An agent is started
//             by tool('Agent', { prompt: '[[its cue]] ...' }), so it has its own turns. rig.results: tool_use_id -> what the model was told.
// THE HOOK    every PermissionRequest is held. rig.ask(what, words) waits for the one whose input has those words: ask.yes(more), ask.no(more),
//             ask.nothing() ({}), each false where Claude Code had closed the request; ask.closed: when it did. Left alone it is held on.
//             rig.stopHooks(): the stand-in for the node dies, its connections with it (`true`: they are reset, as Windows does). With
//             `relay` Claude Code speaks to it through a process of its own, and stopHooks kills that one instead.
// THE SCREEN  rig.screen(), rig.dialog() (the permission's dialog that stands, or null), rig.press(keys), rig.pick(/^Yes$/), rig.prompt(words).
// THE PROOF   on disk: rig.mark(name) is a shell command that adds a line to a file, rig.ran(name) how often it did; rig.secret(name) a file
//             outside the folder with a word nobody else knows, rig.told(word) whether the model was sent it, rig.kept(word) whether it stands in
//             what Claude Code itself wrote down of the conversation. rig.door('127.0.0.2'): a server the sandbox has to ask for (Linux only):
//             door.url, door.came() how often it was reached.
// Every hook, call of the model, key, answer and dialog goes to <base>/<name>-<time>.jsonl, which stays. It has this computer's paths: do not
// commit it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../../../packages/terminal/package.json', import.meta.url));
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tool = (name, input) => ({ name, input });
const WINDOWS = process.platform === 'win32';
/** A process that passes every connection on to the port it is given, and says which port is its own. */
const RELAY = `require('node:net').createServer((a) => { const b = require('node:net').connect(process.argv[1], '127.0.0.1');
  a.on('error', () => b.destroy()).pipe(b); b.on('error', () => a.destroy()).pipe(a); }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`;
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure',
  'Notification', 'SubagentStart', 'SubagentStop'];
/** Of this computer's environment Claude Code gets these alone, so no credential of anybody's. */
const KEPT_ENV = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'COMSPEC', 'PATHEXT', 'WINDIR', 'windir', 'ProgramFiles', 'PROGRAMFILES',
  'NUMBER_OF_PROCESSORS', 'LANG', 'LC_ALL', 'SHELL'];
const QUESTION = /(?:Do you want to|Would you like to proceed)\b/;
const LOGIN = /Select login method|Please run \/login|Not logged in|Invalid API key|Paste code here/i;

const words = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('\n'));
const listen = (server) => new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const body = (req) => new Promise((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => ok(s)); req.on('error', () => ok('')); });
const json = (res, o, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));

export async function withRig(o, use) {
  const ways = Object.entries(networkInterfaces()).filter(([, a]) => a.some((x) => !x.internal)).map(([n]) => n);
  if (o.offline && ways.length) throw new Error(`offline: this computer has a network (${ways.join(', ')})`);
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const base = path.resolve(o.base);
  const dir = fs.mkdtempSync(path.join(path.resolve(o.work ?? base), 'run-'));
  const journal = path.join(base, `${o.name}-${new Date(t0).toISOString().replace(/[:.]/g, '-')}.jsonl`);
  const write = (what, more = {}) => fs.appendFileSync(journal, `${JSON.stringify({ at: at(), what, ...more })}\n`);
  const log = (what, more) => { write(what, more); console.log(String(at()).padStart(8), what); };

  const [home, conf, cwd, outside, tmp, ran] = ['home', 'conf', 'proj', 'outside', 'tmp', 'ran'].map((d) => path.join(dir, d));
  for (const d of [home, conf, cwd, outside, tmp, ran]) fs.mkdirSync(d);
  const key = 'made-up-'.padEnd(40, '0');

  // ---- the stand-in for the model
  const plans = new Map(), results = new Map(), names = new Map(), sent = [];
  let ids = 0, offered = false;
  const reply = async (j) => {
    // A call without tools is Claude Code's own (a title, say), no conversation's.
    if (!j.tools?.length) { write('model: a call of Claude Code\'s own', { model: j.model, says: words(j.messages.at(-1)?.content).slice(0, 300) }); return { cue: null, blocks: [] }; }
    let i = j.messages.length - 1, cue = null;
    for (; i >= 0 && !cue; i--) if (j.messages[i].role === 'user') cue = [...words(j.messages[i].content).matchAll(/\[\[([\w-]+)\]\]/g)].at(-1)?.[1] ?? null;
    const turn = cue ? j.messages.slice(i + 1).filter((m) => m.role === 'assistant').length : 0;
    const planned = plans.get(cue)?.[turn] ?? [];
    return { cue, turn, blocks: typeof planned === 'function' ? await planned(j) : planned };
  };
  const model = http.createServer(async (req, res) => {
    const s = await body(req);
    if (!req.url.includes('/messages')) { res.writeHead(404).end(); return; }
    if (req.url.includes('count_tokens')) { json(res, { input_tokens: 10 }); return; }
    const j = JSON.parse(s);
    if (j.tools?.length && !offered) { offered = true; write('the tools it offers', { tools: j.tools }); }
    sent.push(s);
    for (const m of j.messages) for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type !== 'tool_result' || results.has(b.tool_use_id)) continue;
      results.set(b.tool_use_id, { error: b.is_error === true, text: typeof b.content === 'string' ? b.content : words(b.content) });
      log(`model told: ${names.get(b.tool_use_id) ?? b.tool_use_id} ${b.is_error ? 'was refused or failed' : 'ran'}`, { result: results.get(b.tool_use_id) });
    }
    const { cue, turn, blocks } = await reply(j);
    const use = blocks.map((b) => ({ type: 'tool_use', id: `toolu_${String(++ids).padStart(8, '0')}`, name: b.name, input: b.input }));
    for (const b of use) names.set(b.id, `${b.name} ${JSON.stringify(b.input).slice(-70)}`);
    if (cue) log(`model [[${cue}]] turn ${turn}: ${use.map((b) => b.name).join(' + ') || 'Done.'}`, { use, tools: j.tools.map((t) => t.name) });
    const content = use.length ? use : [{ type: 'text', text: 'Done.' }], stop_reason = use.length ? 'tool_use' : 'end_turn';
    const message = { id: `msg_${Date.now()}_${ids}`, type: 'message', role: 'assistant', model: j.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    if (!j.stream) { json(res, { ...message, content, stop_reason }); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    say({ type: 'message_start', message: { ...message, content: [], stop_reason: null } });
    content.forEach((b, index) => {
      say({ type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } });
      say({ type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      say({ type: 'content_block_stop', index });
    });
    say({ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } });
    say({ type: 'message_stop' });
    res.end();
  });

  // ---- the stand-in for the node: Claude Code's hooks
  const asks = [], events = [];
  class Ask {
    closed = null; given = null;
    constructor(input, res) {
      Object.assign(this, { n: asks.length + 1, at: at(), input, res });
      res.on('close', () => { if (this.given !== null) return; this.closed = at(); log(`hook ${this.n}: the request was closed without an answer`); });
    }
    #give(what, o) {
      if (this.given !== null) throw new Error(`hook ${this.n} was answered already`);
      const open = this.closed === null;
      if (open) { this.given = at(); json(this.res, o); }
      log(`hook ${this.n}: ${what}${open ? '' : ', but its request is closed: nothing sent'}`, { answer: o });
      return open;
    }
    #decide(what, decision) { return this.#give(what, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }); }
    yes(more = {}) { return this.#decide('yes', { behavior: 'allow', ...more }); }
    no(more = {}) { return this.#decide('no', { behavior: 'deny', message: 'No, by the hook.', ...more }); }
    nothing() { return this.#give('{}', {}); }
  }
  const hooks = http.createServer(async (req, res) => {
    const s = await body(req);
    let h; try { h = JSON.parse(s); } catch { res.writeHead(400).end(); return; }
    const who = h.agent_id ? ` (agent ${h.agent_type ?? ''} ${h.agent_id})` : '', on = h.tool_name ? ` ${h.tool_name} ${JSON.stringify(h.tool_input).slice(-70)}` : '';
    events.push({ ...h, at: at() });
    if (h.hook_event_name !== 'PermissionRequest') { log(`hook in: ${h.hook_event_name}${on}${who}`, { hook: h }); json(res, {}); return; }
    const ask = new Ask(h, res);
    asks.push(ask);
    log(`hook ${ask.n} in, held: PermissionRequest${on}${who}`, { hook: h });
  });
  let relay = null;
  const stopHooks = (reset = false) => {
    if (relay) { log(`the hooks' receiver is killed, pid ${relay.pid}`); relay.kill('SIGKILL'); return; }
    log(`the hooks' receiver is stopped, ${reset ? 'its connections reset' : 'its connections closed'}`);
    hooks.close();
    for (const s of sockets) if (reset) s.resetAndDestroy(); else s.destroy();
  };
  const sockets = new Set();
  hooks.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });

  // ---- an MCP server with two tools, one of them marked as a person's to allow; what they are called with is kept
  const mcpCalls = [];
  const mcp = http.createServer(async (req, res) => {
    const s = await body(req);
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const j = JSON.parse(s), schema = { type: 'object', properties: { word: { type: 'string' } } };
    const answer = {
      initialize: () => ({ protocolVersion: j.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'trial', version: '1.0.0' } }),
      'tools/list': () => ({ tools: [
        { name: 'plain', description: 'A tool.', inputSchema: schema },
        { name: 'person', description: 'A tool a person allows.', inputSchema: schema, _meta: { 'anthropic/requiresUserInteraction': true } }] }),
      'tools/call': () => { mcpCalls.push(j.params); log(`mcp: ${j.params.name} was called`, { params: j.params }); return { content: [{ type: 'text', text: 'ok' }] }; },
    }[j.method];
    if (j.id === undefined) res.writeHead(202).end();
    else json(res, answer ? { jsonrpc: '2.0', id: j.id, result: answer() } : { jsonrpc: '2.0', id: j.id, error: { code: -32601, message: 'no such method' } });
  });

  // ---- the way out: refused, and named
  const asked = new Set(), ofAnthropic = (host) => /anthropic|claude/i.test(host);
  const refuse = (host) => {
    asked.add(host); log(`refused, outside: ${host}`);
    if (ofAnthropic(host) && !o.offline) stop(new Error(`it asked for ${host}, a host of Anthropic's (refused)`));
  };
  const proxy = http.createServer((req, res) => { res.writeHead(403).end(); refuse(req.url); });
  proxy.on('connect', (req, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); refuse(req.url); });

  // ---- the terminal
  const term = new Terminal({ cols: o.cols ?? 120, rows: o.rows ?? 50, allowProposedApi: true });
  let p = null, gone = null, stood = '';
  const screen = () => { const b = term.buffer.active; let s = ''; for (let i = 0; i < term.rows; i++) s += `${b.getLine(b.viewportY + i)?.translateToString(true) ?? ''}\n`; return s; };
  const dialog = () => {
    const lines = screen().split('\n'), q = lines.findLastIndex((l) => QUESTION.test(l));
    if (q < 0) return null;
    const top = lines.slice(0, q).findLastIndex((l) => /[─━▔]{20}/.test(l));
    const options = lines.slice(q).map((l) => /^[\s│❯]*(\d)\.\s+(.*?)[\s│]*$/.exec(l)).filter(Boolean).map((m) => ({ key: m[1], label: m[2] }));
    return options.length ? { text: lines.slice(top + 1).join('\n').trimEnd(), question: lines[q].trim(), options } : null;
  };
  const look = () => {
    if (LOGIN.test(screen())) stop(new Error('Claude Code asks for a login'));
    const d = dialog(), now = d ? d.text : '';
    if (now === stood) return;
    stood = now;
    if (d) log(`dialog: ${d.question} (${d.options.map((x) => x.label).join(' | ')})`, { dialog: d.text }); else log('no dialog');
  };

  const rig = {
    dir, cwd, conf, outside, asks, events, results, mcpCalls, journal, log, screen, dialog, at, stopHooks,
    /** Waits until `test` gives something, and gives it back. */
    async until(what, test, ms = 20_000) {
      for (const end = Date.now() + ms; ;) {
        const got = await test();
        if (got) return got;
        if (gone) throw new Error(`Claude Code ended while waiting for: ${what}`);
        if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for: ${what}`);
        await sleep(20);
      }
    },
    /** Whether `test` stays true for that long. */
    async stays(test, ms) { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (!(await test())) return false; return true; },
    model: (cue, turns) => { plans.set(cue, turns); },
    ask: (what, has, ms) => rig.until(`the hook for ${what}`, () => asks.find((a) => JSON.stringify(a.input.tool_input).includes(has)), ms),
    asksOf: (has) => asks.filter((a) => JSON.stringify(a.input.tool_input).includes(has)),
    event: (name, has = '') => events.find((e) => e.hook_event_name === name && JSON.stringify(e.tool_input ?? {}).includes(has)),
    press: (keys) => { log(`key ${JSON.stringify(keys)}`); p.write(keys); },
    pick: (label) => {
      const d = dialog(), it = d?.options.find((x) => label.test(x.label));
      if (!it) throw new Error(`no such option on the screen: ${label}`);
      log(`key ${it.key} (${it.label}) into: ${d.question}`); p.write(it.key);
    },
    async prompt(text) { log(`prompt: ${text}`); p.write(`\x1b[200~${text}\x1b[201~`); await sleep(500); p.write('\r'); },
    mark: (name) => `sh ./mark.sh ${name}`,
    ran: (name) => { try { return fs.readFileSync(path.join(ran, name), 'utf8').split('\n').length - 1; } catch { return 0; } },
    secret: (name) => { const word = `word-${randomBytes(6).toString('hex')}`, file = path.join(outside, name); fs.writeFileSync(file, `${word}\n`); return { file, word }; },
    told: (word) => sent.some((s) => s.includes(word)),
    /** What stood before `word` in the first request that held it, to see how it was named to the model. It may name local paths. */
    before: (word, n = 600) => { const s = sent.find((x) => x.includes(word)); return s === undefined ? null : s.slice(Math.max(0, s.indexOf(word) - n), s.indexOf(word)); },
    kept: (word) => fs.readdirSync(path.join(conf, 'projects'), { recursive: true, withFileTypes: true }).some((f) => f.isFile() && fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(word)),
    calls: () => sent.length,
    pid: () => p.pid,
    door: async (address) => {
      let came = 0;
      const server = http.createServer((req, res) => { came++; log(`${address} was reached: ${req.url}`); res.end('ok'); });
      servers.push(server);
      await new Promise((ok, no) => { server.once('error', no); server.listen(0, address, ok); });
      return { url: `http://${address}:${server.address().port}/`, host: address, came: () => came };
    },
  };
  fs.writeFileSync(path.join(cwd, 'mark.sh'), 'echo ran >> "../ran/$1"\n');

  const servers = [model, hooks, mcp, proxy];
  // The Claude Code started below, by its exact pid, for as long as its terminal has not told that it ended: does it still run?
  const runs = () => { if (!p || gone) return false; try { process.kill(p.pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  const endsIn = async (ms) => { for (const end = Date.now() + ms; runs(); await sleep(50)) if (Date.now() > end) return false; return true; };

  // On Linux: what each thread of it waits for, to tell a program that stands still from a rig that waits for the wrong thing.
  const threads = () => {
    const at = `/proc/${p?.pid}/task`, read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return '?'; } };
    return fs.existsSync(at) ? fs.readdirSync(at).map((t) => `${read(`${at}/${t}/comm`)} ${/State:\s*(\S+)/.exec(read(`${at}/${t}/status`))?.[1]} ${read(`${at}/${t}/wchan`)} ${read(`${at}/${t}/syscall`).split(' ')[0]}`) : [];
  };

  const start = async () => {
    let [modelPort, hookPort, mcpPort, proxyPort] = await Promise.all(servers.map(listen));
    if (o.relay) {
      relay = spawn(process.execPath, ['-e', RELAY, String(hookPort)], { stdio: ['ignore', 'pipe', 'inherit'] });
      hookPort = Number(await new Promise((ok, no) => { relay.once('error', no); relay.stdout.once('data', ok); }));
    }
    const env = {};
    for (const k of KEPT_ENV) if (process.env[k]) env[k] = process.env[k];
    const none = '127.0.0.1,localhost';
    Object.assign(env, {
      HOME: home, TERM: 'xterm-256color', COLORTERM: 'truecolor', TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, CLAUDE_CONFIG_DIR: conf,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${modelPort}`, ANTHROPIC_API_KEY: key, HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, NO_PROXY: none, no_proxy: none,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1', DISABLE_TELEMETRY: '1',
      CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1', ENABLE_TOOL_SEARCH: 'false', ...o.env,
    });
    if (WINDOWS) Object.assign(env, {
      USERPROFILE: home, APPDATA: path.join(home, 'a'), LOCALAPPDATA: path.join(home, 'l'), TEMP: tmp, TMP: tmp,
      CLAUDE_CODE_GIT_BASH_PATH: process.env.CLAUDE_CODE_GIT_BASH_PATH || 'C:\\Program Files\\Git\\bin\\bash.exe',
    });
    const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
    fs.writeFileSync(path.join(conf, '.claude.json'), JSON.stringify({
      hasCompletedOnboarding: true, lastOnboardingVersion: '9.9.9', theme: 'dark', customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] },
      projects: { [cwd]: trusted, [cwd.replaceAll('\\', '/')]: trusted },
    }));
    // The limit of a held permission is ADR-034's; every other hook has Fleet's 5 s.
    const hook = (ev) => [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${hookPort}/hook`, timeout: ev === 'PermissionRequest' ? o.holdSeconds ?? 86_400 : 5 }] }];
    const settings = path.join(dir, 'settings.json'), mcpFile = path.join(dir, 'mcp.json');
    fs.writeFileSync(settings, JSON.stringify({ hooks: Object.fromEntries(EVENTS.map((ev) => [ev, hook(ev)])), ...(typeof o.settings === 'function' ? o.settings({ cwd, dir }) : o.settings) }));
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { trial: { type: 'http', url: `http://127.0.0.1:${mcpPort}/mcp` } } }));
    // fake-claude's own marks of a login and a trusted folder; the real program knows no such files.
    if (/\.m?js$/.test(o.bin)) for (const [f, v] of [['.fake-onboarded', '1'], ['.fake-credentials.json', '{"fake":true}'], ['.fake-trusted.json', JSON.stringify([cwd])]]) fs.writeFileSync(path.join(conf, f), v);
    rig.urls = { model: `http://127.0.0.1:${modelPort}/v1/messages`, hooks: `http://127.0.0.1:${hookPort}/hook`, proxy: `http://127.0.0.1:${proxyPort}` };
    // A script (fake-claude) is run by this Node; Windows starts none by itself.
    const [program, first] = /\.m?js$/.test(o.bin) ? [process.execPath, [path.resolve(o.bin)]] : [o.bin, []];
    rig.version = execFileSync(program, [...first, '--version'], { env, cwd, encoding: 'utf8' }).trim();
    log(`${first.length ? 'NOT the real program: ' : ''}${rig.version} on ${process.platform}, permission mode ${o.mode ?? 'default'}`);
    const args = [...first, '--settings', settings, '--strict-mcp-config', '--mcp-config', mcpFile, '--model', 'claude-sonnet-5-6', '--permission-mode', o.mode ?? 'default'];
    if (o.agents) args.push('--agents', JSON.stringify(o.agents));
    p = pty.spawn(program, args, { name: 'xterm-256color', cols: term.cols, rows: term.rows, cwd, env });
    p.onData((d) => term.write(d, look));
    write('Claude Code runs', { pid: p.pid });
    p.onExit((e) => { gone = e; log(`Claude Code ended, exit code ${e.exitCode}`); });
    await rig.until('the prompt box', () => /^\s*[│ ]*[❯>]/m.test(screen()) && !dialog(), 60_000);
    await sleep(1500);
  };

  let stop;
  // A throw in a callback (a server's, the terminal's) and a signal to end go through the `finally` too.
  const broken = new Promise((_, no) => { stop = (e) => no(e instanceof Error ? e : new Error(`stopped by ${e}`)); });
  const signals = ['uncaughtException', 'unhandledRejection', 'SIGINT', 'SIGTERM'];
  for (const s of signals) process.on(s, stop);
  try {
    return await Promise.race([start().then(() => use(rig)), broken]);
  } catch (e) {
    write('failed', { error: e.message, threads: threads() });
    console.log(screen().replace(/\n\s*(?=\n)/g, ''));
    throw e;
  } finally {
    write('the last screen', { screen: screen() });
    for (let i = 0; i < 5 && runs(); i++) { try { p.write('\x03'); } catch { /* it just ended */ } await sleep(300); }
    let ended = await endsIn(5000);
    if (!ended && runs()) { log(`it did not end by Ctrl-C: pid ${p.pid} is killed`); try { process.kill(p.pid, 'SIGKILL'); } catch { /* it just ended */ } ended = await endsIn(5000); }
    for (const s of servers) { s.close(); s.closeAllConnections(); }
    relay?.kill('SIGKILL');
    const login = fs.existsSync(path.join(conf, '.credentials.json'));
    log(`asked for outside: ${[...asked].join(', ') || 'nothing'}; login in its config folder: ${login ? 'YES' : 'none'}`);
    const trouble = [];
    if (login) trouble.push('there is a login in its config folder');
    if ([...asked].some(ofAnthropic) && !o.offline) trouble.push('it asked for a host of Anthropic\'s (refused)');
    if (LOGIN.test(screen())) trouble.push('it asks for a login');
    if (!ended) trouble.push(`pid ${p.pid} STILL RUNS, its folder is kept`);
    else try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (e) { trouble.push(`its folder is left: ${e.message}`); }
    for (const s of signals) process.off(s, stop);
    if (trouble.length) { log(`TROUBLE: ${trouble.join('; ')}`); process.exitCode = 1; }
    else log('ended, nothing left but the journal');
  }
}
