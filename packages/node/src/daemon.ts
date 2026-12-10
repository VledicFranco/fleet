// Node daemon: owns accounts (CLAUDE_CONFIG_DIR each) and sessions on this computer, answers hub RPCs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AccountInfo, SessionInfo, Usage, NodeToHub, HubToNode, RpcMethod, SpawnParams } from '@fleet/protocol';
import { PROTOCOL_VERSION, RpcMethods, encodeTermFrame, KEYS } from '@fleet/protocol';
import { nodePtySpawner, type PtySpawner } from '@fleet/terminal';
import { authStatus, claudeVersion, copyTranscript, transcriptPath, parseUsagePanel, classifyScreen, usageFromProbe, mergeUsage, isExhausted, depletedUntil } from '@fleet/claude';
import { ManagedSession, type SessionHost, type LaunchExtras } from './session.ts';
import { HubLink } from './hub-link.ts';
import { listWorkdirItems } from './workdirs.ts';
import { isWithin, now, randomId, sleep, writeJsonAtomic } from './util.ts';

export interface DaemonConfig {
  name: string;
  dataDir: string;
  hubUrl: string;
  nodeToken: string;
  roots: string[];
  claudeBin: string;
  maxSessions: number;
  accountTemplate?: string | null;
  version: string;
}

interface PersistedSession { info: SessionInfo; extras?: LaunchExtras }
interface PersistedState { nodeId: string; accounts: AccountInfo[]; sessions: PersistedSession[] }

const RESUMABLE_ROLES = new Set(['worker', 'supervisor']);
const TEMPLATE_ENTRIES = ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'output-styles'];

export class Daemon {
  nodeId = '';
  readonly accounts = new Map<string, AccountInfo>();
  readonly sessions = new Map<string, ManagedSession>();
  private readonly extras = new Map<string, LaunchExtras>();
  private hookServer: http.Server | null = null;
  private hookPort = 0;
  private link: HubLink | null = null;
  private readonly termSubs = new Map<string, () => void>();
  private readonly probing = new Map<string, Promise<AccountInfo>>();
  private readonly sendTimers = new Map<string, NodeJS.Timeout>();
  private persistTimer: NodeJS.Timeout | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  claudeVersion: string | null = null;
  readonly roots: string[];

  constructor(private readonly cfg: DaemonConfig, private readonly spawner: PtySpawner = nodePtySpawner) {
    this.roots = cfg.roots.map((r) => fs.realpathSync(path.resolve(r)));
  }

  private get stateFile() { return path.join(this.cfg.dataDir, 'state.json'); }

