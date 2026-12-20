// The one server behind every stand-in: the hub sends it each plugin's requests (FLEET_PLUGIN_UPSTREAM) with the address
// they were for in a header, and it hands them to the service they were for. It listens on this computer only.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Asked, ChildProvider, Mode, Provider } from './provider.ts';

const FOR = 'x-fleet-upstream';
const MODES: readonly Mode[] = ['ok', 'auth', 'slow', 'down'];

export interface Seen { provider: string; method: string; url: string; body: string; headers: Record<string, string> }

export class FakeProviders {
  /** Every request, for a test to look at. */
  readonly seen: Seen[] = [];
  private readonly modes = new Map<string, Mode>();
  private readonly children = new Map<string, { said(message: unknown): void; close(): void }>();

  private constructor(private readonly server: http.Server, readonly url: string, private readonly providers: readonly Provider[], private readonly childProviders: readonly ChildProvider[]) {}

  static async start(o: { providers: readonly Provider[]; children: readonly ChildProvider[]; port?: number }): Promise<FakeProviders> {
    let self: FakeProviders | null = null;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => { self!.handle(req, Buffer.concat(chunks).toString('utf8'), res).catch((e) => { if (!res.headersSent) res.writeHead(500); res.end(String(e)); }); });
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(o.port ?? 0, '127.0.0.1', resolve); });
    self = new FakeProviders(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, o.providers, o.children);
    return self;
  }

  /** Breaks a service, or mends it. The same over HTTP: POST /mode {"provider":"slack","mode":"auth"}. */
  mode(provider: string, mode: Mode): void {
    if (![...this.providers, ...this.childProviders].some((p) => p.name === provider) || !MODES.includes(mode)) throw new Error(`no such provider or mode: ${provider} ${mode}`);
    this.modes.set(provider, mode);
  }

  async close(): Promise<void> {
    for (const c of this.children.values()) c.close();
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }

  private async handle(req: http.IncomingMessage, body: string, res: http.ServerResponse): Promise<void> {
    const send = (status: number, v: unknown, headers: Record<string, string> = {}) => {
      const text = typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v ?? {});
      res.writeHead(status, { 'content-type': typeof v === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...headers });
      res.end(text);
    };
    const target = String(req.headers[FOR] ?? '');
    if (!target) {
      if (req.method === 'POST' && req.url === '/mode') { const m = JSON.parse(body) as { provider: string; mode: Mode }; this.mode(m.provider, m.mode); return send(200, { ok: true }); }
      return send(200, { providers: [...this.providers, ...this.childProviders].map((p) => ({ name: p.name, mode: this.modes.get(p.name) ?? 'ok' })), seeds: [...this.providers, ...this.childProviders].flatMap((p) => p.seeds ?? []), seen: this.seen.length });
    }
    if (target.startsWith('child:')) return this.child(target.slice(6), req, body, res, send);
    const asked: Asked = { url: new URL(req.url ?? '/', target), method: req.method ?? 'GET', headers: req.headers as Record<string, string>, body };
    const p = this.providers.find((x) => x.hosts.includes(asked.url.hostname));
    if (!p) return send(502, { error: `no stand-in answers for ${asked.url.hostname}` });
    this.seen.push({ provider: p.name, method: asked.method, url: asked.url.href, body, headers: asked.headers });
    const mode = this.modes.get(p.name) ?? 'ok';
    if (mode !== 'ok') {
      const own = p.fails?.(mode, asked);
      if (own) return send(own.status ?? 200, own.body, own.headers);
      return mode === 'auth' ? send(401, { error: 'unauthorized' }) : mode === 'slow' ? send(429, { error: 'slow down' }, { 'retry-after': '30' }) : send(500, { error: 'down' });
    }
    const a = await p.answer(asked);
    return send(a.status ?? 200, a.body, a.headers);
  }

  /** A child's two halves: one long answer with a line for each thing it says, and a POST for each thing it is told. */
  private async child(entry: string, req: http.IncomingMessage, body: string, res: http.ServerResponse, send: (status: number, v: unknown) => void): Promise<void> {
    const p = this.childProviders.find((x) => entry.endsWith(x.entry));
    if (!p) return send(502, { error: `no stand-in for ${entry}` });
    const url = new URL(req.url ?? '/', this.url);
    const id = `${p.name} ${url.searchParams.get('id')}`;
    if (url.pathname === '/child/said') {
      // It may be told something before its own answer has begun.
      for (let i = 0; i < 100 && !this.children.has(id); i++) await new Promise((r) => setTimeout(r, 20));
      const c = this.children.get(id);
      if (!c) return send(404, {});
      c.said(JSON.parse(body));
      return send(200, {});
    }
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.flushHeaders();
    const c = p.open((m) => { if (!res.writableEnded) res.write(`${JSON.stringify(m)}\n`); }, () => this.modes.get(p.name) ?? 'ok');
    this.children.set(id, c);
    res.on('close', () => { this.children.delete(id); c.close(); });
  }
}
