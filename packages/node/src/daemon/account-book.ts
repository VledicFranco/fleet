// The node's accounts, each a CLAUDE_CONFIG_DIR the owner logged in with Claude Code's own /login (P-2): create or
// adopt, refresh the login state from `claude auth status` (P-3), log in through a web terminal session, probe usage
// with /usage, follow depletion and recovery, remove. The status rules are in ../accounts; this is where they meet
// sessions and the hub. A reader (reader.ts) is a hidden session too, as the probe is.
import fs from 'node:fs';
import path from 'node:path';
import type { AccountInfo, NodeToHub, SessionInfo, SpawnParams, Usage } from '@fleet/protocol';
import { authStatus, usageFromProbe } from '@fleet/claude';
import { afterLimit, afterUsage, prepareAccountDir, resetPassed, statusAfterAuth, statuslineCommandOf } from '../accounts/index.ts';
import type { ManagedSession } from '../session/index.ts';
import { randomId, sleep } from '../util.ts';
import { readUsagePanel } from './probe.ts';
import { dropTranscript, readerAnswer } from './reader.ts';

export interface AccountHost {
  nodeId(): string;
  readonly dataDir: string;
  readonly claudeBin: string;
  readonly template: string | null | undefined;
  /** Starts a Fleet-owned session (login, probe) in a scratch dir Fleet made. */
  spawn(p: SpawnParams & { cwdTrusted: string; sealed?: boolean }): Promise<SessionInfo>;
  session(id: string): ManagedSession;
  sessions(): ManagedSession[];
  forget(id: string): void;
  emit(s: ManagedSession | null, kind: string, data: Record<string, unknown>, accountId?: string): void;
  send(m: NodeToHub): void;
  persist(): void;
  shuttingDown(): boolean;
}

export class AccountBook {
  private readonly accounts = new Map<string, AccountInfo>();
  private readonly probing = new Map<string, Promise<AccountInfo>>();
  private reading = false;
  private readonly finishing = new Set<string>();

  constructor(private readonly host: AccountHost, private readonly platform: NodeJS.Platform = process.platform) {}

  load(list: AccountInfo[]): void { for (const a of list) this.accounts.set(a.id, { ...a, nodeId: this.host.nodeId() }); }
  list(): AccountInfo[] { return [...this.accounts.values()]; }
  get(id: string): AccountInfo | undefined { return this.accounts.get(id); }
  has(id: string): boolean { return this.accounts.has(id); }

  must(id: string): AccountInfo {
    const a = this.accounts.get(id);
    if (!a) throw new Error(`no account ${id}`);
    return a;
  }

  statuslineFor(id: string): string | null { return statuslineCommandOf(this.must(id).configDir); }

  private publish(a: AccountInfo): AccountInfo {
    this.accounts.set(a.id, a);
    this.host.send({ t: 'account', account: a });
    this.host.persist();
    return a;
  }

  create(name: string, adoptConfigDir?: string): AccountInfo {
    if (this.list().some((a) => a.name === name)) throw new Error(`account ${name} already exists on this node`);
    const id = randomId('acc');
    // Adopting an existing Claude Code config dir (logged in via `claude /login`): Fleet still never reads its credentials.
    const configDir = prepareAccountDir({ dataDir: this.host.dataDir, id, adoptConfigDir, template: this.host.template, existing: this.list() });
    const a: AccountInfo = { id, nodeId: this.host.nodeId(), name, configDir, status: 'unknown', usage: null, adopted: Boolean(adoptConfigDir) };
    this.publish(a);
    this.host.emit(null, 'account.created', { name }, id);
    void this.refresh(id).catch(() => undefined);
    return a;
  }

  async refresh(id: string): Promise<AccountInfo> {
    const a = this.must(id);
    const st = await authStatus(this.host.claudeBin, a.configDir);
    if (st.error) {
      // claude could not run: say so, but do not call a logged-in account logged out.
      this.host.emit(null, 'account.refresh.failed', { error: st.error }, id);
      return this.must(id);
    }
    const status = statusAfterAuth(a, st.loggedIn);
    return this.publish({ ...this.must(id), status, email: st.email, plan: st.plan, loginExpiresAt: st.loginExpiresAt });
  }

  async login(id: string): Promise<SessionInfo> {
    const a = this.must(id);
    const existing = this.host.sessions().find((s) => s.info.accountId === id && s.info.role === 'login' && s.pty);
    if (existing) return existing.info;
    const dir = path.join(this.host.dataDir, 'scratch', id, 'login');
    fs.mkdirSync(dir, { recursive: true });
    return this.host.spawn({ accountId: a.id, cwd: dir, cwdTrusted: fs.realpathSync(dir), role: 'login', name: `login-${a.name}` });
  }

