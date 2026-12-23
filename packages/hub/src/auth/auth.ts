// Single-user auth (P-1, ADR-013): the hub runs only inside the owner's VPN, so the page needs no password. A browser
// that asks gets the owner's signed cookie (SameSite=Strict, so other sites still cannot act through it); bearer tokens
// for nodes, the supervisor (API token) and the owner's own scripts (owner token). Secrets are generated on first start
// into <data>/secrets.json (0600). Which credential you hold decides who you are; no header can change it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Actor, HeldCredential } from '@fleet/protocol';
import { browserRefusal, hostAllowed, originMatches } from './browser.ts';

export interface Secrets { nodeToken: string; apiToken: string; ownerToken: string; cookieSecret: string }

export function loadSecrets(dataDir: string, env: NodeJS.ProcessEnv): { secrets: Secrets; created: boolean; file: string } {
  const file = path.join(dataDir, 'secrets.json');
  let stored: Partial<Secrets> & { password?: unknown } = {};
  let created = false;
  if (fs.existsSync(file)) stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  const gen = () => crypto.randomBytes(24).toString('base64url');
  const s: Secrets = {
    nodeToken: stored.nodeToken ?? gen(),
    apiToken: stored.apiToken ?? gen(),
    ownerToken: stored.ownerToken ?? gen(),
    cookieSecret: stored.cookieSecret ?? gen(),
  };
  // A file from before ADR-013 still holds the owner password: rewriting it without that field drops it.
  if (JSON.stringify(s) !== JSON.stringify(stored)) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(s, null, 1), { mode: 0o600 });
    created = true;
  }
  // `mode` above applies only when the file is created; an editor may have saved it back world-readable.
  fs.chmodSync(file, 0o600);
  return {
    secrets: {
      ...s,
      nodeToken: env.FLEET_NODE_TOKEN || s.nodeToken,
      apiToken: env.FLEET_API_TOKEN || s.apiToken,
      ownerToken: env.FLEET_OWNER_TOKEN || s.ownerToken,
    },
    created,
    file,
  };
}

const eq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Who acts, by what they hold and nothing else. */
export const actorOf = (held: HeldCredential | null): Actor | null => (held === null ? null : held === 'api-token' ? 'supervisor' : 'human');

export class Auth {
  /** `hosts`: names a browser may call the hub by, beyond the defaults (`allowedHosts` in browser.ts). */
  constructor(private readonly s: Secrets, private readonly hosts: readonly string[] = []) {}

  /** Handed to supervisor sessions (via the node, over the authenticated node link) for the fleet MCP server. */
  apiTokenForSupervisor(): string { return this.s.apiToken; }

  checkNodeToken(req: IncomingMessage): boolean { return eq(req.headers.authorization ?? '', `Bearer ${this.s.nodeToken}`); }

  issueCookie(maxAgeSec = 30 * 24 * 3600): string {
    const payload = Buffer.from(JSON.stringify({ sub: 'owner', exp: Math.floor(Date.now() / 1000) + maxAgeSec })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.s.cookieSecret).update(payload).digest('base64url');
    return `fleet_session=${payload}.${sig}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
  }

  /**
   * Why a browser's request is refused (DNS rebinding, another origin, a form post; browser.ts), or null. Checked for
   * the login, for any request with the cookie and any without a bearer token: only a bearer alone skips it.
   */
  browserRefusal(req: IncomingMessage, pathname: string): string | null {
    const browser = pathname === '/api/login' || /(?:^|;\s*)fleet_session=/.test(req.headers.cookie ?? '') || !req.headers.authorization;
    if (!browser) return null;
    const one = (v: string | string[] | undefined) => Array.isArray(v) ? v[0] : v;
    return browserRefusal({ method: req.method ?? '', host: req.headers.host, origin: one(req.headers.origin), contentType: one(req.headers['content-type']) }, this.hosts);
  }

  private cookieValid(req: IncomingMessage): boolean {
    const m = (req.headers.cookie ?? '').match(/(?:^|;\s*)fleet_session=([^;]+)/);
    if (!m) return false;
    const [payload, sig] = m[1].split('.');
    if (!payload || !sig) return false;
    const want = crypto.createHmac('sha256', this.s.cookieSecret).update(payload).digest('base64url');
    if (!eq(sig, want)) return false;
    try { return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now() / 1000; } catch { return false; }
  }

  /**
   * human = the owner's browser (cookie) or the owner token; supervisor = the API token, always. The API token is
   * handed to the supervisor Claude, so it must never be able to promote itself (an earlier version honoured an
   * `x-fleet-actor: human` header here, which let the supervisor bypass grants and owner-only routes).
   */
  actor(req: IncomingMessage): Actor | null { return actorOf(this.credential(req)); }

  /** Which of the three a request holds; the log of a standing rule says it (H-10). */
  credential(req: IncomingMessage): HeldCredential | null {
    if (this.cookieValid(req)) return 'page-cookie';
    const auth = req.headers.authorization ?? '';
    if (eq(auth, `Bearer ${this.s.ownerToken}`)) return 'owner-token';
    if (eq(auth, `Bearer ${this.s.apiToken}`)) return 'api-token';
    return null;
  }

  /** Browser WebSocket: cookie required, Host one the hub answers to (DNS rebinding) and Origin matching Host (CSWSH). */
  browserWsAllowed(req: IncomingMessage): boolean {
    if (!hostAllowed(req.headers.host, this.hosts)) return false;
    const origin = req.headers.origin;
    // As browserRefusal: an Origin header, even an empty one, is checked.
    if (origin !== undefined && !originMatches(origin, req.headers.host)) return false;
    return this.cookieValid(req);
  }
}
