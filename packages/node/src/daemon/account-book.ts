// The node's accounts, each a CLAUDE_CONFIG_DIR the owner logged in with Claude Code's own /login (P-2): create or
// adopt, refresh the login state from `claude auth status` (P-3), log in through a web terminal session, probe usage
// with /usage (when asked, and by itself: usage-clock.ts), follow depletion and recovery, remove. The status rules are in ../accounts; this is where they meet
// sessions and the hub. A reader (reader.ts) is a hidden session too, as the probe is.
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { accountRefused, planRefused, type AccountInfo, type NodeToHub, type SessionInfo, type Usage } from '@fleet/protocol';
import { authStatus, usageFromProbe } from '@fleet/claude';
import { afterLimit, afterTurn, afterUsage, guessedEnd, loginAfterAuth, prepareAccountDir, resetPassed, statusAfterAuth, statuslineCommandOf, underNewLogin, type Checked } from '../accounts/index.ts';
import type { ManagedSession } from '../session/index.ts';
import { randomId, sleep } from '../util.ts';
import type { OwnSpawn } from './launch.ts';
import { CHECK_ROWS, readUsagePanel, ToldToWait } from './probe.ts';
import { dropTranscript, readerAnswer } from './reader.ts';
import { Ended, UsageClock } from './usage-clock.ts';

/** How long a session's start waits, at most, to hear whom its account is logged in as now. */
const ASKED_MS = 5000;
/** How long a login check has to end by itself as the node goes down, before it is killed. */
const ENDS_MS = 1000;
/** How long a node that goes down waits, at most, for a hidden session's run to be over once its claude has ended. */
const OVER_MS = 5000;

export interface AccountHost {
  nodeId(): string;
  readonly dataDir: string;
  readonly claudeBin: string;
  readonly template: string | null | undefined;
  /** Starts a Fleet-owned session (login, probe) in a scratch dir Fleet made. */
  spawn(p: OwnSpawn & { cwdTrusted: string }): Promise<SessionInfo>;
  session(id: string): ManagedSession;
  sessions(): ManagedSession[];
  forget(id: string): void;
  emit(s: ManagedSession | null, kind: string, data: Record<string, unknown>, accountId?: string): void;
  send(m: NodeToHub): void;
  persist(): void;
  shuttingDown(): boolean;
  /** This computer has less memory left than the owner wants free (E-11). */
  short(): boolean;
}

/** A check of an account's usage, from when it is asked for: `begun` once it has its turn, `ended` where Fleet ends it itself, and why. */
interface Check { run: Promise<AccountInfo>; routine: boolean; begun?: boolean; session?: ManagedSession; ended?: string }

export class AccountBook {
  private readonly accounts = new Map<string, AccountInfo>();
  private readonly probing = new Map<string, Check>();
  /** Every hidden session's run, until what it leaves is deleted. */
  private readonly hiding = new Set<Promise<unknown>>();
  /** Reads every account's usage by itself (ADR-047). */
  readonly usage: UsageClock;
  /** The last check of usage asked for, over once it is: they take turns, one `claude` for it on this computer at a time. */
  private turn: Promise<unknown> = Promise.resolve();
  private reading = false;
  /** Logins whose page is about to open. */
  private readonly opening = new Map<string, Promise<SessionInfo>>();
  private readonly finishing = new Set<string>();
  /** Login checks begun so far, and of each account the one that was heard last: what one begun before it says is older, however late it comes. */
  private begun = 0;
  private readonly heard = new Map<string, number>();
  /** The check that starts on this account wait for now. */
  private readonly asking = new Map<string, Promise<void>>();
  /** The processes of the checks that run now. */
  private readonly checks = new Set<ChildProcess>();
  /** `claude auth status` (a test answers in its place). */
  authStatus = authStatus;

  constructor(private readonly host: AccountHost, private readonly platform: NodeJS.Platform = process.platform, usageCheckMs = 0) {
    this.usage = new UsageClock({
      accounts: () => this.list(),
      occupied: (id) => this.loginOpen(id) || host.sessions().some((s) => s.info.role === 'probe' && s.pty && (s.info.accountId === id || !s.place?.outlived)),
      check: (id) => this.probe(id, true),
      failed: (id, error, times) => this.unread(id, error, times),
      shuttingDown: () => host.shuttingDown(),
      short: () => host.short(),
      changed: () => host.persist(),
    }, usageCheckMs);
  }

  private loginAt(id: string): ManagedSession | undefined { return this.host.sessions().find((s) => s.info.accountId === id && s.info.role === 'login' && s.pty); }
  private loginOpen(id: string): boolean { return this.opening.has(id) || this.loginAt(id) !== undefined; }

