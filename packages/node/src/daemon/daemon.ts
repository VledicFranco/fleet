// The node daemon (RFC §4.1): it owns this computer's accounts and sessions and answers the hub. This is where the parts are wired: the data dir
// and its lock, the hook receiver, the hub link, the sessions (spawn, forget, resume after a restart; a revive and a handoff in restart.ts; a
// session's own git worktree in worktrees.ts), the accounts (account-book.ts), leftover-process cleanup (reaper.ts), the RPCs (rpc.ts),
// updating itself through its keeper (update.ts, ADR-006), and a graceful or forced stop.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AccountInfo, HubToNode, NodeToHub, RpcMethod, RpcParams, SessionInfo, SessionWorktree, SpawnParams, WorkdirItem, WorktreeFate } from '@fleet/protocol';
import { nodePtySpawner, type PtySpawner } from '@fleet/terminal';
import { claudeVersion } from '@fleet/claude';
import { startHookReceiver, type HookReceiver } from '../hooks/index.ts';
import { hello, HubLink, Outbox } from '../link/index.ts';
import { SessionBrowsers } from '../browser/index.ts';
import { PresenceWatch } from '../presence/index.ts';
import { ResourceWatch, systemReader, type ResourceReader } from '../resources/index.ts';
import { canaryHealth, dropPictures, ManagedSession, RESTARTED, type LaunchExtras, type SessionHost } from '../session/index.ts';
import { type OwnSpawn, launchExtras, newSessionInfo, ownProfile, profileHolder, resolveLaunch, roomRefusal, spawnRefusal, vaultUrlFor, workerBegun } from './launch.ts';
import type { DaemonConfig } from './config.ts';
import { conversationsOf, goOn, startAgain } from './conversation.ts';
import { DataDirLock, loadState, saveState, type PersistedSession } from '../store/index.ts';
import { listWorkdirItems, realPath, resolveCwd, worktreeRefusal, worktreeRepository } from '../workdirs/index.ts';
import { dropTemps, now, removeFiles, safely } from '../util.ts';
import { AccountBook } from './account-book.ts';
import { DigestDesk } from './digest.ts';
import { currentExtras, mcpCommand } from './extras.ts';
import { ProcWatch } from './reaper.ts';
import { Restarts } from './restart.ts';
import { cutOfLastRun, RESUMABLE_ROLES, savedSessions, stillToType, takenUp } from './saved.ts';
import { dispatchRpc, flushUpdates, rpcAnswer, type RpcTarget } from './rpc.ts';
import { Updater } from './update.ts';
import { WatchedTerminals } from './watched.ts';
import { WordsLine } from './words.ts';
import { claudeRuns, Worktrees } from './worktrees.ts';

