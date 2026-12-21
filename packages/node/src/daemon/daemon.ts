// The node daemon (RFC §4.1): it owns this computer's accounts and sessions and answers the hub. This is where the
// parts are wired: the data dir and its lock, the hook receiver, the hub link, the sessions (spawn, handoff, forget,
// resume after a restart), the accounts (account-book.ts), leftover-process cleanup (reaper.ts), the RPCs (rpc.ts),
// updating itself through its keeper (update.ts, ADR-006), and a graceful or forced stop.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AccountInfo, HubToNode, NodeToHub, RpcMethod, RpcParams, SessionInfo, SpawnParams, WorkdirItem } from '@fleet/protocol';
import { nodePtySpawner, type PtySpawner } from '@fleet/terminal';
import { claudeVersion, copyTranscript, transcriptPath } from '@fleet/claude';
import { startHookReceiver, type HookReceiver } from '../hooks/index.ts';
import { hello, HubLink, Outbox } from '../link/index.ts';
import { ResourceWatch, systemReader, type ResourceReader } from '../resources/index.ts';
import { canaryHealth, ManagedSession, type LaunchExtras, type SessionHost } from '../session/index.ts';
import { launchExtras, newSessionInfo, ownTranscript, profileHolder, resolveLaunch, reviveRefusal, roomRefusal, vaultUrlFor } from './launch.ts';
import { browserServer } from './browser.ts';
import type { DaemonConfig } from './config.ts';
import { DataDirLock, loadState, saveState, type PersistedSession } from '../store/index.ts';
import { listWorkdirItems, realPath, resolveCwd } from '../workdirs/index.ts';
import { dropTemps, now, safely } from '../util.ts';
import { AccountBook } from './account-book.ts';
import { DigestDesk } from './digest.ts';
import { currentExtras, mcpCommand } from './extras.ts';
import { ProcWatch } from './reaper.ts';
import { RESUMABLE_ROLES, savedSessions } from './saved.ts';
import { dispatchRpc, flushUpdates, rpcAnswer, type RpcTarget } from './rpc.ts';
import { Updater } from './update.ts';
import { WatchedTerminals } from './watched.ts';

export class Daemon implements RpcTarget {
  nodeId = '';
  claudeVersion: string | null = null;
  readonly roots: string[];
  readonly sessions = new Map<string, ManagedSession>();
  readonly accounts: AccountBook;
  private readonly extras = new Map<string, LaunchExtras>();
  private readonly lock: DataDirLock;
  private readonly procs: ProcWatch;
  private hooks: HookReceiver | null = null;
  private link: HubLink | null = null;
  private readonly outbox: Outbox;
  private readonly watched = new WatchedTerminals((frame) => this.link?.sendBinary(frame));
  private readonly sendTimers = new Map<string, NodeJS.Timeout>();
  private readonly lastScannedState = new Map<string, string>();
  private persistTimer: NodeJS.Timeout | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | null = null;
  private readonly updater: Updater;
  /** What each session takes, told to the hub, and the owner's limit on their memory together (O-12). */
  readonly resources: ResourceWatch;
  /** What Lysica is told as her conversation starts (A-17). The hub must know of her session before it is asked. */
  private readonly digests = new DigestDesk({ role: (id) => this.sessions.get(id)?.info.role, send: (ask) => { this.flushSessionUpdates(); this.send(ask); } });
  /** The sessions this start resumed: a new release must have every one running (its canary, ADR-006). */
  private readonly resumed = new Set<string>();
  /**
   * On trial (cfg.onTrial): the saved record of each resumed session (renewed by a handoff), written back for one whose
   * process dies before the commit.
   */
  private readonly held = new Map<string, PersistedSession>();
  private saidUp = false;
  /** The sessions of the last run are back in `sessions`: before that, saving would write an empty list over them. */
  private recovered = false;

