// E2E harness: real hub + node processes (each node = a simulated computer with its own data dir and
// workdir root), driven through the real HTTP/WS surfaces. Claude Code is the fake-claude binary unless
// FLEET_LIVE=1 (see live.spec.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import type { FleetState, AccountInfo, SessionInfo } from '@fleet/protocol';

export const FLEET_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
export const FAKE_CLAUDE = path.join(FLEET_ROOT, 'packages/fake-claude/bin/fake-claude.mjs');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

export interface NodeHandle { name: string; proc: ChildProcess | null; dataDir: string; root: string; log: string; env: Record<string, string> }

export class Fleet {
  readonly password = 'e2e-owner-password';
  readonly apiToken = 'e2e-api-token';
  readonly ownerToken = 'e2e-owner-token';
  readonly nodeToken = 'e2e-node-token';
  hub: ChildProcess | null = null;
  readonly nodes = new Map<string, NodeHandle>();
  port = 0;

  private constructor(readonly dir: string, readonly claudeBin: string) {}

  get url(): string { return `http://127.0.0.1:${this.port}`; }

  static async start(opts: { nodes: string[]; claudeBin?: string; nodeEnv?: Record<string, string> } = { nodes: ['alpha'] }): Promise<Fleet> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-e2e-'));
    const f = new Fleet(fs.realpathSync(dir), opts.claudeBin ?? FAKE_CLAUDE);
    f.port = await freePort();
    await f.startHub();
    for (const n of opts.nodes) await f.startNode(n, opts.nodeEnv);
    await f.waitFor((s) => opts.nodes.every((n) => s.nodes.some((x) => x.name === n && x.online)), 20_000, 'nodes online');
    return f;
  }

  async startHub(): Promise<void> {
    const log = path.join(this.dir, 'hub.log');
    this.hub = spawn(process.execPath, ['packages/hub/bin/fleet-hub.mjs'], {
      cwd: FLEET_ROOT,
      env: { ...process.env, FLEET_HUB_PORT: String(this.port), FLEET_HUB_DATA: path.join(this.dir, 'hub'), FLEET_HUB_PASSWORD: this.password, FLEET_API_TOKEN: this.apiToken, FLEET_OWNER_TOKEN: this.ownerToken, FLEET_NODE_TOKEN: this.nodeToken, FLEET_HUMAN_ACTIVE_MS: '1500' },
      stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')],
    });
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(`${this.url}/api/me`); if (r.status === 401) return; } catch { /* not yet */ }
      await sleep(100);
    }
    throw new Error(`hub did not start: ${fs.readFileSync(log, 'utf8')}`);
  }

  async stopHub(): Promise<void> {
    await stopProc(this.hub);
    this.hub = null;
  }

  async startNode(name: string, extraEnv: Record<string, string> = {}, token = this.nodeToken): Promise<NodeHandle> {
    const existing = this.nodes.get(name);
    const dataDir = existing?.dataDir ?? path.join(this.dir, `node-${name}`);
    const root = existing?.root ?? path.join(this.dir, `root-${name}`);
    fs.mkdirSync(path.join(root, 'proj'), { recursive: true });
    const log = path.join(this.dir, `node-${name}.log`);
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      FLEET_HUB_URL: `ws://127.0.0.1:${this.port}`, FLEET_NODE_TOKEN: token, FLEET_NODE_NAME: name, FLEET_NODE_DATA: dataDir,
      FLEET_ROOTS: root, FLEET_CLAUDE_BIN: this.claudeBin, FAKE_CLAUDE_DELAY_MS: '300', ...(existing?.env ?? {}), ...extraEnv,
    };
    const proc = spawn(process.execPath, ['packages/node/bin/fleet-node.mjs'], { cwd: FLEET_ROOT, env, stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')] });
    const h: NodeHandle = { name, proc, dataDir, root, log, env: { ...(existing?.env ?? {}), ...extraEnv } };
    this.nodes.set(name, h);
    return h;
  }

  async stopNode(name: string, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    const h = this.nodes.get(name);
    if (!h) return;
    await stopProc(h.proc, signal);
    h.proc = null;
  }

  async stop(): Promise<void> {
    for (const n of this.nodes.keys()) await this.stopNode(n);
    await this.stopHub();
    if (!process.env.FLEET_E2E_KEEP) fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // ---------------------------------------------------------------- API helpers (owner token by default; the API token acts as the supervisor)
  async api<T = unknown>(method: string, p: string, body?: unknown, actor: 'human' | 'supervisor' = 'human'): Promise<{ status: number; data: T }> {
    const res = await fetch(`${this.url}${p}`, {
      method,
      headers: { authorization: `Bearer ${actor === 'human' ? this.ownerToken : this.apiToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
  }

  async ok<T = unknown>(method: string, p: string, body?: unknown): Promise<T> {
    const r = await this.api<T>(method, p, body);
    if (r.status >= 300) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }

  state(): Promise<FleetState> { return this.ok<FleetState>('GET', '/api/fleet'); }

  async waitFor(pred: (s: FleetState) => boolean, timeoutMs = 15_000, what = 'condition'): Promise<FleetState> {
    const t0 = Date.now();
    let last: FleetState | null = null;
    while (Date.now() - t0 < timeoutMs) {
      try { last = await this.state(); if (pred(last)) return last; } catch { /* hub restarting */ }
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${what}; last state: ${JSON.stringify({ nodes: last?.nodes.map((n) => [n.name, n.online]), accounts: last?.accounts.map((a) => [a.name, a.status]), sessions: last?.sessions.map((s) => [s.name, s.state, s.gate]) })}`);
  }

  async nodeId(name: string): Promise<string> { return (await this.state()).nodes.find((n) => n.name === name)!.id; }
  async account(name: string): Promise<AccountInfo> { return (await this.state()).accounts.find((a) => a.name === name)!; }
  async session(name: string): Promise<SessionInfo> { return (await this.state()).sessions.find((s) => s.name === name)!; }

  /** Fast path: create an account and complete the (fake) OAuth login through its login session's terminal. */
  async loggedInAccount(node: string, name: string): Promise<AccountInfo> {
    const a = await this.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await this.nodeId(node), name });
    const ls = await this.ok<SessionInfo>('POST', `/api/accounts/${a.id}/login`);
    const keys = async (body: unknown) => { await this.ok('POST', `/api/sessions/${ls.id}/keys`, body); await sleep(250); };
    await this.waitFor((s) => s.sessions.some((x) => x.id === ls.id && x.gate === 'onboarding'), 10_000, 'onboarding gate');
    await keys({ keys: ['enter'] });
    await this.waitFor((s) => s.sessions.some((x) => x.id === ls.id && x.gate === 'login'), 10_000, 'login gate');
    await keys({ keys: ['enter'] });
    await keys({ data: `CODE-${name}` });
    await keys({ keys: ['enter'] });
    await keys({ keys: ['enter'] });
    await this.waitFor((s) => s.accounts.some((x) => x.id === a.id && x.status === 'ready'), 15_000, `account ${name} ready`);
    return this.account(name);
  }

  /** fake-claude reads usage from <configDir>/.fake-usage.json (tests set depletion this way). */
  setFakeUsage(a: AccountInfo, usage: { weekPct: number; sessionPct: number }): void {
    fs.writeFileSync(path.join(a.configDir, '.fake-usage.json'), JSON.stringify(usage));
  }

  root(node: string): string { return this.nodes.get(node)!.root; }

  /** Spawn a worker via the API and accept the folder-trust gate; returns the idle session. */
  async readyWorker(node: string, name: string, extra: Record<string, unknown> = {}): Promise<SessionInfo> {
    const cwd = path.join(this.root(node), name);
    fs.mkdirSync(cwd, { recursive: true });
    const s = await this.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await this.nodeId(node), cwd, name, ...extra });
    await this.waitFor((st) => st.sessions.some((x) => x.id === s.id && (x.gate === 'trust' || x.state === 'idle')), 15_000, `${name} trust gate`);
    if ((await this.session(name)).gate === 'trust') await this.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['down', 'enter'] });
    await this.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 15_000, `${name} idle`);
    return this.session(name);
  }
}

async function stopProc(p: ChildProcess | null, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (!p || p.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, 10_000);
    p.once('exit', () => { clearTimeout(t); resolve(); });
    p.kill(signal);
  });
}
