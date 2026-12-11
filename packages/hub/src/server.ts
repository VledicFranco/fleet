// HTTP + WebSocket server: static web UI, REST API (docs/spec.md), /ws (browsers), /ws/node (nodes).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import type { Actor, SessionInfo } from '@fleet/protocol';
import { keysToData, PERMISSION_MODES } from '@fleet/protocol';
import { Hub, HttpError } from './hub.ts';
import type { Auth } from './auth.ts';

export const SUPERVISOR_CHARTER = `You are the Fleet supervisor. You oversee Claude Code worker sessions that run on the owner's computers under the owner's own accounts, using the \`fleet\` MCP tools.
- Start with fleet_status to see nodes, accounts (usage) and sessions.
- Read before acting: fleet_last_message and fleet_read_screen show what a session did and what it is waiting for.
- To make a session do something, use fleet_send_prompt, then fleet_wait until it settles. If a session is observe-only, your prompt becomes a suggestion that the owner approves; do not try to work around that.
- Never change grants or permissions, never handle credentials, and keep actions minimal. When an account is depleted, prefer fleet_handoff to another account with headroom.
- Report what you did and what needs the owner's attention.`;

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

interface Ctx { req: http.IncomingMessage; res: http.ServerResponse; actor: Actor; body: Record<string, unknown>; params: string[]; url: URL; apiToken: string }
type Handler = (c: Ctx) => Promise<unknown> | unknown;