export class Daemon implements RpcTarget {
  nodeId = '';
  claudeVersion: string | null = null;
  /** Why this computer cannot make a session's own git worktree (N-7), or null: asked once at the start, said in the hello. */
  worktreesRefusal: string | null = null;
  readonly roots: string[];
  readonly sessions = new Map<string, ManagedSession>();
  readonly accounts: AccountBook;
  private readonly extras = new Map<string, LaunchExtras>();
  /** Fleet's own routine checks (ADR-043): what such a session does is on no timeline. */
  private readonly quiet = new WeakSet<ManagedSession>();
  private readonly lock: DataDirLock;
  private readonly procs: ProcWatch;
  private hooks: HookReceiver | null = null;
  private link: HubLink | null = null;
  private readonly outbox: Outbox;
  private readonly watched = new WatchedTerminals((frame) => this.link?.sendBinary(frame));
  readonly browsers: SessionBrowsers;
  private readonly sendTimers = new Map<string, NodeJS.Timeout>();
  private readonly lastScannedState = new Map<string, string>();
  private persistTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | null = null;
  private readonly updater: Updater;
  /** Sessions' own git worktrees (N-7): spawns under way, and what becomes of one when its session is removed. */
  private readonly worktrees: Worktrees;
  /** What each session takes, told to the hub, and the owner's limit on their memory together (O-12). */
  readonly resources: ResourceWatch;
  private readonly presence: PresenceWatch; // the owner's programs and short memory, by the same readings (E-11)
  /** What Lysica is told as her conversation starts (A-17). The hub must know of her session before it is asked. */
  private readonly digests = new DigestDesk({ role: (id) => this.sessions.get(id)?.info.role, send: (ask) => { this.flushSessionUpdates(); this.send(ask); } });
  private readonly words = new WordsLine({ version: () => this.claudeVersion, send: (m) => this.send(m), sessions: () => this.sessions.values() });
  /** The sessions this start resumed: a new release must have every one running (its canary, ADR-006). */
  private readonly resumed = new Set<string>();
  /** On trial (cfg.onTrial): the saved record of each resumed session (renewed by a handoff), written back for one whose process dies before the commit. */
  private readonly held = new Map<string, PersistedSession>();
  /** A session started again: a revive, or a handoff to another account (restart.ts). */
  private readonly restarts = new Restarts({
    account: (id) => this.accounts.must(id),
    asked: (id) => this.accounts.asked(id),
    liveSessions: () => this.liveSessions(),
    noRoom: (role) => this.noRoom(role),
    shuttingDown: () => this.shuttingDown,
    extras: this.extras,
    sessions: () => this.sessions.values(),
    start: (s, trusted) => this.startSession(s, trusted),
    emit: (s, kind, data) => this.emit(s, kind, data),
    persist: () => this.persist(),
    // On trial: should it die before the commit, the rollback resumes it on its new account, not the one it left.
    handedOff: (s) => { if (this.held.has(s.id)) this.held.set(s.id, { info: { ...s.info }, extras: this.extras.get(s.id) }); },
  });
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
    }, process.platform, cfg.usageCheckMs);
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
      starting: () => this.worktrees.names(),
      removing: () => this.worktrees.removals(),
      browserHeld: (id) => this.browsers.held(id),
      shuttingDown: () => this.shuttingDown,
      event: (kind, data) => this.emit(null, kind, data),
    });
    this.worktrees = new Worktrees({
      roots: this.roots,
      file: path.join(cfg.dataDir, 'removing.json'),
      mayWrite: () => this.lock.held,
      sessions: () => [...this.sessions.values()].map((s) => s.info),
      claudeRuns,
      said: (s, fate) => this.send({ t: 'event', event: { at: now(), nodeId: this.nodeId, sessionId: s.id, accountId: s.accountId, kind: 'session.worktree', actor: 'system', data: fate } }),
      saveEvents: () => this.outbox.save(),
    });
    // The browsers the sessions work in (ADR-040): found, shown to the hub, held by the owner, read as text.
    this.browsers = new SessionBrowsers(cfg, { sessions: () => this.liveSessions(), browsing: (id, browsing) => this.sessions.get(id)?.set({ browsing }), send: (m) => this.send(m), link: () => this.link });
    this.presence = new PresenceWatch(cfg.dataDir, (m) => this.send(m));
    this.resources = new ResourceWatch(reader, { running: () => [...this.sessions.values()].flatMap((s) => s.place ?? []),
      send: (reading) => this.send({ t: 'resources', reading }), beside: this.presence }, cfg.memoryLimit);
  }

  private get stateFile() { return path.join(this.cfg.dataDir, 'state.json'); }

  // ================================================================== lifecycle
  async start(): Promise<void> {
    fs.mkdirSync(this.cfg.dataDir, { recursive: true });
    await this.lock.acquire();
    dropTemps(this.cfg.dataDir);
    const st = loadState(this.stateFile);
    dropPictures(path.join(this.cfg.dataDir, 'sessions'), new Set(st.sessions.map((s) => s.info.id)));
    this.nodeId = st.nodeId;
    this.accounts.load(st.accounts);
    this.outbox.load();
    this.worktrees.load();
    this.hooks = await startHookReceiver((id) => this.sessions.get(id), (id, hook) => this.digests.forStart(id, hook), (id) => this.browsers.free(id));
    [this.claudeVersion, this.worktreesRefusal] = await Promise.all([claudeVersion(this.cfg.claudeBin), worktreeRefusal()]);
    await Promise.all(this.accounts.list().map((a) => this.accounts.refresh(a.id).catch(() => undefined)));
    // Stopped meanwhile: the data dir is no longer ours, and what the last run saved stays for the next start.
    if (this.shuttingDown) { this.hooks.close(); return; }
    // Whatever the last run left behind (it crashed or was SIGKILLed) is ended before anything resumes.
    await this.procs.reapStranded(st.sessions);
    if (this.shuttingDown) { this.hooks.close(); return; }
    // Durability v1 (RFC §4.1): sessions that were running when the daemon stopped are resumed.
    // One session that cannot come back (workdir deleted, claude missing) must not keep the node down.
    // All are there before the first is started: which conversation one goes on in depends on the others' (conversation.ts).
    const last = st.sessions.filter((ps) => RESUMABLE_ROLES.has(ps.info.role) && this.accounts.has(ps.info.accountId));
    const back = last.map((ps) => [ps, this.createSession(takenUp(ps.info), currentExtras(ps.extras), ps)] as const);
    for (const [ps, s] of back) {
      if (stillToType(ps.info)) this.emit(s, 'session.initial-prompt.skipped', { reason: RESTARTED });
      if (ps.info.state === 'exited') continue;
      this.resumed.add(s.id);
      if (this.cfg.onTrial) this.held.set(s.id, ps);
      try {
        const kept = this.startSession(s);
        this.emit(s, 'session.resumed', { reason: 'node-restart', ...cutOfLastRun(ps, kept) });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error(`[fleet-node] could not resume session ${s.info.name}: ${error}`);
        s.failed('resume after node restart', error);
      }
    }
    this.recovered = true;
    this.persist();
    this.accounts.start();
    this.procs.start();
    this.resources.start();
    this.browsers.start();
    this.link = new HubLink(`${this.cfg.hubUrl.replace(/\/$/, '')}/ws/node`, this.cfg.nodeToken, {
      onOpen: () => this.onHubOpen(),
      onWelcome: () => this.onWelcome(),
      onMessage: (m) => { this.onHubMessage(m).catch((e) => console.error('[fleet-node] hub message failed:', e)); },
      onClose: () => { this.digests.unlinked(); this.watched.leaveAll(); this.browsers.leaveAll(); },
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
      this.accounts.stop();
      this.procs.stop();
      this.resources.stop();
      this.browsers.stop();
      safely('persist', () => this.flushPersist());
      this.link?.close();
      await Promise.allSettled([this.worktrees.end(), this.accounts.endChecks(), ...[...this.sessions.values()].map((s) => s.stop({ replacing: true }))]);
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
   * synchronously. Persisted state still says "running", so the next start resumes the sessions. On Windows nothing is killed
   * here: each console closes with this process, and Windows ends what runs in it.
   */
  forceKill(): void {
    this.shuttingDown = true;
    void this.accounts.endChecks(true);
    void this.worktrees.end();
    for (const s of this.sessions.values()) {
      const p = s.pty;
      if (!p || process.platform === 'win32') continue;
      try { process.kill(-p.pid, 'SIGKILL'); } catch { /* not a group */ }
      p.kill('SIGKILL');
    }
    safely('persist', () => this.flushPersist());
    this.lock.release();
  }

  // ================================================================== hub link
  private onHubOpen(): void {
    this.send(hello({ nodeId: this.nodeId, name: this.cfg.name, version: this.cfg.version, claudeVersion: this.claudeVersion, roots: this.roots, release: this.cfg.release ?? null, keeper: Boolean(this.cfg.keeper), worktreesRefusal: this.worktreesRefusal }));
  }

  /** The events that waited go right behind the inventory: from then on the hub takes what it knows of a session for all there is. */
  private onWelcome(): void {
    this.send({ t: 'inventory', accounts: this.accounts.list(), sessions: [...this.sessions.values()].map((s) => s.info), starting: this.worktrees.spawnIds() });
    this.outbox.flush();
    this.presence.say();
  }

  private send(m: NodeToHub): void { this.outbox.send(m); }

  private async onHubMessage(m: HubToNode): Promise<void> {
    for (const part of [this.digests, this.words]) part.heard(m);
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
    else this.browsers.heard(m);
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

  /** The main checkout of the repository a worktree from `cwd` (resolved) would be made in, or why none can be (N-7); `given`: as the hub wrote it. */
  async repositoryOf(cwd: string, given?: string): Promise<string> {
    return (await worktreeRepository(this.roots, cwd, undefined, given)).main;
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
      loginFor: (id) => { const { name, email } = this.accounts.must(id); return { account: name, email: email ?? null }; },
      changed: (s) => this.sessionChanged(s),
      event: (s, kind, data) => this.emit(s, kind, data),
      hubReadsWhole: () => this.digests.answers,
      usage: (s, u) => this.accounts.applyUsage(s.info.accountId, u),
      limit: (s, msg) => this.accounts.markDepleted(s.info.accountId, msg),
      exited: (s) => this.sessionExited(s),
      again: (s, why) => !this.shuttingDown && startAgain(s, why, () => this.accounts.must(s.info.accountId).configDir, this.sessions.values()),
      launch: (x, s) => resolveLaunch(this.browsers.starts(s.info, x, (patch) => s.set(patch)), (b) => this.browsers.server(s.id, b), vaultUrlFor(this.cfg.hubUrl), x.browser !== undefined, (why) => { console.error(`[fleet-node] session ${s.info.name} starts without a browser: ${why}`); s.set({ browser: null, browsing: null }); }), // the browser nobody asked for could not be made ready: it starts without one, and says so
      browserHeld: (s) => this.browsers.held(s.id), words: this.words,
    };
  }

  private createSession(info: SessionInfo, extras?: LaunchExtras, was?: PersistedSession): ManagedSession {
    const s = new ManagedSession(this.host(), info, extras ?? {}, was?.pastLimits, was && conversationsOf(was, this.accounts.must(info.accountId).configDir), was?.login);
    this.sessions.set(info.id, s);
    if (extras) this.extras.set(info.id, extras);
    return s;
  }

  /** Throws (and leaves the session not running) if the process cannot be started. Gives whether its conversation was there to be resumed. */
  private startSession(s: ManagedSession, trusted = false): boolean {
    const kept = goOn(s, this.accounts.must(s.info.accountId).configDir, this.sessions.values());
    s.start(kept, trusted);
    return kept;
  }

  /** Sessions as profile holders: running, or between the stop and the restart of a handoff. */
  private liveSessions() { return [...this.sessions.values()].map((s) => ({ info: s.info, running: s.pty !== null || s.handingOff })); }

  /** Why this computer may not start one more session with this role now, or null (launch.ts). */
  private noRoom(role: SessionInfo['role']): string | null { return roomRefusal(role, this.sessions.values(), this.cfg.maxSessions, this.resources); }

  /** Throws why this spawn may not start in `cwd` now (launch.ts spawnRefusal). */
  private refuseSpawn(p: SpawnParams, cwd: string): void {
    const holder = profileHolder(ownProfile(p.browser), this.liveSessions());
    const refused = spawnRefusal(p, { account: this.accounts.get(p.accountId) ?? null, shuttingDown: this.shuttingDown, noRoom: this.noRoom(p.role), profileHeldBy: holder?.name, settling: this.worktrees.settlingAt(cwd), joinRefused: this.browsers.joinRefusal(p.browser?.join), joinTouched: this.browsers.ownerTouched(p.browser?.join) });
    if (refused) throw new Error(refused);
  }

  /**
   * Its one wait is the folder's lookup (A-14), before every check: two starts at once never both take the last place, the
   * last memory or one browser profile. After it nothing waits (O-12): the session is there as soon as it is judged, so a hub
   * that lost the answer finds it once the link is back, and does not start another for the same task. One that asked again
   * while the first start still looked its folder up gets the worker of whichever begins first. A worktree (N-7) is
   * git's work, after the first check: every check is made again after it, and from then on nothing waits.
   */
  async spawn(p: OwnSpawn): Promise<SessionInfo> {
    // The one wait, before every check: two starts at once must not both find the last place, the last memory or a browser profile free.
    const asked = p.cwdTrusted ?? await resolveCwd(this.roots, p.cwd);
    const begun = workerBegun(p, asked, this.sessions.values());
    if (begun) return begun;
    this.refuseSpawn(p, asked);
    const id = crypto.randomUUID();
    if (!p.worktree) return this.begin(p, id, asked, asked);
    return this.worktrees.make(p, asked, id, (tree) => { this.refuseSpawn(p, tree.cwd); return this.begin(p, id, asked, tree.cwd, tree.info); });
  }

  /** Starts a session judged free to start, at once; if its claude cannot start, throws and leaves nothing behind. */
  private begin(p: OwnSpawn, id: string, asked: string, cwd: string, worktree?: SessionWorktree): SessionInfo {
    const info = newSessionInfo(p, { id, nodeId: this.nodeId, accountId: p.accountId, cwd, name: `${path.basename(asked)}-${id.slice(0, 4)}`, at: now(), worktree });
    const s = this.createSession(info, launchExtras(p, mcpCommand()));
    if (p.quiet) this.quiet.add(s);
    try {
      s.start(false);
    } catch (e) {
      // It never ran and the hub never saw it: leave nothing behind. Why it did not start is the answer, whatever becomes of its files.
      this.sessions.delete(id);
      this.extras.delete(id);
      s.dispose();
      safely('removing the files of a session that did not start', () => fs.rmSync(s.dir, { recursive: true, force: true }));
      throw e;
    }
    if (RESUMABLE_ROLES.has(p.role)) this.accounts.began(s);
    if (p.prompt) void s.promptWhenReady(p.prompt, p.by === 'supervisor', this.cfg.firstPromptMs);
    return s.info;
  }

  /**
   * Removes an exited session: its files first, so that one whose files are held stays as it is, to be removed again. What becomes of its own worktree
   * (N-7, ADR-025) is decided once its record is gone, `worktree` resolving then (it never rejects), and git removes one that may go after that.
   */
  forget(id: string): { ok: true; worktree?: Promise<WorktreeFate> } {
    const s = this.session(id);
    if (s.pty || (s.handingOff && s.info.state !== 'exited')) throw new Error('session is still running; kill it first'); // (between the two claudes of a handoff too)
    removeFiles(s.dir);
    this.watched.leave(id);
    this.browsers.forget(id);
    clearTimeout(this.sendTimers.get(id));
    this.sendTimers.delete(id);
    this.lastScannedState.delete(id);
    s.dispose();
    this.sessions.delete(id);
    this.extras.delete(id);
    const worktree = this.worktrees.settle(s.info);
    this.send({ t: 'session.removed', sessionId: id });
    this.persist();
    return worktree ? { ok: true, worktree } : { ok: true };
  }

  /** An exited worker or supervisor started again on its own account (ADR-008); a running one comes back as it is (restart.ts). */
  async revive(p: RpcParams<'session.revive'>): Promise<SessionInfo> { return this.restarts.revive(this.session(p.sessionId), p); }

  /** Same-node account handoff (RFC §4.6, restart.ts). Async, so that an unknown session is a rejection, as before. */
  async handoff(p: RpcParams<'session.handoff'>): Promise<SessionInfo> { return this.restarts.handoff(this.session(p.sessionId), p); }

  /**
   * Send batched session updates now. Called before every RPC reply so the hub never sees a result
   * (e.g. a prompt accepted) ahead of the state change it implies (busy): read-after-write for callers.
   */
  private flushSessionUpdates(): void {
    flushUpdates(this.sendTimers, (id) => this.sessions.get(id)?.info, (m) => this.send(m));
  }

  private sessionChanged(s: ManagedSession): void {
    this.worktrees.seen(s.info);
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
    this.browsers.ended(s.id);
    if (s.info.role === 'login') void this.accounts.refresh(s.info.accountId).catch(() => undefined);
    if (s.info.role !== 'login' && s.info.role !== 'probe') return;
    const go = () => { if (!this.shuttingDown && this.sessions.get(s.id) === s && !s.pty) try { this.forget(s.id); } catch { setTimeout(go, 60000).unref(); } };
    setTimeout(go, 4000).unref(); // again every minute while its files are held: nobody else can remove a reader's (rpc.ts)
  }

  private emit(s: ManagedSession | null, kind: string, data: Record<string, unknown>, accountId?: string): void {
    if (s && this.quiet.has(s)) return;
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