  constructor(private readonly cfg: DaemonConfig, private readonly spawner: PtySpawner = nodePtySpawner, reader: ResourceReader = systemReader()) {
    this.roots = cfg.roots.map((r) => realPath(path.resolve(r)));
    this.lock = new DataDirLock(cfg.dataDir, cfg.keeper ? process.ppid : undefined);
    this.outbox = new Outbox(() => this.link, path.join(cfg.dataDir, 'outbox.json'), () => this.lock.held);
    this.accounts = new AccountBook({
      nodeId: () => this.nodeId,
      dataDir: cfg.dataDir,
      claudeBin: cfg.claudeBin,
      template: cfg.accountTemplate,
      spawn: (p) => this.spawn(p),
      session: (id) => this.session(id),
      sessions: () => [...this.sessions.values()],
      forget: (id) => { this.forget(id); },
      emit: (s, kind, data, accountId) => this.emit(s, kind, data, accountId),
      send: (m) => this.send(m),
      persist: () => this.persist(),
      shuttingDown: () => this.shuttingDown,
    });
    this.procs = new ProcWatch(path.join(cfg.dataDir, 'procs.json'), {
      running: () => [...this.sessions.values()].filter((s) => s.pty),
      shuttingDown: () => this.shuttingDown,
      mayWrite: () => this.lock.held,
      reaped: (id, info, pids) => this.send({ t: 'event', event: { at: now(), nodeId: this.nodeId, sessionId: info ? id : null, accountId: info?.accountId ?? null, kind: 'session.orphan.reaped', actor: 'system', data: { pids, sessionId: id } } }),
    });
    this.updater = new Updater({
      keeper: cfg.keeper ?? null,
      release: cfg.release ?? null,
      sessions: () => [...this.sessions.values()],
      shuttingDown: () => this.shuttingDown,
      event: (kind, data) => this.emit(null, kind, data),
    });
    this.resources = new ResourceWatch(reader, {
      running: () => [...this.sessions.values()].flatMap((s) => s.place ?? []),
      send: (reading) => this.send({ t: 'resources', reading }),
    }, cfg.memoryLimit);
  }

  private get stateFile() { return path.join(this.cfg.dataDir, 'state.json'); }

  // ================================================================== lifecycle
  async start(): Promise<void> {
    fs.mkdirSync(this.cfg.dataDir, { recursive: true });
    await this.lock.acquire();
    dropTemps(this.cfg.dataDir);
    const st = loadState(this.stateFile);
    this.nodeId = st.nodeId;
    this.accounts.load(st.accounts);
    this.outbox.load();
    this.hooks = await startHookReceiver((id) => this.sessions.get(id), (id, hook) => this.digests.forStart(id, hook));
    this.claudeVersion = await claudeVersion(this.cfg.claudeBin);
    await Promise.all(this.accounts.list().map((a) => this.accounts.refresh(a.id).catch(() => undefined)));
    // Stopped meanwhile: the data dir is no longer ours, and what the last run saved stays for the next start.
    if (this.shuttingDown) { this.hooks.close(); return; }
    // Whatever the last run left behind (it crashed or was SIGKILLed) is ended before anything resumes.
    await this.procs.reapStranded(st.sessions);
    if (this.shuttingDown) { this.hooks.close(); return; }
    // Durability v1 (RFC §4.1): sessions that were running when the daemon stopped are resumed.
    // One session that cannot come back (workdir deleted, claude missing) must not keep the node down.
    for (const ps of st.sessions) {
      if (!RESUMABLE_ROLES.has(ps.info.role) || !this.accounts.has(ps.info.accountId)) continue;
      const wasRunning = ps.info.state !== 'exited';
      const s = this.createSession({ ...ps.info, pid: null, preview: ps.info.preview ?? '' }, currentExtras(ps.extras));
      if (!wasRunning) continue;
      this.resumed.add(s.id);
      if (this.cfg.onTrial) this.held.set(s.id, ps);
      try {
        this.startSession(s);
        this.emit(s, 'session.resumed', { reason: 'node-restart' });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error(`[fleet-node] could not resume session ${s.info.name}: ${error}`);
        s.failed('resume after node restart', error);
      }
    }
    this.recovered = true;
    this.persist();
    this.recoveryTimer = setInterval(() => this.accounts.recover(), 15_000);
    this.procs.start();
    this.resources.start();
    this.link = new HubLink(`${this.cfg.hubUrl.replace(/\/$/, '')}/ws/node`, this.cfg.nodeToken, {
      onOpen: () => this.onHubOpen(),
      onMessage: (m) => { this.onHubMessage(m).catch((e) => console.error('[fleet-node] hub message failed:', e)); },
      onClose: () => { this.digests.unlinked(); this.watched.leaveAll(); },
    }, this.cfg.heartbeatMs);
    this.link.connect();
  }

