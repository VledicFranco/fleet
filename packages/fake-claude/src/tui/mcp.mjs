// The MCP servers of its --mcp-config, as far as a turn calls one (flows.mjs, `browse <url>`): a stdio server is started
// at its first call as Claude Code starts one (its command and arguments, its `env` over fake-claude's own, in the
// working directory), spoken to in MCP's JSON-RPC (a message a line: initialize, notifications/initialized, tools/call),
// kept for the calls that follow, and ended with fake-claude: its input closes, which is how a server learns that its
// client left, and one that stays after that is ended through its own handle.
import { spawn } from 'node:child_process';
import { cwd, log, mcpServers } from './config.mjs';

/** How long a server may take over one answer: it only ends a hang (a browser's first start takes seconds). */
const ANSWER_MS = 120_000;
/** How long a server has to leave by itself once its input closed. */
const LEAVE_MS = 3000;

/** name -> the running server: its process, and `ready`, which gives what asks it once it has said hello. */
const running = new Map();

function start(name) {
  const entry = mcpServers[name];
  if (!entry || typeof entry.command !== 'string') throw new Error(`no MCP server named ${name} in --mcp-config`);
  const child = spawn(entry.command, entry.args ?? [], { cwd, env: { ...process.env, ...(entry.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const waits = new Map();
  let buf = '', id = 0, said = '', ended = null;
  const end = (why) => { ended ??= why; for (const w of [...waits.values()]) w(null); };
  child.stderr.on('data', (d) => { said = (said + String(d)).slice(-600); });
  child.stdout.on('data', (d) => {
    buf += String(d);
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      let m = null;
      try { m = JSON.parse(line); } catch { continue; } // a line that is no message
      if (m && typeof m.id === 'number' && ('result' in m || 'error' in m)) waits.get(m.id)?.(m);
    }
  });
  child.stdin.on('error', () => {});
  child.on('error', (e) => end(String(e)));
  child.on('exit', (code, signal) => end(`the server ended (${signal ?? code})${said ? `: ${said.trim()}` : ''}`));
  const ask = (method, params) => new Promise((done, fail) => {
    if (ended) { fail(new Error(ended)); return; }
    const n = ++id;
    const t = setTimeout(() => { waits.delete(n); fail(new Error(`no answer to ${method} in ${ANSWER_MS / 1000} s`)); }, ANSWER_MS);
    waits.set(n, (m) => { clearTimeout(t); waits.delete(n); if (m) done(m); else fail(new Error(ended ?? 'the server ended')); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });
  const ready = ask('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.999' } })
    .then(() => { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`); return ask; });
  ready.catch(() => {}); // told to whoever calls
  log('mcp start', name, child.pid);
  return { child, ready, gone: () => ended !== null };
}

/** Calls one tool of the server `name`. `error`: the tool said it failed, or the server did not answer; `text`: what it said. */
export async function callTool(name, tool, args) {
  try {
    if (!running.has(name)) running.set(name, start(name));
    const ask = await running.get(name).ready;
    const m = await ask('tools/call', { name: tool, arguments: args });
    const text = (m.result?.content ?? []).map((c) => c?.text ?? '').join('\n');
    return m.error !== undefined ? { error: true, text: String(m.error?.message ?? JSON.stringify(m.error)) } : { error: m.result?.isError === true, text };
  } catch (e) {
    log('mcp error', name, String(e));
    return { error: true, text: e instanceof Error ? e.message : String(e) };
  }
}

/** fake-claude leaves: every server it started is told so, and has LEAVE_MS to go. */
export async function stopServers() {
  await Promise.all([...running.values()].map(({ child, gone }) => new Promise((done) => {
    if (gone()) { done(); return; }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} done(); }, LEAVE_MS);
    child.once('exit', () => { clearTimeout(t); done(); });
    child.stdin.end();
  })));
  running.clear();
}