  // ================================================================== lifecycle
  async start(): Promise<void> {
    fs.mkdirSync(this.cfg.dataDir, { recursive: true });
    const st: PersistedState = fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) : { nodeId: randomId('node'), accounts: [], sessions: [] };
    this.nodeId = st.nodeId;
    for (const a of st.accounts) this.accounts.set(a.id, { ...a, nodeId: this.nodeId });
    await this.startHookServer();
    this.claudeVersion = await claudeVersion(this.cfg.claudeBin);
    await Promise.all([...this.accounts.keys()].map((id) => this.refreshAccount(id).catch(() => undefined)));
    // Durability v1 (RFC §4.1): sessions that were running when the daemon stopped are resumed.
    for (const ps of st.sessions) {
      if (!RESUMABLE_ROLES.has(ps.info.role) || !this.accounts.has(ps.info.accountId)) continue;
      const wasRunning = ps.info.state !== 'exited';
      const s = this.createSession({ ...ps.info, pid: null, preview: ps.info.preview ?? '' }, ps.extras);
      if (wasRunning) { this.startSession(s); this.emit(s, 'session.resumed', { reason: 'node-restart' }); }
    }
    this.persist();
    this.recoveryTimer = setInterval(() => this.recoverAccounts(), 15_000);
    this.link = new HubLink(`${this.cfg.hubUrl.replace(/\/$/, '')}/ws/node`, this.cfg.nodeToken, {
      onOpen: () => this.onHubOpen(),
      onMessage: (m) => void this.onHubMessage(m),
      onClose: () => { for (const off of this.termSubs.values()) off(); this.termSubs.clear(); },
    });
    this.link.connect();
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    this.flushPersist();
    this.link?.close();
    // Stop processes but keep their persisted state "running" so the next start resumes them.
    await Promise.all([...this.sessions.values()].map((s) => s.stop({ replacing: true })));
    this.flushPersist();
    this.hookServer?.close();
  }

  // ================================================================== hub link
  private hello(): NodeToHub {
    return { t: 'hello', protocol: PROTOCOL_VERSION, nodeId: this.nodeId, name: this.cfg.name, hostname: os.hostname(), os: `${os.platform()} ${os.arch()}`, version: this.cfg.version, claudeVersion: this.claudeVersion, roots: this.roots };
  }

  private onHubOpen(): void {
    this.send(this.hello());
    this.send({ t: 'inventory', accounts: [...this.accounts.values()], sessions: [...this.sessions.values()].map((s) => s.info) });
    const queued = this.pendingEvents;
    this.pendingEvents = [];
    for (const m of queued) this.send(m);
  }

  /** Events raised while the hub link is down (startup resume, hub restart) are queued, bounded, and flushed on reconnect. */
  private pendingEvents: NodeToHub[] = [];
  private send(m: NodeToHub): void {
    if (this.link?.connected) { this.link.send(m); return; }
    if (m.t === 'event') { this.pendingEvents.push(m); if (this.pendingEvents.length > 1000) this.pendingEvents.shift(); }
  }

  private async onHubMessage(m: HubToNode): Promise<void> {
    if (m.t === 'rpc') {
      try {
        const result = await this.rpc(m.method as RpcMethod, m.params);
        this.flushSessionUpdates();
        this.send({ t: 'rpc.result', id: m.id, ok: true, result });
      } catch (e) {
        this.flushSessionUpdates();
        this.send({ t: 'rpc.result', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    } else if (m.t === 'term.sub') {
      const s = this.sessions.get(m.sessionId);
      if (!s || this.termSubs.has(m.sessionId)) return;
      this.termSubs.set(m.sessionId, s.mirror.onChunk((c) => this.link?.sendBinary(encodeTermFrame({ sessionId: m.sessionId, seq: c.seq, data: c.data }))));
    } else if (m.t === 'term.unsub') {
      this.termSubs.get(m.sessionId)?.();
      this.termSubs.delete(m.sessionId);
    }
  }

  // ================================================================== RPC
  async rpc(method: RpcMethod, raw: unknown): Promise<unknown> {
    const schema = RpcMethods[method];
    if (!schema) throw new Error(`unknown method ${method}`);
    const p = schema.parse(raw) as Record<string, unknown> & { sessionId: string; accountId: string };
    switch (method) {
      case 'session.spawn': return this.spawn(p as unknown as SpawnParams);
      case 'session.kill': { const s = this.mustSession(p.sessionId); await s.stop(); return { ok: true }; }
      case 'session.forget': return this.forget(p.sessionId);
      case 'session.trust': { this.mustSession(p.sessionId).trustFolder(); return { ok: true }; }
      case 'session.input': this.mustSession(p.sessionId).write(String(p.data), { human: true }); return { ok: true };
      case 'session.submit': return this.mustSession(p.sessionId).submit(String(p.text));
      case 'session.interrupt': this.mustSession(p.sessionId).write(KEYS.esc); return { ok: true };
      case 'session.answer': this.mustSession(p.sessionId).write(String(p.choice)); return { ok: true };
      case 'session.resize': this.mustSession(p.sessionId).resize(Number(p.cols), Number(p.rows)); return { ok: true };
      case 'session.snapshot': { const s = this.mustSession(p.sessionId); return { sessionId: s.id, ...(await s.mirror.snapshot()) }; }
      case 'session.screen': return { text: await this.mustSession(p.sessionId).screen(Boolean(p.scrollback)) };
      case 'session.handoff': return this.handoff(p.sessionId, String(p.toAccountId));
      case 'session.update': {
        const s = this.mustSession(p.sessionId);
        const patch: Partial<SessionInfo> = {};
        if (typeof p.autoRotate === 'boolean') patch.autoRotate = p.autoRotate;
        if (p.grant === 'observe' || p.grant === 'drive') patch.grant = p.grant;
        s.set(patch);
        return s.info;
      }
      case 'account.create': return this.createAccount(String(p.name), typeof p.adoptConfigDir === 'string' ? p.adoptConfigDir : undefined);
      case 'account.login': return this.loginAccount(p.accountId);
      case 'account.refresh': return this.refreshAccount(p.accountId);
      case 'account.probe': return this.probeAccount(p.accountId);
      case 'account.remove': return this.removeAccount(p.accountId);
      case 'workdirs.list': { const items = listWorkdirItems(this.roots, typeof p.query === 'string' ? p.query : ''); return { dirs: items.map((d) => d.path), items }; }
    }
    throw new Error(`unhandled ${method}`);
  }

  private mustSession(id: string): ManagedSession {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`no session ${id}`);
    return s;
  }
  private mustAccount(id: string): AccountInfo {
    const a = this.accounts.get(id);
    if (!a) throw new Error(`no account ${id}`);
    return a;
  }

  // ================================================================== sessions
  private host(): SessionHost {
    return {
      claudeBin: this.cfg.claudeBin,
      dataDir: this.cfg.dataDir,
      spawner: this.spawner,
      hookBaseUrl: () => `http://127.0.0.1:${this.hookPort}`,
      configDirFor: (id) => this.mustAccount(id).configDir,
      chainStatuslineFor: (id) => this.accountStatuslineCommand(id),
      changed: (s) => this.sessionChanged(s),
      event: (s, kind, data) => this.emit(s, kind, data),
      usage: (s, u) => this.applyUsage(s.info.accountId, u),
      limit: (s, msg) => this.markDepleted(s.info.accountId, msg),
      exited: (s) => this.sessionExited(s),
    };
  }

  private createSession(info: SessionInfo, extras?: LaunchExtras): ManagedSession {
    const s = new ManagedSession(this.host(), info, extras ?? {});
    this.sessions.set(info.id, s);
    if (extras) this.extras.set(info.id, extras);
    return s;
  }

  private startSession(s: ManagedSession): void {
    const acc = this.mustAccount(s.info.accountId);
    const resume = fs.existsSync(s.info.transcriptPath ?? transcriptPath(acc.configDir, s.info.cwd, s.id));
    s.start(resume);
  }

  private resolveCwd(cwd: string): string {
    const abs = path.resolve(cwd);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`cwd does not exist: ${abs}`);
    const real = fs.realpathSync(abs);
    if (!this.roots.some((r) => isWithin(real, r))) throw new Error(`cwd ${real} is outside the allowed roots`);
    return real;
  }

  private running(): number { return [...this.sessions.values()].filter((s) => s.pty && s.info.role !== 'probe').length; }

  async spawn(p: SpawnParams & { cwdTrusted?: string }): Promise<SessionInfo> {
    const acc = this.mustAccount(p.accountId);
    if (p.role === 'worker' || p.role === 'supervisor') {
      if (acc.status === 'needs-login') throw new Error(`account ${acc.name} needs login`);
      if (this.running() >= this.cfg.maxSessions) throw new Error(`node session cap reached (${this.cfg.maxSessions})`);
    }
    const cwd = p.cwdTrusted ?? this.resolveCwd(p.cwd);
    const id = crypto.randomUUID();
    const t = now();
    const info: SessionInfo = {
      id, nodeId: this.nodeId, accountId: acc.id, name: p.name || `${path.basename(cwd)}-${id.slice(0, 4)}`, cwd,
      model: p.model ?? null, permissionMode: p.permissionMode ?? null, role: p.role, state: 'spawning', gate: null,
      createdAt: t, updatedAt: t, cols: p.cols ?? 120, rows: p.rows ?? 36, autoRotate: p.autoRotate ?? false,
      grant: p.grant ?? 'observe', previousAccounts: [], lastMessage: null, lastPrompt: null, limitHit: null, preview: '',
    };
    let extras: LaunchExtras | undefined;
    if (p.mcp) {
      const mcpMain = fileFromUrl(import.meta.resolve('@fleet/mcp/main'));
      const tsx = import.meta.resolve('tsx');
      extras = {
        mcpConfig: { mcpServers: { fleet: { command: process.execPath, args: ['--import', tsx, mcpMain], env: { FLEET_HUB_URL: p.mcp.hubUrl, FLEET_API_TOKEN: p.mcp.apiToken } } } },
        appendSystemPrompt: p.appendSystemPrompt,
        allowedTools: ['mcp__fleet'],
      };
    } else if (p.appendSystemPrompt) extras = { appendSystemPrompt: p.appendSystemPrompt };
    const s = this.createSession(info, extras);
    s.start(false);
    if (p.prompt) void this.promptWhenReady(s, p.prompt);
    return s.info;
  }

  private async promptWhenReady(s: ManagedSession, prompt: string): Promise<void> {
    const ok = await s.waitFor((i) => i.state === 'idle', 5 * 60_000);
    if (!ok) { this.emit(s, 'session.initial-prompt.skipped', { reason: 'session never became idle' }); return; }
    await sleep(300);
    const r = await s.submit(prompt).catch(() => ({ accepted: false }));
    this.emit(s, 'session.initial-prompt', { accepted: r.accepted });
  }

  private forget(id: string): { ok: true } {
    const s = this.mustSession(id);
    if (s.pty) throw new Error('session is still running; kill it first');
    this.termSubs.get(id)?.();
    this.termSubs.delete(id);
    s.dispose();
    this.sessions.delete(id);
    this.extras.delete(id);
    fs.rmSync(s.dir, { recursive: true, force: true });
    this.send({ t: 'session.removed', sessionId: id });
    this.persist();
    return { ok: true };
  }

  /** Same-node account handoff (RFC §4.6): stop, copy transcript, resume under the target account. */
  async handoff(sessionId: string, toAccountId: string): Promise<SessionInfo> {
    const s = this.mustSession(sessionId);
    const from = this.mustAccount(s.info.accountId);
    const to = this.mustAccount(toAccountId);
    if (from.id === to.id) throw new Error('session already runs on that account');
    if (to.status === 'needs-login') throw new Error(`account ${to.name} needs login`);
    if (s.info.role !== 'worker' && s.info.role !== 'supervisor') throw new Error('only worker/supervisor sessions can be handed off');
    await s.stop({ replacing: true });
    const src = s.info.transcriptPath && fs.existsSync(s.info.transcriptPath) ? s.info.transcriptPath : transcriptPath(from.configDir, s.info.cwd, s.id);
    const copied = copyTranscript(src, to.configDir, s.info.cwd, s.id);
    s.clearLimit();
    s.autoTrustOnce = true;
    s.set({ accountId: to.id, previousAccounts: [...(s.info.previousAccounts ?? []), from.id], transcriptPath: copied, lastMessage: s.info.lastMessage });
    s.start(copied !== null);
    this.emit(s, 'session.handoff', { from: from.id, to: to.id, transcriptCopied: copied !== null });
    return s.info;
  }

  /**
   * Send batched session updates now. Called before every RPC reply so the hub never sees a result
   * (e.g. a prompt accepted) ahead of the state change it implies (busy): read-after-write for callers.
   */
  private flushSessionUpdates(): void {
    for (const [id, t] of this.sendTimers) {
      clearTimeout(t);
      const s = this.sessions.get(id);
      if (s) this.send({ t: 'session', session: s.info });
    }
    this.sendTimers.clear();
  }

  private sessionChanged(s: ManagedSession): void {
    if (!this.sendTimers.has(s.id)) {
      this.sendTimers.set(s.id, setTimeout(() => {
        this.sendTimers.delete(s.id);
        if (this.sessions.get(s.id) === s) this.send({ t: 'session', session: s.info });
      }, 40));
    }
    if (s.info.role === 'login' && s.info.state === 'idle') void this.finishLogin(s);
    this.persist();
  }

  private sessionExited(s: ManagedSession): void {
    if (s.info.role === 'login') void this.refreshAccount(s.info.accountId).catch(() => undefined);
    if ((s.info.role === 'login' || s.info.role === 'probe') && !this.shuttingDown) {
      setTimeout(() => { if (this.sessions.get(s.id) === s && !s.pty) { try { this.forget(s.id); } catch { /* already gone */ } } }, 4000);
    }
  }

  private emit(s: ManagedSession | null, kind: string, data: Record<string, unknown>, accountId?: string): void {
    this.send({ t: 'event', event: { at: now(), nodeId: this.nodeId, sessionId: s?.id ?? null, accountId: accountId ?? s?.info.accountId ?? null, kind, actor: 'system', data } });
  }

  // ================================================================== accounts
  private publishAccount(a: AccountInfo): AccountInfo {
    this.accounts.set(a.id, a);
    this.send({ t: 'account', account: a });
    this.persist();
    return a;
  }

  private accountStatuslineCommand(accountId: string): string | null {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(this.mustAccount(accountId).configDir, 'settings.json'), 'utf8'));
      return s?.statusLine?.type === 'command' && typeof s.statusLine.command === 'string' ? s.statusLine.command : null;
    } catch { return null; }
  }

  createAccount(name: string, adoptConfigDir?: string): AccountInfo {
    if ([...this.accounts.values()].some((a) => a.name === name)) throw new Error(`account ${name} already exists on this node`);
    const id = randomId('acc');
    let configDir = path.join(this.cfg.dataDir, 'accounts', id);
    if (adoptConfigDir) {
      // Adopt an existing Claude Code config dir (already logged in via `claude /login`). Fleet still never reads its credentials.
      const abs = path.resolve(adoptConfigDir.replace(/^~(?=$|\/)/, os.homedir()));
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`config dir not found: ${abs}`);
      if ([...this.accounts.values()].some((a) => a.configDir === abs)) throw new Error('that config dir is already an account');
      configDir = abs;
    } else fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    if (this.cfg.accountTemplate && !adoptConfigDir) {
      for (const e of TEMPLATE_ENTRIES) {
        const src = path.join(this.cfg.accountTemplate, e);
        if (fs.existsSync(src)) fs.cpSync(src, path.join(configDir, e), { recursive: true });
      }
    }
    const a: AccountInfo = { id, nodeId: this.nodeId, name, configDir, status: 'unknown', usage: null, adopted: Boolean(adoptConfigDir) };
    this.publishAccount(a);
    this.emit(null, 'account.created', { name }, id);
    void this.refreshAccount(id).catch(() => undefined);
    return a;
  }

  async refreshAccount(id: string): Promise<AccountInfo> {
    const a = this.mustAccount(id);
    const st = await authStatus(this.cfg.claudeBin, a.configDir);
    let status = a.status;
    if (!st.loggedIn) status = 'needs-login';
    else if (status === 'needs-login' || status === 'unknown') status = isExhausted(a.usage) ? 'depleted' : 'ready';
    return this.publishAccount({ ...this.mustAccount(id), status, email: st.email, plan: st.plan, loginExpiresAt: st.loginExpiresAt });
  }

  async loginAccount(id: string): Promise<SessionInfo> {
    const a = this.mustAccount(id);
    const existing = [...this.sessions.values()].find((s) => s.info.accountId === id && s.info.role === 'login' && s.pty);
    if (existing) return existing.info;
    const dir = path.join(this.cfg.dataDir, 'scratch', id, 'login');
    fs.mkdirSync(dir, { recursive: true });
    return this.spawn({ accountId: a.id, cwd: dir, cwdTrusted: fs.realpathSync(dir), role: 'login', name: `login-${a.name}` });
  }

  private finishing = new Set<string>();
  private async finishLogin(s: ManagedSession): Promise<void> {
    if (this.finishing.has(s.id)) return;
    this.finishing.add(s.id);
    try {
      const a = await this.refreshAccount(s.info.accountId);
      this.emit(s, a.status === 'needs-login' ? 'account.login.incomplete' : 'account.login.complete', { email: a.email });
      if (a.status !== 'needs-login') { await sleep(800); await s.stop(); }
    } finally { this.finishing.delete(s.id); }
  }

  /** `/usage` probe (RFC §4.6, S-11): hidden TUI session, read the panel, close. No tokens spent. */
  probeAccount(id: string): Promise<AccountInfo> {
    const inflight = this.probing.get(id);
    if (inflight) return inflight;
    const run = (async () => {
      const a = this.mustAccount(id);
      if (a.status === 'needs-login') throw new Error(`account ${a.name} needs login`);
      const dir = path.join(this.cfg.dataDir, 'scratch', id, 'probe');
      fs.mkdirSync(dir, { recursive: true });
      const info = await this.spawn({ accountId: id, cwd: dir, cwdTrusted: fs.realpathSync(dir), role: 'probe', name: `probe-${a.name}` });
      const s = this.mustSession(info.id);
      try {
        const ready = await s.waitFor((i) => i.state === 'idle' || (i.state === 'gate' && i.gate !== 'trust') || i.state === 'exited', 45_000);
        if (!ready || s.info.state !== 'idle') throw new Error(`probe could not reach the prompt (state ${s.info.state}${s.info.gate ? `/${s.info.gate}` : ''})`);
        await sleep(300);
        s.write('/usage');
        await sleep(400);
        s.write(KEYS.enter);
        // Accept a reading only once the panel is fully drawn (footer visible) and stable across two polls.
        let parsed: ReturnType<typeof parseUsagePanel> = null;
        let prev = '';
        for (let i = 0; i < 60; i++) {
          await sleep(250);
          const text = await s.screen();
          const cur = classifyScreen(text).usagePanel ? parseUsagePanel(text) : null;
          const key = cur ? JSON.stringify(cur) : '';
          if (cur && key === prev) { parsed = cur; break; }
          prev = key;
        }
        if (!parsed) throw new Error('usage panel did not render');
        s.write(KEYS.esc);
        return this.applyUsage(id, usageFromProbe(parsed));
      } finally {
        await s.stop();
      }
    })();
    this.probing.set(id, run);
    run.finally(() => this.probing.delete(id)).catch(() => undefined);
    return run;
  }

  private applyUsage(id: string, u: Usage): AccountInfo {
    const a = this.mustAccount(id);
    const usage = mergeUsage(a.usage, u);
    let { status, depletedUntil: until, depletedReason } = a;
    if (isExhausted(usage)) {
      if (status !== 'depleted') { status = 'depleted'; until = depletedUntil(usage); depletedReason = 'usage at 100%'; this.emit(null, 'account.depleted', { reason: depletedReason, until }, id); }
    } else if (status === 'depleted' && u.source === 'probe') {
      status = 'ready'; until = null; depletedReason = null;
      this.emit(null, 'account.recovered', { reason: 'probe shows headroom' }, id);
    }
    return this.publishAccount({ ...a, usage, status, depletedUntil: until, depletedReason });
  }

  private markDepleted(id: string, message: string): void {
    const a = this.accounts.get(id);
    if (!a) return;
    const until = depletedUntil(a.usage);
    this.publishAccount({ ...a, status: 'depleted', depletedUntil: until, depletedReason: message });
    this.emit(null, 'account.depleted', { reason: message, until }, id);
  }

  private recoverAccounts(): void {
    const t = Date.now();
    for (const a of this.accounts.values()) {
      if (a.status === 'depleted' && a.depletedUntil && Date.parse(a.depletedUntil) <= t) {
        this.publishAccount({ ...a, status: 'ready', depletedUntil: null, depletedReason: null });
        this.emit(null, 'account.recovered', { reason: 'reset time passed' }, a.id);
      }
    }
  }

  async removeAccount(id: string): Promise<{ ok: true }> {
    const a = this.mustAccount(id);
    if ([...this.sessions.values()].some((s) => s.info.accountId === id && s.pty)) throw new Error('account has running sessions');
    for (const s of [...this.sessions.values()]) if (s.info.accountId === id) this.forget(s.id);
    this.accounts.delete(id);
    if (!a.adopted) fs.rmSync(a.configDir, { recursive: true, force: true });
    fs.rmSync(path.join(this.cfg.dataDir, 'scratch', id), { recursive: true, force: true });
    this.send({ t: 'account.removed', accountId: id });
    this.persist();
    return { ok: true };
  }

  // ================================================================== hooks + statusline receiver (loopback)
  private startHookServer(): Promise<void> {
    this.hookServer = http.createServer((req, res) => {
      const m = req.url?.match(/^\/(hook|statusline)\/([\w-]+)/);
      const s = m ? this.sessions.get(m[2]) : undefined;
      const auth = req.headers.authorization ?? '';
      if (!m || !s || auth !== `Bearer ${s.secret}`) { res.writeHead(404).end(); return; }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
        try {
          const j = JSON.parse(body || '{}');
          if (m[1] === 'hook') s.handleHook(j); else s.handleStatusline(j);
        } catch { /* ignore malformed */ }
      });
    });
    return new Promise((r) => this.hookServer!.listen(0, '127.0.0.1', () => { this.hookPort = (this.hookServer!.address() as { port: number }).port; r(); }));
  }

  // ================================================================== persistence
  private persist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => { this.persistTimer = null; this.flushPersist(); }, 200);
  }

  private flushPersist(): void {
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null; }
    const sessions: PersistedSession[] = [...this.sessions.values()]
      .filter((s) => RESUMABLE_ROLES.has(s.info.role))
      .map((s) => ({ info: s.info, extras: this.extras.get(s.id) }));
    writeJsonAtomic(this.stateFile, { nodeId: this.nodeId, accounts: [...this.accounts.values()], sessions } satisfies PersistedState);
  }
}

function fileFromUrl(u: string): string {
  return u.startsWith('file:') ? new URL(u).pathname : u;
}
