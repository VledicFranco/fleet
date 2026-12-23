// The API's route table. A route is a method, a path pattern with :params, a handler, whether only the owner may call
// it (an owner-only route answers the supervisor's API token with 403), and which credential it takes: an actor's (the
// owner's cookie or token, the supervisor's API token), a session's vault token (ADR-010) or a sender's signature
// (ADR-020), each of these two accepted on its route alone. Who is calling (Ctx.actor, Ctx.vaultSession) is decided by server.ts from the credential before any route runs.
import type http from 'node:http';
import type { Actor, HeldCredential, MCP_STATES_ONLY } from '@fleet/protocol';

/** The session a vault token belongs to, the secret names granted to it, and who granted them. */
export interface VaultSession { sessionId: string; nodeId: string; names: string[]; by: 'human' | 'supervisor' }

export interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  actor: Actor;
  /** What the caller holds, which made them `actor`. Not set on a route that takes no actor's credential. */
  credential?: HeldCredential;
  body: Record<string, unknown>;
  params: string[];
  url: URL;
  apiToken: string;
  /** Set only on a 'vault-session' route: the session whose token was presented. */
  vaultSession?: VaultSession;
  /**
   * Set only for the supervisor, when her MCP server says it answers states only (`MCP_HEADER`, A-3). Never a credential:
   * it widens nothing. Without it, the fleet's state served to her counts as a read of outside text
   * (common.ts countUnfilteredRead), and the gate's audit says it was missing.
   */
  mcp?: typeof MCP_STATES_ONLY;
  /**
   * For what is done once however often it is sent (marks.ts, answers.ts): from here on this call is not counted among what fails (O-4) by its own
   * answer, which may say that nothing is known yet, or tell an end again. What it gives is called with the status it ended in, by the one call that ends it.
   */
  countOnce(): (status: number) => void;
}
export type Handler = (c: Ctx) => Promise<unknown> | unknown;
/**
 * `actor`: the owner or the supervisor. `vault-session`: a session's vault token, and nothing else. `signature`: the route
 * checks the request's signature over its exact bytes itself, so the server leaves the body unread, and the caller is nobody.
 */
export type Credential = 'actor' | 'vault-session' | 'signature';
interface Route { method: string; path: string; re: RegExp; humanOnly: boolean; credential: Credential; h: Handler; feature?: string }

export class Router {
  private readonly routes: Route[] = [];
  /** Whose routes are being registered: each is kept with it (what fails is counted by feature, O-4). */
  feature?: string;

  route(method: string, p: string, h: Handler, humanOnly = false, credential: Credential = 'actor'): void {
    if (humanOnly && credential !== 'actor') throw new Error(`${method} ${p}: an owner-only route takes the owner's credential`);
    this.routes.push({ method, path: p, re: new RegExp(`^${p.replace(/:(\w+)/g, '([^/]+)')}$`), h, humanOnly, credential, feature: this.feature });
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