  /** `checks`: what the node before this one remembered of their last checks of usage. */
  load(list: AccountInfo[], checks: Readonly<Record<string, Checked>> = {}): void {
    for (const a of list) {
      this.accounts.set(a.id, { ...a, nodeId: this.host.nodeId() });
      if (checks[a.id]) this.usage.load(a.id, checks[a.id]);
    }
  }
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

  /** Null where the node goes down: none is begun then, and what one says that was ended with it (`endChecks`) is no word on the account. */
  private async check(configDir: string): Promise<Awaited<ReturnType<typeof authStatus>> | null> {
    if (this.host.shuttingDown()) return null;
    let own: ChildProcess | undefined;
    try {
      const st = await this.authStatus(this.host.claudeBin, configDir, (child) => { own = child; this.checks.add(child); });
      return this.host.shuttingDown() ? null : st;
    } finally { if (own) this.checks.delete(own); }
  }

  /** The node goes down, and a check that still runs would live on without its time limit: each is told to end, and killed where it has not within ENDS_MS (`now`: killed at once). */
  async endChecks(now = false): Promise<void> {
    await Promise.all([...this.checks].map((child) => new Promise<void>((over) => {
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) { over(); return; }
      const timer = setTimeout(() => { child.kill('SIGKILL'); }, ENDS_MS);
      child.once('exit', () => { clearTimeout(timer); over(); });
      child.kill(now ? 'SIGKILL' : 'SIGTERM');
    })));
  }

  /**
   * `starting`: a session is about to start there, which goes as it would have where nobody is logged in: that is left for claude itself to show.
   * `routine`: nobody asked, so that claude could not run is not on the timeline (each of Fleet's own checks would say it again).
   */
  async refresh(id: string, why?: 'starting' | 'routine'): Promise<AccountInfo> {
    const n = ++this.begun, st = await this.check(this.must(id).configDir);
    if (!st) return this.must(id);
    if (st.error) {
      // claude could not run: say so, but do not call a logged-in account logged out.
      if (why !== 'routine') this.host.emit(null, 'account.refresh.failed', { error: st.error }, id);
      return this.must(id);
    }
    const known = this.must(id);
    if (n < (this.heard.get(id) ?? 0) || (why === 'starting' && !st.loggedIn)) return known;
    this.heard.set(id, n);
    const { email, event } = loginAfterAuth(known, st), was = event ? underNewLogin(known) : known, status = statusAfterAuth(was, st.loggedIn);
    if (event) this.host.emit(null, event.kind, event.data, id);
    return this.publish({ ...was, status, email, plan: st.plan, loginExpiresAt: st.loginExpiresAt });
  }

  /**
   * Whom the account is logged in as now, asked before a session starts there again: it may have been logged in anew outside Fleet (ADR-036). Never throws, and is over
   * within ASKED_MS: what was known stays then, and a later answer still counts. (The check itself is not cut short there: it may be renewing the login.) Starts at once share one.
   */
  asked(id: string): Promise<void> {
    const under = this.asking.get(id);
    if (under) return under;
    let timer: NodeJS.Timeout;
    const late = new Promise<void>((r) => { timer = setTimeout(r, ASKED_MS); });
    const run = Promise.race([late, this.refresh(id, 'starting').then(() => undefined, () => undefined)]).finally(() => { clearTimeout(timer); this.asking.delete(id); });
    this.asking.set(id, run);
    return run;
  }

  /** A new session's first start waits for no check (O-12): whom it was started as is known once the one beside it answers, also where it has ended by then. */
  began(s: ManagedSession): void {
    const claude = s.pty;
    void this.asked(s.info.accountId).then(() => { if (!s.pty || s.pty === claude) s.login = this.get(s.info.accountId)?.email ?? s.login; });
  }

  /** Opens the login of an account, once: asked for again while it is there, it is the same one. */
  login(id: string): Promise<SessionInfo> {
    const opening = this.opening.get(id) ?? this.openLogin(id).finally(() => this.opening.delete(id));
    this.opening.set(id, opening);
    return opening;
  }

  private async openLogin(id: string): Promise<SessionInfo> {
    const a = this.must(id), existing = this.loginAt(id);
    if (existing) return existing.info;
    // A check of usage there would read whoever was logged in before, and stand beside a login the owner types in.
    await this.endCheck(id, 'a login is already under way there');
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

  /**
   * `/usage` probe (RFC §4.6, S-11): hidden TUI session, read the panel, close. No tokens spent. One at a time on this computer: asked for while another
   * runs, it has its turn after it. `routine`: Fleet's own (ADR-047), which leaves no session on the timeline.
   */
  probe(id: string, routine = false): Promise<AccountInfo> {
    const inflight = this.probing.get(id);
    // Asked for by somebody while Fleet's own runs: it is theirs, and brings the account back as theirs does.
    if (inflight) { inflight.routine &&= routine; return inflight.run; }
    const waits = this.usage.waits(id);
    if (waits) return Promise.reject(new Error(waits));
    const own = { routine } as Check;
    own.run = this.turn.then(() => this.readUsage(id, own)).catch((e: unknown) => { throw own.ended ? new Ended(`the check of its usage was ended: ${own.ended}`) : e; });
    const run = own.run;
    this.turn = run.catch(() => undefined);
    this.probing.set(id, own);
    run.finally(() => { if (this.probing.get(id) === own) this.probing.delete(id); }).catch(() => undefined);
    return run;
  }

  private async readUsage(id: string, own: Check): Promise<AccountInfo> {
    if (own.ended) throw new Error('ended before its turn came');
    own.begun = true;
    const { configDir, email = null, name } = this.must(id), refused = accountRefused(this.must(id));
    if (this.loginOpen(id)) throw new Error(`a login of ${name} is already under way: finish or close it first`);
    return this.hidden(id, 'probe', { quiet: own.routine, rows: CHECK_ROWS }, async (s) => {
      own.session = s;
      if (own.ended) throw new Error('ended before it began');
      const read = usageFromProbe(await readUsagePanel(s, { refused }).catch((e: unknown) => { if (e instanceof ToldToWait) this.usage.told(id, email, e); throw e; }));
      if (own.ended) throw new Error('ended, and its claude lived on');
      // Nobody knows whose figures these are. (Fleet's own check reads it again at its next look: schedule.ts.)
      if (email !== null && this.get(id)?.email !== email) throw new Error(`somebody else was logged in to ${name} meanwhile`);
      const a = this.applyUsage(id, read, own.routine);
      this.usage.read(id, email);
      return a;
    }, (s) => {
      // What was read counts, also where a file of it cannot be deleted now (on Windows another program may hold it).
      try { dropTranscript(s, configDir); } catch (e) { console.error(`[fleet-node] ${s.info.name}: its transcript stays: ${e instanceof Error ? e.message : String(e)}`); }
    });
  }

  /**
   * Ends the check of usage that runs on this account, if one does, and waits until it is over, but not for a claude that would not end: what it still shows counts no
   * more. One whose turn has not come yet never begins.
   */
  private async endCheck(id: string, why: string): Promise<void> {
    const own = this.probing.get(id);
    if (!own) return;
    own.ended = why;
    if (!own.begun) { this.probing.delete(id); return; }
    if (own.session) await this.end(own.session);
    if (own.session?.pty) return;
    await own.run.catch(() => undefined);
  }

  /**
   * Fleet's own reading failed: this computer's log has it, once until one works, and the page says since when nothing was read. The timeline has nothing of it.
   * Whether anybody is logged in there still is asked: that is the owner's to mend, and their page says so.
   */
  private async unread(id: string, error: string, times: number): Promise<void> {
    if (!this.has(id)) return;
    if (times === 1) console.error(`[fleet-node] the usage of ${this.must(id).name} could not be read: ${error}`);
    await this.refresh(id, 'routine');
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
    const { configDir } = this.must(id);
    this.reading = true;
    try {
      return { answer: await this.hidden(id, 'reader', { model, sealed: true }, (s) => readerAnswer(s, text), (s) => dropTranscript(s, configDir)) };
    } finally { this.reading = false; }
  }

  /** Runs `use` on a session nobody sees, in an empty folder of its own, and ends it whatever happens. */
  private hidden<T>(...of: Parameters<typeof this.hide<T>>): Promise<T> {
    const run = this.hide(...of);
    this.hiding.add(run);
    void run.catch(() => undefined).then(() => this.hiding.delete(run));
    return run;
  }

  /** The node goes down and its sessions have ended: what the hidden ones leave is deleted before the process is over. */
  async over(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.allSettled(this.hiding), new Promise<void>((r) => { timer = setTimeout(r, OVER_MS); })]);
    clearTimeout(timer);
  }

  private async hide<T>(id: string, what: 'probe' | 'reader', o: { model?: string; sealed?: boolean; quiet?: boolean; rows?: number }, use: (s: ManagedSession) => Promise<T>, after?: (s: ManagedSession) => void): Promise<T> {
    if (this.host.shuttingDown()) throw new Error('node is shutting down');
    const a = this.must(id);
    if (a.status === 'needs-login') throw new Error(`account ${a.name} needs login`);
    const dir = path.join(this.host.dataDir, 'scratch', id, what);
    fs.mkdirSync(dir, { recursive: true });
    const info = await this.host.spawn({ accountId: id, cwd: dir, cwdTrusted: fs.realpathSync(dir), role: 'probe', name: `${what}-${a.name}`, ...o });
    const s = this.host.session(info.id);
    try { return await use(s); } finally {
      await this.end(s);
      after?.(s);
      // It is forgotten with its files in a moment (daemon.ts), but not by a node that goes down.
      if (this.host.shuttingDown() && !s.pty) fs.rmSync(s.dir, { recursive: true, force: true });
    }
  }

  /** Ends a session of Fleet's own. One that did not end changes nothing of what it was for: the log names it, and the memory limit counts it. */
  private async end(s: ManagedSession): Promise<void> {
    await s.stop().catch((e: Error) => { console.error(`[fleet-node] ${s.info.name}: ${e.message}`); });
  }

  applyUsage(id: string, u: Usage, routine = false): AccountInfo {
    const { account, event } = afterUsage(this.must(id), u, new Date(), routine);
    if (event) this.host.emit(null, event.kind, event.data, id);
    return account === this.get(id) ? account : this.publish(account);
  }

  /** The sessions whose turn began on an account while its plan was refused, and which one: what ends well of those, and no turn from before, says that it is paid for. */
  private readonly tries = new Map<string, string>();

  /** What a hook of a session's says of the plan its account is on. */
  turned(s: ManagedSession, kind: string): void {
    const id = s.info.accountId, a = this.accounts.get(id);
    if (kind === 'hook.UserPromptSubmit' && a && accountRefused(a)) this.tries.set(s.id, id);
    if (kind === 'hook.StopFailure') this.tries.delete(s.id);
    if (kind !== 'hook.Stop' || this.tries.get(s.id) !== id || !this.tries.delete(s.id) || !a) return;
    const { account, event } = afterTurn(a);
    if (event) { this.publish(account); this.host.emit(null, event.kind, event.data, id); }
  }

  /** Used up, or its plan refused: that is told once, however many turns are refused there after. */
  markDepleted(id: string, message: string): void {
    const a = this.accounts.get(id);
    if (!a) return;
    for (const [session, on] of this.tries) if (on === id) this.tries.delete(session);
    if (accountRefused(a) && planRefused(message)) return;
    const next = afterLimit(a, message);
    this.publish(next);
    this.host.emit(null, 'account.depleted', { reason: message, until: next.depletedUntil }, id);
  }

  private recovery: NodeJS.Timeout | null = null;
  /** From then on an account comes back when its time has come, and every one's usage is read by itself. */
  start(): void { this.recovery = setInterval(() => this.recover(), 15_000); this.usage.start(); }
  stop(): void { if (this.recovery) clearInterval(this.recovery); this.usage.stop(); }

  /**
   * Every 15 s: a depleted account whose reset time has passed is ready again. Where that time was only guessed, a reading says it and not the hour, or work would
   * go to an empty account until then: after a sleep all of them have passed, and the first look comes seconds later. Where none can be had, the hour does.
   */
  recover(): void {
    const t = Date.now(), readable = (id: string) => this.usage.decides(id) && !this.loginOpen(id) && !this.host.sessions().some((s) => s.info.accountId === id && s.info.role === 'probe' && s.place?.outlived);
    for (const a of this.accounts.values()) {
      if (resetPassed(a, t) && !(guessedEnd(a) && readable(a.id))) {
        this.publish({ ...a, status: 'ready', depletedUntil: null, depletedReason: null });
        this.host.emit(null, 'account.recovered', { reason: 'reset time passed' }, a.id);
      }
    }
  }

  /** Refused while a session runs there. A check of Fleet's own that nobody asked for is none: the owner sees it nowhere, so it is ended and waited for. */
  async remove(id: string): Promise<{ ok: true }> {
    this.must(id);
    const own = this.probing.get(id);
    const refuseBusy = (but?: ManagedSession) => {
      if (this.host.sessions().some((s) => s.info.accountId === id && (s.pty || s.handingOff) && s !== but)) throw new Error('account has running sessions');
    };
    refuseBusy(own?.routine ? own.session : undefined);
    if (own?.routine) { await this.endCheck(id, 'the account is being removed'); refuseBusy(); }
    const a = this.must(id);
    for (const s of this.host.sessions()) if (s.info.accountId === id) this.host.forget(s.id);
    this.accounts.delete(id);
    if (!a.adopted) fs.rmSync(a.configDir, { recursive: true, force: true });
    fs.rmSync(path.join(this.host.dataDir, 'scratch', id), { recursive: true, force: true });
    this.host.send({ t: 'account.removed', accountId: id });
    this.host.persist();
    return { ok: true };
  }
}
