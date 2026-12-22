// Thin hub REST client used by the fleet MCP tools (actor = supervisor via the bearer API token; every call says this
// server answers states only, MCP_HEADER), and how a tool names a session in the fleet's state.
import { MCP_HEADER, MCP_STATES_ONLY, type FleetState, type SessionInfo, type AccountInfo } from '@fleet/protocol';

const matchSession = (st: FleetState, ref: string): SessionInfo | undefined =>
  st.sessions.find((x) => x.id === ref) ?? st.sessions.find((x) => x.name === ref) ?? st.sessions.find((x) => x.id.startsWith(ref));
const noSession = (ref: string) => new Error(`no session matching "${ref}"`);

/** The session `ref` names in `st`: by id, then by name, then by id prefix. A tool that has the state already finds it here. */
export function findSession(st: FleetState, ref: string): SessionInfo {
  const s = matchSession(st, ref);
  if (!s) throw noSession(ref);
  return s;
}

/**
 * The session `ref` names, as findSession finds it; else one the fleet no longer lists (the owner forgot it, or its node
 * dropped it) that suggestions of hers still wait for, by its id, then by an id prefix: of that one only its id is known.
 * Her held words stay readable while they wait (ADR-022, decision 4: a tool for every word held back).
 */
export function findSessionOrHeld(st: FleetState, ref: string): SessionInfo | { id: string; gone: true } {
  const s = matchSession(st, ref);
  if (s) return s;
  const held = st.suggestions.find((x) => x.sessionId === ref) ?? st.suggestions.find((x) => x.sessionId.startsWith(ref));
  if (held) return { id: held.sessionId, gone: true };
  throw noSession(ref);
}

export class FleetClient {
  constructor(private readonly hubUrl: string, private readonly token: string) {}

  /** timeoutMs bounds the whole call, so a hub that hangs turns into a tool error instead of a stuck supervisor. */
  async call<T>(method: string, path: string, body?: unknown, timeoutMs = 120_000): Promise<{ status: number; data: T }> {
    let res: Response;
    try {
      res = await fetch(`${this.hubUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, [MCP_HEADER]: MCP_STATES_ONLY, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const why = e instanceof Error && e.name === 'TimeoutError' ? `no answer within ${Math.round(timeoutMs / 1000)}s` : 'hub unreachable';
      throw new Error(`${method} ${path}: ${why} (${this.hubUrl})`);
    }
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.status >= 400) throw new Error(`${res.status}: ${data?.error ?? res.statusText}`);
    return { status: res.status, data };
  }

  /** A file the hub serves (one of Lysica's pictures), as bytes. */
  async bytes(path: string, timeoutMs = 60_000): Promise<Buffer> {
    const res = await fetch(`${this.hubUrl.replace(/\/$/, '')}${path}`, { headers: { authorization: `Bearer ${this.token}`, [MCP_HEADER]: MCP_STATES_ONLY }, signal: AbortSignal.timeout(timeoutMs) })
      .catch(() => { throw new Error(`GET ${path}: hub unreachable (${this.hubUrl})`); });
    if (!res.ok) throw new Error(`${res.status}: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText}`);
    return Buffer.from(await res.arrayBuffer());
  }

  fleet() { return this.call<FleetState>('GET', '/api/fleet').then((r) => r.data); }

  /** Accepts a session id, an id prefix, or a session name. */
  async resolveSession(ref: string): Promise<SessionInfo> {
    return findSession(await this.fleet(), ref);
  }

  async resolveNode(ref: string): Promise<string> {
    const st = await this.fleet();
    const n = st.nodes.find((x) => x.id === ref || x.name === ref);
    if (!n) throw new Error(`no node matching "${ref}"`);
    return n.id;
  }

  async resolveAccount(ref: string): Promise<AccountInfo> {
    const st = await this.fleet();
    const a = st.accounts.find((x) => x.id === ref || x.name === ref);
    if (!a) throw new Error(`no account matching "${ref}"`);
    return a;
  }
}