  /** A login session reached the prompt: the login is done if `claude auth status` agrees; then the session closes. */
  async finishLogin(s: ManagedSession): Promise<void> {
    if (this.finishing.has(s.id) || this.host.shuttingDown()) return;
    this.finishing.add(s.id);
    try {
      const a = await this.refresh(s.info.accountId);
      this.host.emit(s, a.status === 'needs-login' ? 'account.login.incomplete' : 'account.login.complete', { email: a.email });
      if (a.status !== 'needs-login') { await sleep(800); await this.end(s); }
    } catch (e) {
      this.host.emit(s, 'account.login.error', { error: e instanceof Error ? e.message : String(e) });
    } finally { this.finishing.delete(s.id); }
  }

  /** `/usage` probe (RFC §4.6, S-11): hidden TUI session, read the panel, close. No tokens spent. One at a time per account. */
  probe(id: string): Promise<AccountInfo> {
    const inflight = this.probing.get(id);
    if (inflight) return inflight;
    const run = this.hidden(id, 'probe', {}, async (s) => this.applyUsage(id, usageFromProbe(await readUsagePanel(s))));
    this.probing.set(id, run);
    run.finally(() => this.probing.delete(id)).catch(() => undefined);
    return run;
  }

  /**
   * One answer from a hidden session that can do nothing else (reader.ts), on this account's usage. One at a time on this
   * node, whatever the account: the hub may have stopped waiting for one that still runs, and the memory limit lets each in.
   */
  async read(id: string, text: string, model?: string): Promise<{ answer: string }> {
    // On Windows, which is not a supported computer yet (docs/hosting.md), a stop was only tried with processes of a test's own, never with a
    // `claude` that holds other people's words on its screen. Refused before anything starts: the hub asks the next computer.
    if (this.platform === 'win32') throw new Error('this computer runs Windows, where Fleet starts no reader: another computer has to read it');
    if (this.reading) throw new Error('a reader is already running on this computer');
    this.reading = true;
    try {
      return { answer: await this.hidden(id, 'reader', { model, sealed: true }, (s) => readerAnswer(s, text), (s) => dropTranscript(s, this.must(id).configDir)) };
    } finally { this.reading = false; }
  }

  /** Runs `use` on a session nobody sees, in an empty folder of its own, and ends it whatever happens. */
  private async hidden<T>(id: string, what: 'probe' | 'reader', o: { model?: string; sealed?: boolean }, use: (s: ManagedSession) => Promise<T>, after?: (s: ManagedSession) => void): Promise<T> {
    if (this.host.shuttingDown()) throw new Error('node is shutting down');
    const a = this.must(id);
    if (a.status === 'needs-login') throw new Error(`account ${a.name} needs login`);
    const dir = path.join(this.host.dataDir, 'scratch', id, what);
    fs.mkdirSync(dir, { recursive: true });
    const info = await this.host.spawn({ accountId: id, cwd: dir, cwdTrusted: fs.realpathSync(dir), role: 'probe', name: `${what}-${a.name}`, ...o });
    const s = this.host.session(info.id);
    try { return await use(s); } finally { await this.end(s); after?.(s); }
  }

  /** Ends a session of Fleet's own. One that did not end changes nothing of what it was for: the log names it, and the memory limit counts it. */
  private async end(s: ManagedSession): Promise<void> {
    await s.stop().catch((e: Error) => { console.error(`[fleet-node] ${s.info.name}: ${e.message}`); });
  }

  applyUsage(id: string, u: Usage): AccountInfo {
    const { account, event } = afterUsage(this.must(id), u);
    if (event) this.host.emit(null, event.kind, event.data, id);
    return this.publish(account);
  }

  markDepleted(id: string, message: string): void {
    const a = this.accounts.get(id);
    if (!a) return;
    const next = afterLimit(a, message);
    this.publish(next);
    this.host.emit(null, 'account.depleted', { reason: message, until: next.depletedUntil }, id);
  }

  /** Every 15 s: a depleted account whose reset time has passed is ready again. */
  recover(): void {
    const t = Date.now();
    for (const a of this.accounts.values()) {
      if (resetPassed(a, t)) {
        this.publish({ ...a, status: 'ready', depletedUntil: null, depletedReason: null });
        this.host.emit(null, 'account.recovered', { reason: 'reset time passed' }, a.id);
      }
    }
  }

  async remove(id: string): Promise<{ ok: true }> {
    const a = this.must(id);
    if (this.host.sessions().some((s) => s.info.accountId === id && s.pty)) throw new Error('account has running sessions');
    for (const s of this.host.sessions()) if (s.info.accountId === id) this.host.forget(s.id);
    this.accounts.delete(id);
    if (!a.adopted) fs.rmSync(a.configDir, { recursive: true, force: true });
    fs.rmSync(path.join(this.host.dataDir, 'scratch', id), { recursive: true, force: true });
    this.host.send({ t: 'account.removed', accountId: id });
    this.host.persist();
    return { ok: true };
  }
}
