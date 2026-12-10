// Throwaway prototype: node-pty -> @xterm/headless (server-side screen model) -> WebSocket -> xterm.js
// Validates: (1) Claude Code TUI renders in a browser, (2) late-join snapshot, (3) text screen read +
// keystroke injection (what a supervisor Claude would use), (4) resize, (5) per-account CLAUDE_CONFIG_DIR.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import pty from 'node-pty';
import { WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const { Terminal } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 5199);
const CLAUDE = process.env.CLAUDE_BIN ?? 'claude';
const sessions = new Map();

function createSession({ id, cwd, configDir, args = [], cols = 120, rows = 36 }) {
  fs.mkdirSync(cwd, { recursive: true });
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  delete env.CLAUDECODE; // don't let the child think it is nested inside this Claude Code session
  delete env.CLAUDE_CODE_ENTRYPOINT;
  if (configDir) { fs.mkdirSync(configDir, { recursive: true }); env.CLAUDE_CONFIG_DIR = configDir; }
  const proc = pty.spawn(CLAUDE, args, { name: 'xterm-256color', cols, rows, cwd, env });
  const term = new Terminal({ cols, rows, scrollback: 5000, allowProposedApi: true });
  const ser = new SerializeAddon();
  term.loadAddon(ser);
  const clients = new Set();
  const s = { id, proc, term, ser, clients, exited: null, bytes: 0, chunks: 0 };
  proc.onData((d) => {
    s.bytes += d.length; s.chunks++;
    term.write(d);
    for (const c of clients) c.send(JSON.stringify({ t: 'o', d }));
  });
  proc.onExit((e) => { s.exited = e; for (const c of clients) c.send(JSON.stringify({ t: 'exit', e })); });
  sessions.set(id, s);
  return s;
}

// Plain-text view of the screen: what a supervisor LLM would read.
function screenText(s, { scrollback = false } = {}) {
  const buf = s.term.buffer.active;
  const start = scrollback ? 0 : buf.baseY;
  const lines = [];
  for (let i = start; i < buf.baseY + s.term.rows; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
  return lines.join('\n').replace(/\n+$/, '');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  if (url.pathname === '/' ) return send(200, fs.readFileSync(path.join(here, 'index.html'), 'utf8'), 'text/html');
  if (url.pathname.startsWith('/nm/')) {
    const f = path.join(here, 'node_modules', url.pathname.slice(4));
    if (!f.startsWith(path.join(here, 'node_modules'))) return send(403, 'no');
    return send(200, fs.readFileSync(f), f.endsWith('.css') ? 'text/css' : 'text/javascript');
  }
  const m = url.pathname.match(/^\/api\/sessions\/([\w-]+)(?:\/(screen|input|resize|stats))?$/);
  if (url.pathname === '/api/sessions' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    const s = createSession(body);
    return send(200, { id: s.id, pid: s.proc.pid });
  }
  if (m) {
    const s = sessions.get(m[1]);
    if (!s) return send(404, { error: 'no session' });
    if (m[2] === 'screen') return send(200, screenText(s, { scrollback: url.searchParams.has('all') }), 'text/plain');
    if (m[2] === 'stats') return send(200, { bytes: s.bytes, chunks: s.chunks, exited: s.exited, cols: s.term.cols, rows: s.term.rows, cursor: [s.term.buffer.active.cursorX, s.term.buffer.active.cursorY], altScreen: s.term.buffer.active.type });
    if (m[2] === 'input' && req.method === 'POST') { s.proc.write(JSON.parse(await readBody(req)).data); return send(200, { ok: true }); }
    if (m[2] === 'resize' && req.method === 'POST') { const { cols, rows } = JSON.parse(await readBody(req)); s.proc.resize(cols, rows); s.term.resize(cols, rows); return send(200, { ok: true }); }
  }
  send(404, { error: 'not found' });
});

function readBody(req) { return new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); }); }

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const id = new URL(req.url, 'http://x').searchParams.get('id');
  const s = sessions.get(id);
  if (!s) return ws.close(4404, 'no session');
  // Late-join: hydrate the browser terminal from the server-side screen model, then stream live.
  ws.send(JSON.stringify({ t: 'snap', d: s.ser.serialize({ scrollback: 1000 }), cols: s.term.cols, rows: s.term.rows }));
  s.clients.add(ws);
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'i') s.proc.write(msg.d);
    if (msg.t === 'resize') { s.proc.resize(msg.cols, msg.rows); s.term.resize(msg.cols, msg.rows); }
  });
  ws.on('close', () => s.clients.delete(ws));
});

server.listen(PORT, '127.0.0.1', () => console.log(`proto on http://127.0.0.1:${PORT}`));
process.on('SIGTERM', () => { for (const s of sessions.values()) try { s.proc.kill(); } catch {} process.exit(0); });
