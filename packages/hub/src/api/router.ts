// The API's route table. A route is a method, a path pattern with :params, a handler, whether only the owner may call
// it (an owner-only route answers the supervisor's API token with 403), and which credential it takes: an actor's (the
// owner's cookie or token, the supervisor's API token), or a session's vault token (ADR-009), accepted on that route
// alone. Who is calling (Ctx.actor, Ctx.vaultSession) is decided by server.ts from the credential before any route runs.
import type http from 'node:http';
import type { Actor } from '@fleet/protocol';

/** The session a vault token belongs to, the secret names granted to it, and who granted them. */
export interface VaultSession { sessionId: string; nodeId: string; names: string[]; by: 'human' | 'supervisor' }

export interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  actor: Actor;
  body: Record<string, unknown>;
  params: string[];
  url: URL;
  apiToken: string;
  /**
   * The owner's password, compared in constant time (a reveal asks for it again). Wrong guesses share login's limit:
   * past it, this throws a 429 instead of checking.
   */
  checkPassword: (p: unknown) => boolean;
  /** Set only on a 'vault-session' route: the session whose token was presented. */
  vaultSession?: VaultSession;
}
export type Handler = (c: Ctx) => Promise<unknown> | unknown;
/** `actor`: the owner or the supervisor. `vault-session`: a session's vault token, and nothing else. */
export type Credential = 'actor' | 'vault-session';
interface Route { method: string; path: string; re: RegExp; humanOnly: boolean; credential: Credential; h: Handler }

export class Router {
  private readonly routes: Route[] = [];

  route(method: string, p: string, h: Handler, humanOnly = false, credential: Credential = 'actor'): void {
    if (humanOnly && credential !== 'actor') throw new Error(`${method} ${p}: an owner-only route takes the owner's credential`);
    this.routes.push({ method, path: p, re: new RegExp(`^${p.replace(/:(\w+)/g, '([^/]+)')}$`), h, humanOnly, credential });
  }

  /** Every route, as "METHOD /path" with its owner-only flag and credential (tests pin both sets). */
  list(): Array<{ route: string; humanOnly: boolean; credential: Credential }> {
    return this.routes.map((r) => ({ route: `${r.method} ${r.path}`, humanOnly: r.humanOnly, credential: r.credential }));
  }

  /** The route for this request and its raw (still URL-encoded) params, or null. */
  match(method: string, pathname: string): { route: Route; raw: string[] } | null {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = pathname.match(r.re);
      if (m) return { route: r, raw: m.slice(1) };
    }
    return null;
  }
}
