// Thin hub REST client used by the fleet MCP tools (actor = supervisor via the bearer API token).
import type { FleetState, SessionInfo, AccountInfo } from '@fleet/protocol';

export class FleetClient {
  constructor(private readonly hubUrl: string, private readonly token: string) {}

  /** timeoutMs bounds the whole call, so a hub that hangs turns into a tool error instead of a stuck supervisor. */
  async call<T>(method: string, path: string, body?: unknown, timeoutMs = 120_000): Promise<{ status: number; data: T }> {
    let res: Response;
    try {
      res = await fetch(`${this.hubUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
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
    const res = await fetch(`${this.hubUrl.replace(/\/$/, '')}${path}`, { headers: { authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(timeoutMs) })
      .catch(() => { throw new Error(`GET ${path}: hub unreachable (${this.hubUrl})`); });
    if (!res.ok) throw new Error(`${res.status}: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText}`);
    return Buffer.from(await res.arrayBuffer());
  }

  fleet() { return this.call<FleetState>('GET', '/api/fleet').then((r) => r.data); }

  /** Accepts a session id, an id prefix, or a session name. */
  async resolveSession(ref: string): Promise<SessionInfo> {
    const st = await this.fleet();
    const s = st.sessions.find((x) => x.id === ref) ?? st.sessions.find((x) => x.name === ref) ?? st.sessions.find((x) => x.id.startsWith(ref));
    if (!s) throw new Error(`no session matching "${ref}"`);
    return s;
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
