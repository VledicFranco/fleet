// The hub's HTTP and WebSocket server: the built web UI, the page's cookie (no password, browser requests checked:
// ADR-013), the REST API (docs/spec.md; every feature's routes, features.ts), /ws for browsers and /ws/node for nodes.
// Who is calling is decided from the credential (auth/; a session's vault token by vault/, a sender's signature by
// webhook/, each on the one route that takes it), and owner-only routes answer anyone else with 403.
import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MCP_HEADER, MCP_STATES_ONLY, type Actor } from '@fleet/protocol';
import type { Auth } from '../auth/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { SessionGrants } from '../vault/index.ts';
import type { Feature } from './feature.ts';
import { routerOf } from './features.ts';
import { countResponses, MAX_BODY, MAX_MEDIA_BODY, MAX_PICTURE_BODY, readJson, serveStatic } from './http.ts';
import type { Ctx, VaultSession } from './router.ts';

export interface ServerOptions {
  hub: Hub;
  auth: Auth;
  /** The built web UI. */
  webDir: string;
  features: readonly Feature[];
  /** Who checks a session's vault token; null: the vault is not open. */
  grants?: Pick<SessionGrants, 'check'> | null;
}

/** A picture of the owner's on its way to a session (pictures.ts). */
const FOR_A_SESSION = /^\/api\/sessions\/[^/]+\/pictures$/;

/** The bearer token a request carries, or '' (a session's vault token is one). */
const bearerOf = (req: http.IncomingMessage) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';

export function createServer({ hub, auth, webDir, features, grants = null }: ServerOptions): http.Server {
  const router = routerOf(features);
  /** Tells the features of an answer that is an error (O-4): which route's, who asked and how it ended, and nothing else of the request. */
  const answered = (req: http.IncomingMessage, status: number, pathname: string, actor: Actor | undefined) => {
    const route = router.match(req.method ?? '', pathname)?.route, login = req.method === 'POST' && pathname === '/api/login'; // no feature's
    const caller = route?.credential === 'signature' ? undefined : actor ?? auth.actor(req) ?? undefined; // a signature's caller is nobody
    const a = { feature: route?.feature, route: route ? `${route.method} ${route.path}` : login ? 'POST /api/login' : undefined, caller, status };
    // Nobody waits for this one: what it threw would end the hub.
    for (const f of features) try { f.answered?.(a); } catch (e) { console.error(`[fleet-hub] ${f.name} could not take that a call was answered with ${status}: ${e instanceof Error ? e.message : e}`); }
  };

  const server = http.createServer(async (req, res) => {
    if (res.headersSent) return; // sent on to the hub that replaced this one (keeper/channel.ts)
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };
    // Who asked, once known: a refusal with words for the owner alone (HttpError.forOwner, N-7) gives them only to the owner.
    let actor: Actor | undefined, credential: Ctx['credential'], once = false;
    const count = (status: number) => { if (status >= 400) answered(req, status, url.pathname, actor); };
    try {
      if (!url.pathname.startsWith('/api/')) return serveStatic(webDir, url.pathname, res, hub.handingOver);
      // Once it ended, whole or cut off. A caller who left before any answer was given none. What is done once counts as that ends (Ctx.countOnce).
      res.once('close', () => { if (res.headersSent && !once) count(res.statusCode); });
      // No password (ADR-013): a browser's request must come from the hub's own page, by a name the hub answers to.
      const refused = auth.browserRefusal(req, url.pathname);
      if (refused) return json(403, { error: refused, refused: true });
      // Lysica's routes carry pictures and recordings; everything else stays at 1 MiB. A large body is read only for a
      // caller with a credential, so nobody else can make the hub buffer 24 MiB.
      // A picture for a session is read whole for the owner alone (ADR-044): for anybody else its route has a refusal, and no more room than any.
      const limit = url.pathname.startsWith('/api/lysica/') ? MAX_MEDIA_BODY : FOR_A_SESSION.test(url.pathname) && auth.actor(req) === 'human' ? MAX_PICTURE_BODY : MAX_BODY;
      if (limit > MAX_BODY && !auth.actor(req)) return json(401, { error: 'not logged in' });
      const hit = router.match(req.method ?? '', url.pathname);
      const signed = hit?.route.credential === 'signature'; // its route reads the exact bytes itself
      const body = !signed && (req.method === 'POST' || req.method === 'PUT') ? await readJson(req, limit) : {};
      if (res.headersSent) return; // sent on while its body came: the hub was replaced meanwhile
      // No password (ADR-013): the VPN is the wall, and the page asks for its cookie on its own. The cookie, not the
      // network, still makes a request the owner's, so another site the owner visits cannot act through the hub.
      if (url.pathname === '/api/login' && req.method === 'POST') return json(200, { ok: true }, { 'set-cookie': auth.issueCookie() });
      let vaultSession: VaultSession | undefined;
      if (hit?.route.credential === 'vault-session') {
        // A session's vault token, on this route only (every other route: auth.actor knows no such token, so 401).
        const t = grants ? grants.check(bearerOf(req)) : { ok: false as const, status: 503 as const, error: 'the vault is not open' };
        if (!t.ok) return json(t.status, { error: t.error });
        actor = 'system';
        vaultSession = { sessionId: t.sessionId, nodeId: t.nodeId, names: t.names, by: t.by };
      } else if (signed) {
        actor = 'system'; // nobody: the route accepts the signature or answers 401, and reads no actor
      } else {
        const who = auth.actor(req);
        if (!who) return json(401, { error: 'not logged in' });
        if (!hit) return json(404, { error: 'not found' });
        if (hit.route.humanOnly && who !== 'human') return json(403, { error: 'only the owner can do this' });
        actor = who;
        credential = auth.credential(req) ?? undefined;
      }
      let params: string[];
      try { params = hit.raw.map(decodeURIComponent); } catch { return json(400, { error: 'malformed URL' }); }
      // Whether her MCP server says it answers states only, and only hers: without it, what the hub serves her counts
      // stricter, never looser (ADR-007, «Her MCP may be older than the hub»).
      const mcp = actor === 'supervisor' && req.headers[MCP_HEADER] === MCP_STATES_ONLY ? MCP_STATES_ONLY : undefined;
      const ctx: Ctx = { req, res, actor, credential, body, params, url, apiToken: auth.apiTokenForSupervisor(), vaultSession, mcp, countOnce: () => { once = true; return count; } };
      const out = await hit.route.h(ctx);
      if (res.headersSent) return; // the route answered with bytes (a picture, speech)
      return json(res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out ?? { ok: true });
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      if (e instanceof HttpError) return json(e.status, { error: actor === 'human' && e.forOwner !== undefined ? e.forOwner : e.message });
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
    // A socket the keeper passed here just before this hub was replaced: told to redial the hub that replaced it.
    const handedOver = (ws: WebSocket) => { ws.on('error', () => undefined); ws.close(1012, 'hub replaced by a new release'); };
    if (p === '/ws/node') {
      if (!auth.checkNodeToken(req)) return reject(401);
      nodeWss.handleUpgrade(req, socket, head, (ws) => (hub.handingOver ? handedOver(ws) : hub.acceptNode(ws)));
    } else if (p === '/ws') {
      if (!auth.browserWsAllowed(req)) return reject(401);
      browserWss.handleUpgrade(req, socket, head, (ws) => (hub.handingOver ? handedOver(ws) : hub.acceptBrowser(ws)));
    } else reject(404);
  });
  countResponses(server);
  return server;
}