export function createServer(hub: Hub, auth: Auth, webDir: string): http.Server {
  const routes: Array<{ method: string; re: RegExp; humanOnly?: boolean; h: Handler }> = [];
  const route = (method: string, p: string, h: Handler, humanOnly = false) => routes.push({ method, re: new RegExp(`^${p.replace(/:(\w+)/g, '([^/]+)')}$`), h, humanOnly });

  const session = (id: string): SessionInfo => {
    const s = hub.sessions.get(id);
    if (!s) throw new HttpError(404, 'no such session');
    return s;
  };
  /** Arbitration for supervisor writes (RFC §4.2/§4.5). Returns 'suggest' when the prompt should become a suggestion. */
  const guard = (c: Ctx, s: SessionInfo, op: 'prompt' | 'act'): 'ok' | 'suggest' => {
    if (c.actor !== 'supervisor') return 'ok';
    if (s.role === 'login' || s.role === 'probe') throw new HttpError(403, 'supervisor may not act on login/probe sessions');
    if (hub.humanIsActive(s.id)) throw new HttpError(409, 'human is typing in this session');
    if (s.grant !== 'drive') { if (op === 'prompt') return 'suggest'; throw new HttpError(403, 'session grant is observe-only'); }
    return 'ok';
  };
  const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });
  const str = (v: unknown, name: string): string => { if (typeof v !== 'string' || !v) throw new HttpError(400, `${name} is required`); return v; };

  // ---------------------------------------------------------------- fleet
  route('GET', '/api/me', (c) => ({ actor: c.actor }));
  route('GET', '/api/fleet', () => hub.state());
  route('GET', '/api/workdirs', async (c) => hub.rpc(str(c.url.searchParams.get('nodeId'), 'nodeId'), 'workdirs.list', { query: c.url.searchParams.get('q') ?? '' }));
  route('GET', '/api/audit', (c) => ({ events: hub.db.auditEvents(Number(c.url.searchParams.get('limit') ?? 200)) }));

  // ---------------------------------------------------------------- sessions
  route('POST', '/api/sessions', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    if (!hub.nodes.has(nodeId)) throw new HttpError(404, 'no such node');
    const mode = c.body.permissionMode ? String(c.body.permissionMode) : undefined;
    if (mode && (!(PERMISSION_MODES as readonly string[]).includes(mode) || !hub.cfg.allowedPermissionModes.includes(mode))) throw new HttpError(403, `permission mode ${mode} is not allowed by hub policy`);
    const accountId = c.body.accountId ? String(c.body.accountId) : hub.pickAccount(nodeId)?.id;
    if (!accountId) throw new HttpError(409, 'no ready account with headroom on this node');
    const acc = hub.accounts.get(accountId);
    if (!acc || acc.nodeId !== nodeId) throw new HttpError(400, 'account is not on that node');
    const s = await hub.rpc(nodeId, 'session.spawn', {
      accountId, cwd: str(c.body.cwd, 'cwd'), name: c.body.name ? String(c.body.name) : undefined, model: c.body.model ? String(c.body.model) : undefined,
      permissionMode: mode, role: 'worker', prompt: c.body.prompt ? String(c.body.prompt) : undefined, autoRotate: Boolean(c.body.autoRotate),
      grant: c.actor === 'human' && c.body.grant === 'drive' ? 'drive' : 'observe',
    });
    hub.audit(c.actor, 'spawn', refs(s), { cwd: s.cwd, account: acc.name, autoPicked: !c.body.accountId, model: s.model, permissionMode: s.permissionMode });
    return s;
  });
  route('GET', '/api/sessions/:id', (c) => session(c.params[0]));
  route('DELETE', '/api/sessions/:id', async (c) => {
    const s = session(c.params[0]);
    guard(c, s, 'act');
    hub.audit(c.actor, 'kill', refs(s));
    return hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id });
  });
  route('POST', '/api/sessions/:id/forget', async (c) => { const s = session(c.params[0]); return hub.rpc(s.nodeId, 'session.forget', { sessionId: s.id }); });
  // One-click answer to Claude Code's "trust this folder?" question. Owner only: it is a security decision.
  route('POST', '/api/sessions/:id/trust', async (c) => {
    const s = session(c.params[0]);
    const r = await hub.rpc(s.nodeId, 'session.trust', { sessionId: s.id });
    hub.audit(c.actor, 'trust', { sessionId: s.id, nodeId: s.nodeId }, { cwd: s.cwd });
    return r;
  }, true);
  route('POST', '/api/sessions/:id/prompt', async (c) => {
    const s = session(c.params[0]);
    const text = str(c.body.text, 'text');
    if (guard(c, s, 'prompt') === 'suggest') {
      const sug = hub.db.addSuggestion(s.id, text);
      hub.suggestionChanged(sug);
      hub.audit(c.actor, 'suggest', refs(s), { text: text.slice(0, 2000) });
      c.res.statusCode = 202;
      return { suggestion: sug };
    }
    if (c.actor === 'human') hub.markHuman(s.id);
    const r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text });
    hub.audit(c.actor, 'prompt', refs(s), { text: text.slice(0, 2000), accepted: r.accepted });
    return r;
  });
  route('POST', '/api/sessions/:id/keys', async (c) => {
    const s = session(c.params[0]);
    guard(c, s, 'act');
    const data = Array.isArray(c.body.keys) ? keysToData(c.body.keys.map(String)) : str(c.body.data, 'keys or data');
    if (c.actor === 'human') hub.markHuman(s.id);
    hub.audit(c.actor, 'keys', refs(s), { keys: Array.isArray(c.body.keys) ? c.body.keys : '[raw]' });
    return hub.rpc(s.nodeId, 'session.input', { sessionId: s.id, data });
  });
  route('POST', '/api/sessions/:id/interrupt', async (c) => {
    const s = session(c.params[0]);
    guard(c, s, 'act');
    hub.audit(c.actor, 'interrupt', refs(s));
    return hub.rpc(s.nodeId, 'session.interrupt', { sessionId: s.id });
  });
  route('POST', '/api/sessions/:id/answer', async (c) => {
    const s = session(c.params[0]);
    guard(c, s, 'act');
    const choice = Number(c.body.choice);
    hub.audit(c.actor, 'answer', refs(s), { choice, permission: s.pendingPermission ?? null });
    return hub.rpc(s.nodeId, 'session.answer', { sessionId: s.id, choice });
  });
  route('GET', '/api/sessions/:id/screen', async (c) => { const s = session(c.params[0]); return hub.rpc(s.nodeId, 'session.screen', { sessionId: s.id, scrollback: c.url.searchParams.has('scrollback') }); });
  route('GET', '/api/sessions/:id/events', (c) => ({ events: hub.db.sessionEvents(session(c.params[0]).id, Number(c.url.searchParams.get('limit') ?? 100)) }));
  route('POST', '/api/sessions/:id/wait', async (c) => {
    const s = session(c.params[0]);
    const until = String(c.body.until ?? 'idle');
    const timeoutMs = Math.min(Number(c.body.timeoutMs ?? 60_000), 10 * 60_000);
    const startState = s.state;
    const pred = (x: SessionInfo) => until === 'permission' ? x.state === 'awaiting-permission'
      : until === 'exited' ? x.state === 'exited'
      : until === 'change' ? x.state !== startState
      : ['idle', 'awaiting-permission', 'limited', 'gate', 'exited'].includes(x.state);
    // A long poll: if the caller hangs up, stop waiting instead of holding a listener for up to 10 minutes.
    const gone = new AbortController();
    c.res.on('close', () => gone.abort());
    const ok = await hub.waitSession(s.id, pred, timeoutMs, gone.signal);
    return { session: hub.sessions.get(s.id) ?? s, timedOut: !ok };
  });
  route('POST', '/api/sessions/:id/handoff', async (c) => {
    const s = session(c.params[0]);
    if (c.actor === 'supervisor') guard(c, s, 'act');
    return hub.handoff(s.id, c.body.accountId ? String(c.body.accountId) : undefined, c.actor);
  });
  route('POST', '/api/sessions/:id/grant', async (c) => {
    const s = session(c.params[0]);
    const grant = c.body.grant === 'drive' ? 'drive' : 'observe';
    hub.audit(c.actor, 'grant', refs(s), { grant });
    return hub.rpc(s.nodeId, 'session.update', { sessionId: s.id, grant });
  }, true);
  route('POST', '/api/sessions/:id/auto-rotate', async (c) => {
    const s = session(c.params[0]);
    hub.audit(c.actor, 'auto-rotate', refs(s), { autoRotate: Boolean(c.body.autoRotate) });
    return hub.rpc(s.nodeId, 'session.update', { sessionId: s.id, autoRotate: Boolean(c.body.autoRotate) });
  }, true);

  // ---------------------------------------------------------------- accounts
  route('POST', '/api/accounts', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    const adoptConfigDir = c.body.adoptConfigDir ? String(c.body.adoptConfigDir) : undefined;
    const a = await hub.rpc(nodeId, 'account.create', { name: str(c.body.name, 'name'), adoptConfigDir });
    hub.audit(c.actor, 'account.create', { accountId: a.id, nodeId }, { name: a.name, adopted: Boolean(adoptConfigDir) });
    return a;
  }, true);
  const account = (id: string) => { const a = hub.accounts.get(id); if (!a) throw new HttpError(404, 'no such account'); return a; };
  route('POST', '/api/accounts/:id/login', async (c) => {
    const a = account(c.params[0]);
    hub.audit(c.actor, 'account.login', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.login', { accountId: a.id });
  }, true);
  route('POST', '/api/accounts/:id/refresh', async (c) => { const a = account(c.params[0]); return hub.rpc(a.nodeId, 'account.refresh', { accountId: a.id }); });
  route('POST', '/api/accounts/:id/probe', async (c) => {
    const a = account(c.params[0]);
    hub.audit(c.actor, 'account.probe', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.probe', { accountId: a.id }, 90_000);
  });
  route('DELETE', '/api/accounts/:id', async (c) => {
    const a = account(c.params[0]);
    hub.audit(c.actor, 'account.remove', { accountId: a.id, nodeId: a.nodeId }, { name: a.name });
    return hub.rpc(a.nodeId, 'account.remove', { accountId: a.id });
  }, true);

  // ---------------------------------------------------------------- supervisor + suggestions
  route('POST', '/api/supervisor', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    const node = hub.nodes.get(nodeId);
    if (!node) throw new HttpError(404, 'no such node');
    const accountId = c.body.accountId ? String(c.body.accountId) : hub.pickAccount(nodeId)?.id;
    if (!accountId) throw new HttpError(409, 'no ready account on this node for the supervisor');
    const s = await hub.rpc(nodeId, 'session.spawn', {
      accountId, cwd: c.body.cwd ? String(c.body.cwd) : node.roots[0], name: 'supervisor', model: c.body.model ? String(c.body.model) : undefined,
      role: 'supervisor', grant: 'observe', appendSystemPrompt: SUPERVISOR_CHARTER,
      mcp: { hubUrl: hub.cfg.publicUrl, apiToken: c.apiToken },
    });
    hub.audit(c.actor, 'supervisor.start', refs(s), { model: s.model });
    return s;
  }, true);
  route('GET', '/api/suggestions', () => ({ suggestions: hub.db.pendingSuggestions() }));
  route('POST', '/api/suggestions/:id/accept', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const s = session(sug.sessionId);
    hub.markHuman(s.id);
    const r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text });
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'accepted')!);
    hub.audit(c.actor, 'suggestion.accept', refs(s), { text: sug.text.slice(0, 2000), accepted: r.accepted });
    return { ok: true, accepted: r.accepted };
  }, true);
  route('POST', '/api/suggestions/:id/dismiss', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'dismissed')!);
    hub.audit(c.actor, 'suggestion.dismiss', { sessionId: sug.sessionId });
    return { ok: true };
  }, true);

  // ---------------------------------------------------------------- http plumbing
  const loginAttempts: number[] = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };
    try {
      if (!url.pathname.startsWith('/api/')) return serveStatic(webDir, url.pathname, res);
      const body = req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : {};
      if (url.pathname === '/api/login' && req.method === 'POST') {
        const t = Date.now();
        while (loginAttempts.length && t - loginAttempts[0] > 60_000) loginAttempts.shift();
        if (loginAttempts.length >= 10) return json(429, { error: 'too many attempts; wait a minute' });
        if (!auth.checkPassword(body.password)) { loginAttempts.push(t); return json(401, { error: 'wrong password' }); }
        return json(200, { ok: true }, { 'set-cookie': auth.issueCookie() });
      }
      if (url.pathname === '/api/logout' && req.method === 'POST') return json(200, { ok: true }, { 'set-cookie': 'fleet_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      const actor = auth.actor(req);
      if (!actor) return json(401, { error: 'not logged in' });
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.re);
        if (!m) continue;
        if (r.humanOnly && actor !== 'human') return json(403, { error: 'only the owner can do this' });
        let params: string[];
        try { params = m.slice(1).map(decodeURIComponent); } catch { return json(400, { error: 'malformed URL' }); }
        const ctx: Ctx = { req, res, actor, body, params, url, apiToken: auth.apiTokenForSupervisor() };
        const out = await r.h(ctx);
        return json(res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out ?? { ok: true });
      }
      return json(404, { error: 'not found' });
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      if (e instanceof URIError) return json(400, { error: 'malformed URL' });
      // Anything else is a hub bug, not a bad request: say so and keep the details in the log.
      console.error(`[fleet-hub] ${req.method} ${url.pathname} failed:`, e);
      return json(500, { error: e instanceof Error ? e.message : String(e) });
    }
  });
  server.on('clientError', (_err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); });

  const browserWss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const nodeWss = new WebSocketServer({ noServer: true, maxPayload: 16 << 20 });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const p = new URL(req.url ?? '/', 'http://localhost').pathname;
    const reject = (code: number) => { socket.write(`HTTP/1.1 ${code} ${code === 401 ? 'Unauthorized' : 'Not Found'}\r\n\r\n`); socket.destroy(); };
    if (p === '/ws/node') {
      if (!auth.checkNodeToken(req)) return reject(401);
      nodeWss.handleUpgrade(req, socket, head, (ws) => hub.acceptNode(ws));
    } else if (p === '/ws') {
      if (!auth.browserWsAllowed(req)) return reject(401);
      browserWss.handleUpgrade(req, socket, head, (ws) => hub.acceptBrowser(ws));
    } else reject(404);
  });
  return server;
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > 1 << 20) { reject(new HttpError(413, 'body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(dir: string, pathname: string, res: http.ServerResponse): void {
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(dir, safe);
  if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain' }).end('web UI not built: run `npm run build:web`'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': file.endsWith('index.html') ? 'no-store' : 'max-age=300' });
  // The file can vanish mid-read (a rebuild of packages/web/dist): end this response, keep the hub up.
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}
