// The API's route table. A route is a method, a path pattern with :params, a handler, and whether only the owner may
// call it (an owner-only route answers the supervisor's API token with 403). Who is calling (Ctx.actor) is decided by
// auth from the credential before any route runs.
import type http from 'node:http';
import type { Actor } from '@fleet/protocol';

export interface Ctx { req: http.IncomingMessage; res: http.ServerResponse; actor: Actor; body: Record<string, unknown>; params: string[]; url: URL; apiToken: string }
export type Handler = (c: Ctx) => Promise<unknown> | unknown;
interface Route { method: string; path: string; re: RegExp; humanOnly: boolean; h: Handler }

export class Router {
  private readonly routes: Route[] = [];

  route(method: string, p: string, h: Handler, humanOnly = false): void {
    this.routes.push({ method, path: p, re: new RegExp(`^${p.replace(/:(\w+)/g, '([^/]+)')}$`), h, humanOnly });
  }

  /** Every route, as "METHOD /path" with its owner-only flag (tests pin the owner-only set). */
  list(): Array<{ route: string; humanOnly: boolean }> {
    return this.routes.map((r) => ({ route: `${r.method} ${r.path}`, humanOnly: r.humanOnly }));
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
