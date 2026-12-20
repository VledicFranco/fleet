// The hub's HTTP and WebSocket server: the built web UI, the page's cookie (no password, browser requests checked: ADR-013), the REST API (docs/spec.md;
// routes in fleet.ts, sessions.ts, accounts.ts, suggestions.ts, lysica.ts, memory.ts, tasks.ts, release.ts, vault.ts,
// datastores.ts, state.ts, events.ts, webhooks.ts),
// /ws for browsers and /ws/node for nodes. Who is calling is decided from the credential (auth/; a session's vault token
// by vault/, a sender's signature by webhook/, each on the one route that takes it), and owner-only routes answer anyone else with 403.
import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Actor } from '@fleet/protocol';
import type { Auth } from '../auth/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { accountRoutes } from './accounts.ts';
import { fleetRoutes } from './fleet.ts';
import { countResponses, MAX_BODY, MAX_MEDIA_BODY, readJson, serveStatic } from './http.ts';
import { lysicaRoutes, type LysicaDeps } from './lysica.ts';
import { memoryRoutes } from './memory.ts';
import { taskRoutes } from './tasks.ts';
import type { TaskRunner } from '../tasks/index.ts';
import type { MemoryFeed } from '../memory/index.ts';
import { releaseRoutes } from './release.ts';
import { Router, type Ctx, type VaultSession } from './router.ts';
import { sessionRoutes } from './sessions.ts';
import { suggestionRoutes } from './suggestions.ts';
import { NO_VAULT, vaultRoutes, type VaultDeps } from './vault.ts';
import { stateRoutes } from './state.ts';
import { eventRoutes, NO_EVENTS, type EventDeps } from './events.ts';
import { webhookRoutes } from './webhooks.ts';
import { datastoreRoutes, NO_DATASTORES, type DatastoresDeps } from './datastores.ts';

const NO_LYSICA: LysicaDeps = { gemini: null, media: null, voice: 'Leda', keeper: null };

/** Memory as the routes need it: the feed (store and embedder), or null when the hub runs with FLEET_MEMORY=off. */
export interface MemoryDeps { feed: MemoryFeed | null; minSimilarity?: number }
const NO_MEMORY: MemoryDeps = { feed: null };

/** The API's whole route table, every area registered on one router. */
export function apiRouter(
  hub: Hub, lysica: LysicaDeps = NO_LYSICA, memory: MemoryDeps = NO_MEMORY, tasks: TaskRunner | null = null, vault: VaultDeps = NO_VAULT,
  datastores: DatastoresDeps = NO_DATASTORES, events: EventDeps = NO_EVENTS,
): Router {
  const router = new Router();
  fleetRoutes(router, hub);
  sessionRoutes(router, hub, tasks, vault);
  accountRoutes(router, hub);
  suggestionRoutes(router, hub);
  lysicaRoutes(router, hub, lysica);
  memoryRoutes(router, hub, memory.feed, memory.minSimilarity);
  taskRoutes(router, hub, tasks);
  releaseRoutes(router, hub);
  vaultRoutes(router, hub, vault);
  datastoreRoutes(router, datastores);
  stateRoutes(router, hub);
  eventRoutes(router, events.desk);
  webhookRoutes(router, hub, events.webhooks);
  return router;
}

/** The bearer token a request carries, or '' (a session's vault token is one). */
const bearerOf = (req: http.IncomingMessage) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';

export function createServer(
  hub: Hub, auth: Auth, webDir: string, lysica: LysicaDeps = NO_LYSICA, memory: MemoryDeps = NO_MEMORY, tasks: TaskRunner | null = null,
  vault: VaultDeps = NO_VAULT, datastores: DatastoresDeps = NO_DATASTORES, events: EventDeps = NO_EVENTS,
): http.Server {
  const router = apiRouter(hub, lysica, memory, tasks, vault, datastores, events);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };
    try {
      if (!url.pathname.startsWith('/api/')) return serveStatic(webDir, url.pathname, res);
      // No password (ADR-013): a browser's request must come from the hub's own page, by a name the hub answers to.
      const refused = auth.browserRefusal(req, url.pathname);
      if (refused) return json(403, { error: refused, refused: true });
      // Lysica's routes carry pictures and recordings; everything else stays at 1 MiB. A large body is read only for a
      // caller with a credential, so nobody else can make the hub buffer 24 MiB.
      const limit = url.pathname.startsWith('/api/lysica/') ? MAX_MEDIA_BODY : MAX_BODY;
      if (limit > MAX_BODY && !auth.actor(req)) return json(401, { error: 'not logged in' });
      const hit = router.match(req.method ?? '', url.pathname);
      const signed = hit?.route.credential === 'signature'; // its route reads the exact bytes itself
      const body = !signed && (req.method === 'POST' || req.method === 'PUT') ? await readJson(req, limit) : {};
      // No password (ADR-013): the VPN is the wall, and the page asks for its cookie on its own. The cookie, not the
      // network, still makes a request the owner's, so another site the owner visits cannot act through the hub.
      if (url.pathname === '/api/login' && req.method === 'POST') return json(200, { ok: true }, { 'set-cookie': auth.issueCookie() });
      let actor: Actor;
      let vaultSession: VaultSession | undefined;
      if (hit?.route.credential === 'vault-session') {
        // A session's vault token, on this route only (every other route: auth.actor knows no such token, so 401).
        const t = vault.grants ? vault.grants.check(bearerOf(req)) : { ok: false as const, status: 503 as const, error: 'the vault is not open' };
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
      }
      let params: string[];
      try { params = hit.raw.map(decodeURIComponent); } catch { return json(400, { error: 'malformed URL' }); }
      const ctx: Ctx = { req, res, actor, body, params, url, apiToken: auth.apiTokenForSupervisor(), vaultSession };
      const out = await hit.route.h(ctx);
      if (res.headersSent) return; // the route answered with bytes (a picture, speech)
      return json(res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out ?? { ok: true });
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

