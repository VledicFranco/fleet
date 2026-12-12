// Single-user auth (RFC §6.1 P-1): one owner password -> signed cookie; bearer tokens for nodes, the supervisor
// (API token) and the owner's own scripts (owner token). Secrets are generated on first start into
// <data>/secrets.json (0600). Which token you hold decides who you are; no header can change it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Actor } from '@fleet/protocol';

export interface Secrets { password: string; nodeToken: string; apiToken: string; ownerToken: string; cookieSecret: string }

export function loadSecrets(dataDir: string, env: NodeJS.ProcessEnv): { secrets: Secrets; created: boolean; file: string } {
  const file = path.join(dataDir, 'secrets.json');
  let stored: Partial<Secrets> = {};
  let created = false;
  if (fs.existsSync(file)) stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  const gen = () => crypto.randomBytes(24).toString('base64url');
  const s: Secrets = {
    password: stored.password ?? gen(),
    nodeToken: stored.nodeToken ?? gen(),
    apiToken: stored.apiToken ?? gen(),
    ownerToken: stored.ownerToken ?? gen(),
    cookieSecret: stored.cookieSecret ?? gen(),
  };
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
      password: env.FLEET_HUB_PASSWORD || s.password,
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

export class Auth {
  constructor(private readonly s: Secrets) {}

  /** Handed to supervisor sessions (via the node, over the authenticated node link) for the fleet MCP server. */
  apiTokenForSupervisor(): string { return this.s.apiToken; }

  checkPassword(p: unknown): boolean { return typeof p === 'string' && eq(p, this.s.password); }
  checkNodeToken(req: IncomingMessage): boolean { return eq(req.headers.authorization ?? '', `Bearer ${this.s.nodeToken}`); }

  issueCookie(maxAgeSec = 30 * 24 * 3600): string {
    const payload = Buffer.from(JSON.stringify({ sub: 'owner', exp: Math.floor(Date.now() / 1000) + maxAgeSec })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.s.cookieSecret).update(payload).digest('base64url');
    return `fleet_session=${payload}.${sig}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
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
  actor(req: IncomingMessage): Actor | null {
    if (this.cookieValid(req)) return 'human';
    const auth = req.headers.authorization ?? '';
    if (eq(auth, `Bearer ${this.s.ownerToken}`)) return 'human';
    if (eq(auth, `Bearer ${this.s.apiToken}`)) return 'supervisor';
    return null;
  }

  /** Browser WebSocket: cookie required and Origin must match Host (CSWSH protection). */
  browserWsAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (origin) { try { if (new URL(origin).host !== req.headers.host) return false; } catch { return false; } }
    return this.cookieValid(req);
  }
}