  /**
   * Graceful stop: stop every process (and what it started) but keep their persisted state "running" so
   * the next start resumes them. Idempotent; never rejects.
   */
  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shuttingDown = true;
    this.shutdownPromise = (async () => {
      if (this.recoveryTimer) clearInterval(this.recoveryTimer);
      this.procs.stop();
      this.resources.stop();
      safely('persist', () => this.flushPersist());
      this.link?.close();
      await Promise.allSettled([...this.sessions.values()].map((s) => s.stop({ replacing: true })));
      for (const t of this.sendTimers.values()) clearTimeout(t);
      this.sendTimers.clear();
      safely('persist', () => this.flushPersist());
      // Every tree was ended by stop(); a session that would not stop stays listed for the next start.
      // Before the last run's leftovers were ended (start), procs.json still says what they are: it stays.
      if (this.recovered) safely('write procs.json', () => this.procs.keepOnly([...this.sessions.values()].filter((s) => s.pty).map((s) => s.id)));
      this.hooks?.close();
      this.lock.release();
    })();
    return this.shutdownPromise;
  }

  /**
   * Last resort (a second signal, or a shutdown that hangs): SIGKILL every session's process group now,
   * synchronously. Persisted state still says "running", so the next start resumes the sessions.
   */
  forceKill(): void {
    this.shuttingDown = true;
    for (const s of this.sessions.values()) {
      const p = s.pty;
      if (!p) continue;
      if (process.platform !== 'win32') { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* not a group */ } }
      p.kill('SIGKILL');
    }
    safely('persist', () => this.flushPersist());
    this.lock.release();
  }

  // ================================================================== hub link
  private onHubOpen(): void {
    this.send(hello({ nodeId: this.nodeId, name: this.cfg.name, version: this.cfg.version, claudeVersion: this.claudeVersion, roots: this.roots, release: this.cfg.release ?? null, keeper: Boolean(this.cfg.keeper) }));
    this.send({ t: 'inventory', accounts: this.accounts.list(), sessions: [...this.sessions.values()].map((s) => s.info) });
    this.outbox.flush();
  }

  private send(m: NodeToHub): void { this.outbox.send(m); }

  private async onHubMessage(m: HubToNode): Promise<void> {
    this.digests.heard(m);
    if (m.t === 'welcome') {
      this.updater.hubRuns(m.release);
      if (!this.saidUp) { this.saidUp = true; this.cfg.keeper?.up(); }
    } else if (m.t === 'rpc') {
      const answer = await rpcAnswer(m.id, () => dispatchRpc(this, m.method as RpcMethod, m.params), () => this.flushSessionUpdates(),
        (e) => console.error(`[fleet-node] flush session updates: ${e instanceof Error ? e.message : e}`));
      this.send(answer);
    } else if (m.t === 'term.sub') {
      const s = this.sessions.get(m.sessionId);
      if (s) this.watched.watch(s);
    } else if (m.t === 'term.unsub') this.watched.leave(m.sessionId);
  }

  // ================================================================== what the hub may call (rpc.ts)
  session(id: string): ManagedSession {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`no session ${id}`);
    return s;
  }

  createAccount(name: string, adoptConfigDir?: string): AccountInfo { return this.accounts.create(name, adoptConfigDir); }
  loginAccount(id: string): Promise<SessionInfo> { return this.accounts.login(id); }
  refreshAccount(id: string): Promise<AccountInfo> { return this.accounts.refresh(id); }
  probeAccount(id: string): Promise<AccountInfo> { return this.accounts.probe(id); }
  removeAccount(id: string): Promise<{ ok: true }> { return this.accounts.remove(id); }
  readWith(id: string, text: string, model?: string): Promise<{ answer: string }> { return this.accounts.read(id, text, model); }

  /** The folder a session would run in (the same rule as a spawn: inside the roots, symlinks resolved). */
  resolveFolder(cwd: string): Promise<string> {
    return resolveCwd(this.roots, cwd);
  }

  update(release: string, drainMs?: number, humanActiveMs?: number): { started: boolean; reason?: string } { return this.updater.request(release, drainMs, humanActiveMs); }

  /**
   * The keeper's canary question (ADR-006): linked to the hub, and every session this start resumed still running, or
   * stopped on purpose (killed, or it exited cleanly by itself, as after /exit). A start that failed counts as down.
   */
  health(): { ok: boolean; detail: string } {
    return canaryHealth(Boolean(this.link?.connected), [...this.resumed].map((id) => {
      const s = this.sessions.get(id);
      return s && { name: s.info.name, running: s.pty !== null, killRequested: s.killRequested, exitCode: s.info.exitCode };
    }));
  }

  /** The keeper committed this daemon's release, or rolled a newer one back to it: say so on the timeline. */
  updateSettled(outcome: { release: string; committed: true; previous: string | null } | { release: string; committed: false; reason: string }): void {
    if (outcome.committed) {
      this.held.clear();
      this.persist();
      this.emit(null, 'node.update.done', { release: outcome.release, from: outcome.previous });
    } else this.emit(null, 'node.update.failed', { release: outcome.release, stage: 'canary', reason: outcome.reason, rolledBackTo: this.cfg.release ?? null });
  }

  workdirs(query: string): { dirs: string[]; items: WorkdirItem[] } {
    const items = listWorkdirItems(this.roots, query);
    return { dirs: items.map((d) => d.path), items };
  }

  // ================================================================== sessions
  private host(): SessionHost {
    return {
      claudeBin: this.cfg.claudeBin,
      dataDir: this.cfg.dataDir,
      spawner: this.spawner,
      hookBaseUrl: () => `http://127.0.0.1:${this.hooks?.port ?? 0}`,
      configDirFor: (id) => this.accounts.must(id).configDir,
      chainStatuslineFor: (id) => this.accounts.statuslineFor(id),
      changed: (s) => this.sessionChanged(s),
      event: (s, kind, data) => this.emit(s, kind, data),
      hubReadsWhole: () => this.digests.answers,
      usage: (s, u) => this.accounts.applyUsage(s.info.accountId, u),
      limit: (s, msg) => this.accounts.markDepleted(s.info.accountId, msg),
      exited: (s) => this.sessionExited(s),
      launch: (x) => resolveLaunch(x, (b) => browserServer(this.cfg.dataDir, b, this.cfg.browser), vaultUrlFor(this.cfg.hubUrl)),
    };
  }

  private createSession(info: SessionInfo, extras?: LaunchExtras): ManagedSession {
    const s = new ManagedSession(this.host(), info, extras ?? {});
    this.sessions.set(info.id, s);
    if (extras) this.extras.set(info.id, extras);
    return s;
  }

  /** Throws (and leaves the session not running) if the process cannot be started. */
  private startSession(s: ManagedSession): void {
    const acc = this.accounts.must(s.info.accountId);
    s.start(fs.existsSync(ownTranscript(s.info, acc.configDir)));
  }

  /** Sessions as profile holders: running, or between the stop and the restart of a handoff. */
  private liveSessions() { return [...this.sessions.values()].map((s) => ({ info: s.info, running: s.pty !== null || s.handingOff })); }

  /** Why this computer may not start one more session with this role now, or null (launch.ts). */
  private noRoom(role: SessionInfo['role']): string | null { return roomRefusal(role, this.sessions.values(), this.cfg.maxSessions, this.resources); }

  /**
   * Its one wait is the folder's lookup (A-14), before every check: two starts at once never both take the last place, the
   * last memory or one browser profile. After it nothing waits (O-12): the session is there as soon as it is judged, so a hub
   * that lost the answer finds it once the link is back, and does not start another for the same task.
   */
  async spawn(p: SpawnParams & { cwdTrusted?: string; sealed?: boolean }): Promise<SessionInfo> {
    // The one wait, before every check: two starts at once must not both find the last place, the last memory or a browser profile free.
    const cwd = p.cwdTrusted ?? await resolveCwd(this.roots, p.cwd);
    if (this.shuttingDown) throw new Error('node is shutting down');
    const acc = this.accounts.must(p.accountId);
    if (p.role === 'worker' || p.role === 'supervisor') {
      if (acc.status === 'needs-login') throw new Error(`account ${acc.name} needs login`);
      const full = this.noRoom(p.role);
      if (full) throw new Error(full);
    }
    const holder = profileHolder(p.browser?.profile, this.liveSessions());
    if (holder) throw new Error(`browser profile ${p.browser?.profile} is in use by session ${holder.name}`);
    const id = crypto.randomUUID();
    const info = newSessionInfo(p, { id, nodeId: this.nodeId, accountId: acc.id, cwd, name: `${path.basename(cwd)}-${id.slice(0, 4)}`, at: now() });
    const extras = launchExtras(p, mcpCommand());
    const s = this.createSession(info, extras);
    try {
      s.start(false);
    } catch (e) {
      // It never ran and the hub never saw it: leave nothing behind.
      this.sessions.delete(id);
      this.extras.delete(id);
      s.dispose();
      fs.rmSync(s.dir, { recursive: true, force: true });
      throw e;
    }
    if (p.prompt) void s.promptWhenReady(p.prompt);
    return s.info;
  }

  forget(id: string): { ok: true } {
    const s = this.session(id);
    if (s.pty) throw new Error('session is still running; kill it first');
    this.watched.leave(id);
    const pending = this.sendTimers.get(id);
    if (pending) { clearTimeout(pending); this.sendTimers.delete(id); }
    this.lastScannedState.delete(id);
    s.dispose();
    this.sessions.delete(id);
    this.extras.delete(id);
    fs.rmSync(s.dir, { recursive: true, force: true });
    this.send({ t: 'session.removed', sessionId: id });
    this.persist();
    return { ok: true };
  }

  /**
   * Starts an exited worker or supervisor session again on its own account, resuming its conversation when its
   * transcript is there. The hub keeps Lysica awake this way (ADR-008). A running session comes back as it is.
   */
  revive(p: RpcParams<'session.revive'>): SessionInfo {
    const s = this.session(p.sessionId);
    if (s.pty) return s.info;
    const acc = this.accounts.must(s.info.accountId);
    const profileHeldBy = profileHolder(s.info.browser?.profile, this.liveSessions())?.name;
    const refused = reviveRefusal({ info: s.info, accountName: acc.name, accountStatus: acc.status, shuttingDown: this.shuttingDown, noRoom: this.noRoom(s.info.role), profileHeldBy });
    if (refused) throw new Error(refused);
    this.relaunch(s, p);
    s.clearLimit();
    try { this.startSession(s); } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      s.failed('revive', error);
      throw new Error(`could not revive ${s.info.name}: ${error}`);
    }
    this.emit(s, 'session.revived', {});
    this.persist();
    return s.info;
  }

  /** What the hub sends now wins over what the session was first started with (charter, token, URL, model); its browser and vault stay. */
  private relaunch(s: ManagedSession, p: RpcParams<'session.revive'>): void {
    if (p.mcp || p.appendSystemPrompt) {
      const kept = this.extras.get(s.id);
      const extras = launchExtras({ ...p, browser: kept?.browser, vault: kept?.vault }, mcpCommand()) ?? {};
      s.relaunchWith(extras);
      this.extras.set(s.id, extras);
    }
    if (p.model !== undefined) s.set({ model: p.model });
  }

  /** Same-node account handoff (RFC §4.6): stop, copy transcript, resume under the target account. */
  async handoff(p: RpcParams<'session.handoff'>): Promise<SessionInfo> {
    const s = this.session(p.sessionId);
    // A second hub (a release) may ask again while the first handoff runs: one at a time.
    if (s.handingOff) throw new Error('a handoff of this session is already under way');
    s.handingOff = true;
    try { return await this.handoffNow(s, p.toAccountId, p); } finally { s.handingOff = false; }
  }

  private async handoffNow(s: ManagedSession, toAccountId: string, p: RpcParams<'session.handoff'>): Promise<SessionInfo> {
    const from = this.accounts.must(s.info.accountId);
    const to = this.accounts.must(toAccountId);
    if (from.id === to.id) throw new Error('session already runs on that account');
    if (to.status === 'needs-login') throw new Error(`account ${to.name} needs login`);
    if (s.info.role !== 'worker' && s.info.role !== 'supervisor') throw new Error('only worker/supervisor sessions can be handed off');
    if (this.shuttingDown) throw new Error('node is shutting down');
    const holder = profileHolder(s.info.browser?.profile, this.liveSessions(), s.id);
    if (holder) throw new Error(`browser profile ${s.info.browser?.profile} is in use by session ${holder.name}`);
    const wasRunning = s.pty !== null;
    await s.stop({ replacing: true });
    // Nothing waits between here and the start, so of several asked for at once each counts the ones before it.
    // A running one is replaced, and Lysica is let through: the owner reaches the fleet through her.
    const full = !wasRunning && s.info.role === 'worker' ? this.noRoom(s.info.role) : null;
    if (full) throw new Error(full);
    // Someone stopped the session while we waited, or the node is going down: do not bring it back.
    // (A session that had already exited may still be handed off: that resumes it on the new account.)
    if (wasRunning && (s.killRequested || s.info.state === 'exited')) throw new Error('the session was stopped during the handoff');
    if (this.shuttingDown) throw new Error('node is shutting down');
    const src = s.info.transcriptPath && fs.existsSync(s.info.transcriptPath) ? s.info.transcriptPath : transcriptPath(from.configDir, s.info.cwd, s.id);
    let copied: string | null;
    try {
      copied = copyTranscript(src, to.configDir, s.info.cwd, s.id);
    } catch (e) {
      // Nothing changed yet: put the session back on its own account rather than leave it stopped.
      const error = e instanceof Error ? e.message : String(e);
      try { s.start(true); } catch (e2) { s.failed('restart after a failed handoff', e2 instanceof Error ? e2.message : String(e2)); }
      throw new Error(`handoff failed: could not copy the conversation to ${to.name}: ${error}`);
    }
    s.clearLimit();
    s.autoTrustOnce = true;
    this.relaunch(s, p);
    s.set({ accountId: to.id, previousAccounts: [...(s.info.previousAccounts ?? []), from.id], transcriptPath: copied, lastMessage: s.info.lastMessage });
    try {
      s.start(copied !== null);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      s.failed('handoff', error);
      throw new Error(`handoff failed: ${error}`);
    }
    this.emit(s, 'session.handoff', { from: from.id, to: to.id, transcriptCopied: copied !== null });
    // On trial: should it die before the commit, the rollback resumes it on its new account, not the one it left.
    if (this.held.has(s.id)) this.held.set(s.id, { info: { ...s.info }, extras: this.extras.get(s.id) });
    return s.info;
  }

  /**
   * Send batched session updates now. Called before every RPC reply so the hub never sees a result
   * (e.g. a prompt accepted) ahead of the state change it implies (busy): read-after-write for callers.
   */
  private flushSessionUpdates(): void {
    flushUpdates(this.sendTimers, (id) => this.sessions.get(id)?.info, (m) => this.send(m));
  }

  private sessionChanged(s: ManagedSession): void {
    if (s.pty && this.lastScannedState.get(s.id) !== s.info.state) { this.lastScannedState.set(s.id, s.info.state); this.procs.schedule(); }
    if (!this.sendTimers.has(s.id)) {
      this.sendTimers.set(s.id, setTimeout(() => {
        this.sendTimers.delete(s.id);
        if (this.sessions.get(s.id) === s) this.send({ t: 'session', session: s.info });
      }, 40));
    }
    if (s.info.role === 'login' && s.info.state === 'idle') void this.accounts.finishLogin(s);
    this.persist();
  }

  private sessionExited(s: ManagedSession): void {
    if (s.info.role === 'login') void this.accounts.refresh(s.info.accountId).catch(() => undefined);
    if ((s.info.role === 'login' || s.info.role === 'probe') && !this.shuttingDown) {
      setTimeout(() => { if (this.sessions.get(s.id) === s && !s.pty) { try { this.forget(s.id); } catch { /* already gone */ } } }, 4000);
    }
  }

  private emit(s: ManagedSession | null, kind: string, data: Record<string, unknown>, accountId?: string): void {
    this.send({ t: 'event', event: { at: now(), nodeId: this.nodeId, sessionId: s?.id ?? null, accountId: accountId ?? s?.info.accountId ?? null, kind, actor: 'system', data } });
  }

  // ================================================================== persistence
  private persist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => { this.persistTimer = null; this.flushPersist(); }, 200);
  }

  private flushPersist(): void {
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null; }
    // Only the daemon holding the data dir lock writes: one that lost the race (or failed to start) has
    // an empty in-memory state and would wipe the real one.
    if (!this.lock.held) return;
    this.outbox.save();
    if (!this.recovered) return;
    // A session on trial whose own process died is saved as the trial found it (saved.ts): the rollback resumes it.
    const sessions = savedSessions(this.sessions.values(), this.held, this.extras);
    saveState(this.stateFile, { nodeId: this.nodeId, accounts: this.accounts.list(), sessions });
  }
}
