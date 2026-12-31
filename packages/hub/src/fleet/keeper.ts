// The keeper of Lysica (ADR-008): she is the fleet's one supervisor and is always awake. Whenever nodes, accounts or
// sessions change (and every few seconds, for timers), it asks lysica/keep.ts what to do and does it: revive her
// session, move it to an account with headroom, start her, retire a duplicate, or answer the folder question for a
// folder the owner already let her into. Once she runs as she should, it tells her what became of Fleet's releases
// (teller.ts). Failures back off (5 s doubling, at most 5 minutes) and are shown to the owner;
// every act is audited as the system. It never gives up her conversation by itself: a session that keeps failing is
// retried after the back-off, and the owner decides whether to start her afresh (startFresh).
import { createHash } from 'node:crypto';
import type { Persona, SessionInfo } from '@fleet/protocol';
import { LYSICA_NAME, type Superseded, addToList, handoffRefusal, isLysica, keepBackoffMs, letIn, lysicaCharter, maybeLysica, planKeep, readLaunched, readList, readSuperseded, retiredRunning, staleLaunch, startsTooFast, supersedable, type KeepPlan } from '../lysica/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub, Relaunch } from './hub.ts';
import { NewsTeller } from './teller.ts';

/** The owner's earlier "let her in" answers, as a JSON list of camp keys (lysica/keep.ts campKey). */
export const LYSICA_TRUSTED = 'lysica.trusted';
/** The owner's "put her to sleep" switch ('true' while on): the keeper keeps none running until the owner wakes her. */
export const LYSICA_ASLEEP = 'lysica.asleep';
/** Her sessions no longer used (a JSON list of ids): retired duplicates, the owner's "start afresh", a node without
 *  session.revive. They stay on their computers and in the list; the keeper never revives them. Grows by one id per
 *  such event, never pruned. */
export const LYSICA_RETIRED = 'lysica.retired';
/** Her session as the keeper last saw it running ({id, nodeId} JSON): survives a hub restart, when sessions on a
 *  computer that is away are not known yet. */
export const LYSICA_CURRENT = 'lysica.current';
/** Sessions a start superseded on a computer that had not reported yet ({id, nodeId} JSON list): decided once it has. */
export const LYSICA_SUPERSEDING = 'lysica.superseding';
/** What her session was last launched with by this hub ({id, fp} JSON; fp hashes charter, MCP server and model). */
export const LYSICA_LAUNCHED = 'lysica.launched';

/**
 * Her sessions the keeper has replaced: retired, or superseded by a start and waiting for their computer to report. It
 * counts them as gone and stops any of them still running once its computer has reported.
 */
export function replacedSessions(hub: Pick<Hub, 'db'>): Set<string> {
  return new Set([...readList(hub.db.setting(LYSICA_RETIRED)), ...readSuperseded(hub.db.setting(LYSICA_SUPERSEDING)).map((x) => x.id)]);
}

export interface KeeperOptions {
  /** The API token her `fleet` MCP server uses (she acts as the supervisor). */
  apiToken: string;
  /** Her model (FLEET_LYSICA_MODEL); Claude Code's default when unset. */
  model?: string;
  /** What the owner's persona file sets now (V-10); the built-in persona when absent. */
  persona?: () => Persona;
  /** Off only for test fleets that do not want her (FLEET_LYSICA_KEEP=off). */
  enabled: boolean;
  strandedGraceMs?: number;
  bootGraceMs?: number;
  tickMs?: number;
  /** How long she must sit idle with an older launch before she is restarted for the current one (default: the hub's
   *  typing window, FLEET_HUMAN_ACTIVE_MS). */
  refreshQuietMs?: number;
}

export interface KeeperStatus {
  enabled: boolean;
  /** awake: she is running; waking: the keeper is starting her now; waiting: she cannot be started yet (reason);
   *  asleep: the owner put her to sleep. */
  state: 'awake' | 'waking' | 'waiting' | 'asleep';
  reason: string | null;
  lastError: string | null;
  nextTryAt: string | null;
}

/** What she is started, revived or handed off with. */
interface Launch extends Relaunch { appendSystemPrompt: string; mcp: { hubUrl: string; apiToken: string }; model: string | null }

/** How long she must stay up before the keeper forgets earlier failures and starts. */
const STABLE_MS = 60_000;
/** A restart for the current charter that has not brought her back by then no longer holds prompts back. */
const REFRESH_MAX_MS = 180_000;
const refreshing = (name: string) => `${name} is restarting to take her current charter; send it again in a moment`;

export class LysicaKeeper {
  private timer: NodeJS.Timeout | null = null;
  private soon: NodeJS.Timeout | null = null;
  private inflight: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private nextTryAt = 0;
  private lastError: string | null = null;
  private reason: string | null = null;
  private state: KeeperStatus['state'] = 'waiting';
  /** When the keeper started or revived her (any session): a crash loop backs off instead of spinning. */
  private starts: number[] = [];
  /** Retired sessions whose stop failed: each is retried after its own back-off, reported once per try. */
  private readonly stopFailures = new Map<string, { n: number; nextAt: number; link: string | null }>();
  /** What the step under way is doing, for the failure's wording. */
  private acting: 'wake' | 'stop' = 'wake';
  /**
   * Sessions the keeper started, revived or moved in a base camp the owner had already let her into: only for these does it
   * answer the folder question, once. A session the owner is answering right now is never answered twice.
   */
  private readonly mayTrust = new Set<string>();
  /** Since when her session has sat idle with an older launch (the restart waits for a quiet moment). */
  private staleSince: { id: string; at: number } | null = null;
  /** Her session being restarted for the current launch: prompts to it are refused (409) until she is back. */
  private refreshing: { id: string; at: number } | null = null;
  private readonly teller: NewsTeller;
  private readonly onChange = () => this.poke();
  /** Her remembered session was removed from the list: nothing to wait for any more. */
  private readonly onRemoved = (id: string) => { if (this.current()?.id === id) this.hub.db.setSetting(LYSICA_CURRENT, 'null'); };

  constructor(private readonly hub: Hub, private readonly o: KeeperOptions) {
    this.teller = new NewsTeller(hub);
    // Her session keeps its own name (LYSICA_NAME). A name is said of what failed, too: not known, it is hers built in, never one more failure.
    hub.commander = () => { try { return o.persona?.().name ?? LYSICA_NAME; } catch { return LYSICA_NAME; } };
    // Every handoff of Lysica (a rotation, the owner's, the keeper's move) brings what she is started with now.
    hub.relaunchFor = (s) => (isLysica(s) ? this.launch() : {});
    // ...recorded as what she runs with once that handoff succeeded (a refused one leaves her as she was).
    hub.relaunched = (s, launch) => { if (isLysica(s)) this.recordLaunch(s.id, launch); };
    // A prompt to her while she restarts for her charter would be lost: the owner is told to send it again.
    // Read live, not at the keeper's next step: once she is idle with the current launch she takes prompts again.
    hub.submitRefusal = (s) => {
      if (this.refreshing?.id !== s.id) return null;
      if ((s.state === 'idle' && this.launchedNow(s.id)) || Date.now() - this.refreshing.at > REFRESH_MAX_MS) { this.refreshing = null; return null; }
      return refreshing(hub.commander());
    };
    // ...and none of her that the keeper would undo at once (asleep, retired), whoever asks for it.
    hub.handoffRefusal = (s) => handoffRefusal(s, { asleep: hub.db.setting(LYSICA_ASLEEP) === 'true', retired: readList(hub.db.setting(LYSICA_RETIRED)), name: hub.commander() });
  }

  start(): void {
    if (!this.o.enabled || this.timer) return;
    this.hub.bus.on('changed', this.onChange);
    this.hub.bus.on('session.removed', this.onRemoved);
    this.timer = setInterval(() => void this.step(), this.o.tickMs ?? 5_000);
    this.timer.unref?.();
    this.poke();
  }

  stop(): void {
    this.hub.bus.off('changed', this.onChange);
    this.hub.bus.off('session.removed', this.onRemoved);
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.timer = this.soon = null;
  }

  status(): KeeperStatus {
    return {
      enabled: this.o.enabled, state: this.state, reason: this.reason, lastError: this.lastError,
      nextTryAt: this.nextTryAt > Date.now() ? new Date(this.nextTryAt).toISOString() : null,
    };
  }

  /** The owner asked for her now: forget the back-off and earlier starts, and try at once. */
  async wakeNow(): Promise<KeeperStatus> {
    this.failures = 0;
    this.nextTryAt = 0;
    this.starts = [];
    return this.settle();
  }

  /**
   * The owner's "start her afresh": her current sessions are retired (stopped if running, kept on disk and in the list)
   * and a new Lysica starts, with a new conversation. For when her conversation itself is what keeps failing.
   */
  async startFresh(): Promise<KeeperStatus> {
    // A computer that has not reported may hold a session of hers the hub cannot retire yet; it would come back later.
    if (!this.allReported()) throw new Error('wait until every online computer has reported its sessions');
    const ids = [...this.hub.sessions.values()].filter(isLysica).map((s) => s.id);
    // Her session on a computer that is away (known only from before a hub restart) is retired too.
    const cur = this.current();
    // And those still waiting for their computer's report (after a hub restart the hub does not list them).
    const waiting = this.superseding().map((x) => x.id);
    // And one that may be hers and cannot be read (Hub.unread): stopped once it can.
    const unread = this.hub.unread.all().filter(maybeLysica).map((s) => s.id);
    this.retire([...ids, ...(cur ? [cur.id] : []), ...waiting, ...unread]);
    if (waiting.length) this.hub.db.setSetting(LYSICA_SUPERSEDING, '[]');
    return this.wakeNow();
  }

  private current(): { id: string; nodeId: string } | null {
    try {
      const v = JSON.parse(this.hub.db.setting(LYSICA_CURRENT) ?? 'null') as { id?: unknown; nodeId?: unknown } | null;
      return v && typeof v.id === 'string' && typeof v.nodeId === 'string' ? { id: v.id, nodeId: v.nodeId } : null;
    } catch { return null; }
  }

  /** Her running session, remembered so a hub restart still knows where she is. */
  private remember(s: SessionInfo): void {
    const cur = this.current();
    if (cur?.id !== s.id || cur.nodeId !== s.nodeId) this.hub.db.setSetting(LYSICA_CURRENT, JSON.stringify({ id: s.id, nodeId: s.nodeId }));
  }

  /** Every online computer has reported its sessions, so the hub knows all of hers that can run. */
  allReported(): boolean {
    return [...this.hub.nodes.values()].every((n) => !n.online || this.hub.reported.has(n.id));
  }

  /** Retire superseded sessions that are done, leave the ones reported running to the duplicate rule, and keep the
   *  undecided ones (computer not reported yet) in lysica.superseding ({id, nodeId} JSON list). */
  private supersede(items: Superseded[], typing = this.typing()): void {
    const hub = this.hub;
    const { retire, pending } = supersedable(items, [...hub.sessions.values()], [...hub.nodes.values()], hub.reported, typing);
    this.retire(retire.map((x) => x.id));
    const decided = new Set(items.map((x) => x.id));
    const before = this.superseding();
    const after = [...before.filter((x) => !decided.has(x.id)), ...pending];
    if (JSON.stringify(after) !== JSON.stringify(before)) hub.db.setSetting(LYSICA_SUPERSEDING, JSON.stringify(after));
  }

  /** Sessions a human is typing into now. Read once per step, so a decision and the plan after it agree. */
  private typing(): Set<string> {
    return new Set([...this.hub.sessions.keys()].filter((id) => this.hub.humanIsActive(id)));
  }

  private superseding(): Superseded[] { return readSuperseded(this.hub.db.setting(LYSICA_SUPERSEDING)); }

  /** List these as retired. Never pruned against the hub's sessions: after a hub restart those are only what nodes have
   *  reported so far, and a retired session on a computer still away must stay retired (an id is a few bytes). */
  private retire(ids: string[]): void {
    if (ids.length) this.hub.db.setSetting(LYSICA_RETIRED, addToList(this.hub.db.setting(LYSICA_RETIRED), ...ids));
  }

  /** Finish the step under way (a start can take a minute), then take one more now; the status after it. */
  async settle(): Promise<KeeperStatus> {
    if (this.inflight) await this.inflight;
    await this.step(true);
    return this.status();
  }

  private poke(): void {
    if (this.soon) return;
    this.soon = setTimeout(() => { this.soon = null; void this.step(); }, 250);
    this.soon.unref?.();
  }

  private async step(force = false): Promise<void> {
    if (!this.o.enabled && !force) return;
    // A hub handing its nodes over to a newer release (ADR-006) leaves Lysica to that hub: it shares the database, and
    // two keepers acting at once could each start her.
    if (this.hub.handingOver) return;
    if (this.inflight) { this.again = true; return this.inflight; }
    if (!force && Date.now() < this.nextTryAt) return;
    const run = this.run();
    this.inflight = run;
    try { await run; } finally {
      this.inflight = null;
      if (this.again) { this.again = false; this.poke(); }
    }
  }

  private async run(): Promise<void> {
    try {
      const hub = this.hub;
      const now = Date.now();
      // Sessions a start superseded on a computer that had not reported are decided now that it may have.
      const typing = this.typing();
      const undecided = this.superseding();
      if (undecided.length) this.supersede(undecided, typing);
      // Retired sessions still running are stopped first; the plan never counts them, so a fresh start happens in this
      // same step (the owner's "start her afresh" answers with the new session).
      const retired = readList(hub.db.setting(LYSICA_RETIRED));
      // A stop that fails is reported and does not block her: the plan ignores retired sessions anyway.
      const lingering = retiredRunning([...hub.sessions.values()], [...hub.nodes.values()], retired, hub.reported);
      for (const id of this.stopFailures.keys()) if (!lingering.some((s) => s.id === id)) this.stopFailures.delete(id);
      for (const s of lingering) {
        const held = this.stopFailures.get(s.id);
        // Its own back-off (a node that stopped answering does not stall every step), forgotten when the node reconnects.
        const link = hub.nodes.get(s.nodeId)?.connectedAt ?? null;
        if (held && held.link === link && now < held.nextAt) continue;
        try {
          await hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id }, 10_000); // short: it must not hold her start up
          this.stopFailures.delete(s.id);
          hub.audit('system', 'lysica.retire', refs(s), { reason: 'retired' });
        } catch (e) {
          const n = (held?.n ?? 0) + 1;
          this.stopFailures.set(s.id, { n, nextAt: Date.now() + keepBackoffMs(n), link });
          hub.event({ kind: 'lysica.stop.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error: e instanceof Error ? e.message : String(e) } });
        }
      }
      // A report that arrived during the stops is judged before the plan sees it.
      // Who is typing is read again (the stops took time): someone who started typing meanwhile is not overruled.
      for (const id of this.typing()) typing.add(id);
      const late = this.superseding();
      if (late.length) this.supersede(late, typing);
      this.acting = 'wake';
      const plan = planKeep({
        sessions: [...hub.sessions.values()], nodes: [...hub.nodes.values()], accounts: [...hub.accounts.values()],
        asleep: hub.db.setting(LYSICA_ASLEEP) === 'true',
        reported: hub.reported, unread: hub.unread.all(), retired: readList(hub.db.setting(LYSICA_RETIRED)), current: this.current(), startedAt: hub.startedAt, trusted: readList(hub.db.setting(LYSICA_TRUSTED)), now,
        humanActive: typing,
        booting: now - hub.startedAt < (this.o.bootGraceMs ?? 20_000) && [...hub.nodes.keys()].some((id) => !hub.reported.has(id)),
        strandedGraceMs: this.o.strandedGraceMs ?? 120_000,
        restarting: new Set(hub.releases.restarting()),
        full: hub.fullAccounts(this.current()?.id), // her own revive in flight does not fill her account for her
      });
      this.settleRefresh(plan, now);
      await this.carry(plan);
      if (plan.do === 'nothing') { await this.refreshIfStale(plan.session, now); if (this.launchedNow(plan.session.id) && !this.typing().has(plan.session.id)) await this.teller.tell(plan.session.id); } else this.staleSince = null;
    } catch (e) {
      this.fail(e, this.acting);
    }
  }

  private async carry(plan: KeepPlan): Promise<void> {
    const hub = this.hub;
    switch (plan.do) {
      case 'nothing':
        this.ok();
        this.remember(plan.session);
        return;
      case 'wait':
        this.waiting(plan.reason);
        return;
      case 'rest':
        this.ok();
        this.state = 'asleep';
        this.reason = 'you put her to sleep';
        return;
      case 'trust': {
        const s = plan.session;
        if (!this.mayTrust.delete(s.id)) { this.ok(); return; }
        // A 409: her computer gives that yes itself (a move can carry one), or she asks no longer. She was answered: no failed wake.
        try { await hub.rpc(s.nodeId, 'session.trust', { sessionId: s.id }); } catch (e) { if (e instanceof HttpError && e.status === 409) return; throw e; }
        hub.audit('system', 'lysica.trust', refs(s), { cwd: s.cwd, reason: 'a folder the owner let her into before' });
        return;
      }
      case 'retire':
        this.acting = 'stop';
        // A duplicate is listed as retired before it stops, so no later step can revive it in place of the one kept.
        if (plan.why === 'duplicate') this.retire(plan.retire.map((s) => s.id));
        for (const s of plan.retire) {
          await hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id });
          // Asleep is a stop, not a retirement: she wakes into the same conversation (lysica.rest), unlike a duplicate.
          if (plan.why === 'duplicate') hub.audit('system', 'lysica.retire', refs(s), { reason: `another ${hub.commander()} is running`, keep: plan.keep?.id ?? null });
          else hub.audit('system', 'lysica.rest', refs(s), { reason: 'the owner put her to sleep' });
        }
        if (plan.why === 'asleep') { this.state = 'asleep'; this.reason = 'you put her to sleep'; }
        return;
      case 'revive': {
        const s = plan.session;
        this.waking();
        // She exited because Fleet was asked to stop her (the owner's Restart, a retire): not a crash.
        if (hub.stopRequested.delete(s.id)) this.starts = [];
        this.notTooFast();
        this.allowTrust(s);
        try {
          const launch = this.launch();
          const r = await hub.rpc(s.nodeId, 'session.revive', { sessionId: s.id, ...launch }, 60_000);
          this.recordLaunch(s.id, launch);
          this.starts.push(Date.now());
          hub.audit('system', 'lysica.revive', refs(r), {});
        } catch (e) {
          // A node from before session.revive can only start her afresh. Every other failure is retried after the
          // back-off: her conversation is the owner's to give up ("start her afresh"), not the keeper's.
          if (/unknown method/.test(String(e))) { this.retire([s.id]); this.again = true; }
          throw e;
        }
        return;
      }
      case 'move': {
        const s = plan.session;
        this.waking();
        if (hub.stopRequested.delete(s.id)) this.starts = [];
        this.notTooFast();
        this.allowTrust(s);
        await hub.handoff(s.id, plan.accountId, 'system');
        this.starts.push(Date.now());
        return;
      }
      case 'spawn': {
        this.waking();
        this.notTooFast();
        const launch = this.launch();
        const s = await hub.rpc(plan.nodeId, 'session.spawn', {
          accountId: plan.accountId, cwd: plan.cwd, name: LYSICA_NAME, role: 'supervisor', grant: 'observe', autoRotate: true,
          ...launch, model: this.o.model,
        }, 60_000);
        this.recordLaunch(s.id, launch);
        // Only once she is started does the new conversation supersede the earlier ones: a failed start retires nothing.
        // Decided on what computers have reported (lysica/keep.ts supersedable); she is her current session from now.
        this.supersede(plan.supersede);
        this.remember(s);
        this.starts.push(Date.now());
        this.allowTrust(s);
        hub.audit('system', 'lysica.start', refs(s), { model: s.model });
        return;
      }
    }
  }

  /**
   * Three starts inside a minute that ended without Fleet stopping her: she dies as she starts, so this attempt fails
   * and the back-off grows (it resets only once she has stayed up a minute). The same session is tried again after it.
   */
  private notTooFast(): void {
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < 60_000);
    if (startsTooFast(this.starts, now)) throw new Error('she stops right after every start; look at her terminal and the node log, or start her afresh');
  }

  /** What she is started with, now: her charter, her MCP server (this hub's URL and API token) and her model. */
  private launch(): Launch {
    return { appendSystemPrompt: lysicaCharter(this.o.persona?.()), mcp: { hubUrl: this.hub.cfg.publicUrl, apiToken: this.o.apiToken }, model: this.o.model ?? null };
  }

  /** A hash of launch(): changes with her charter, this hub's URL or API token, or her model. */
  private fingerprint(launch: Relaunch = this.launch()): string {
    return createHash('sha256').update(JSON.stringify(launch)).digest('hex').slice(0, 32);
  }

  /** `launch` is what she was given, not what she would be given now: an edit meanwhile must still reach her. */
  private recordLaunch(id: string, launch: Relaunch): void {
    this.hub.db.setSetting(LYSICA_LAUNCHED, JSON.stringify({ id, fp: this.fingerprint(launch) }));
  }

  /** Her restart for the current launch is over: she is back with it, she was put to sleep or retired, or it took too long. */
  private settleRefresh(plan: KeepPlan, now: number): void {
    const r = this.refreshing;
    if (!r) return;
    const back = plan.do === 'nothing' && (plan.session.id !== r.id || (plan.session.state === 'idle' && this.launchedNow(plan.session.id)));
    if (back || plan.do === 'rest' || plan.do === 'retire' || now - r.at > REFRESH_MAX_MS) this.refreshing = null;
  }

  /**
   * Running with an older launch (a node's release resumed her with the charter it saved; a hub restarted with a new
   * charter or model): once she has sat idle for the typing window, with no rotation's resume prompt waiting, no note of
   * Fleet's on its way in and her computer not updating, she is stopped and revived in the same conversation with the
   * current launch (next step).
   */
  private async refreshIfStale(s: SessionInfo, now: number): Promise<void> {
    const hub = this.hub;
    const stale = staleLaunch(s, readLaunched(hub.db.setting(LYSICA_LAUNCHED)), this.fingerprint(), this.typing());
    const busyNode = hub.releases.updating(s.nodeId) !== null || hub.releases.restarting().includes(s.nodeId);
    if (!stale || busyNode || hub.hasPendingResume(s.id) || hub.telling.has(s.id)) { this.staleSince = null; return; }
    if (this.staleSince?.id !== s.id) this.staleSince = { id: s.id, at: now };
    if (now - this.staleSince.at < (this.o.refreshQuietMs ?? hub.cfg.humanActiveMs)) return; // a later tick decides
    // The step took time: a hub gone to standby meanwhile, or the owner typing now, leaves her alone.
    if (hub.handingOver || this.typing().has(s.id)) return;
    this.staleSince = null;
    this.refreshing = { id: s.id, at: Date.now() };
    this.acting = 'stop';
    try {
      await hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id });
    } catch (e) {
      // The node refused it, or its stop failed (N-14): she runs on. Otherwise (a timeout, a link lost) she may be going down,
      // so prompts stay held until she is back or the 3-minute cap.
      if (e instanceof HttpError && e.unsent) this.refreshing = null;
      throw e;
    }
    hub.audit('system', 'lysica.refresh', refs(s), { reason: 'she runs with an older charter or MCP server' });
  }

  private launchedNow(id: string): boolean {
    const l = readLaunched(this.hub.db.setting(LYSICA_LAUNCHED));
    return l?.id === id && l.fp === this.fingerprint();
  }

  private allowTrust(s: SessionInfo): void {
    if (letIn(readList(this.hub.db.setting(LYSICA_TRUSTED)), s, this.hub.nodes.get(s.nodeId)?.os)) this.mayTrust.add(s.id);
  }

  /**
   * She is running. The back-off and the start count are forgotten only once she has stayed up a minute: a Lysica that
   * exits right after each start must not reset them every time she briefly comes up (review of ADR-008, M1).
   */
  private ok(): void {
    this.reason = null;
    this.state = 'awake';
    if (Date.now() - (this.starts.at(-1) ?? 0) < STABLE_MS) return;
    this.failures = 0;
    this.nextTryAt = 0;
    this.lastError = null;
    this.starts = [];
  }

  private waking(): void { this.state = 'waking'; this.reason = null; }

  private waiting(reason: string): void {
    this.state = 'waiting';
    if (reason === this.reason) return;
    this.reason = reason;
    this.hub.event({ kind: 'lysica.waiting', actor: 'system', data: { reason } });
  }

  private fail(e: unknown, act: 'wake' | 'stop'): void {
    const error = e instanceof Error ? e.message : String(e);
    this.failures += 1;
    this.nextTryAt = Date.now() + keepBackoffMs(this.failures);
    this.lastError = error;
    this.state = 'waiting';
    this.reason = act === 'stop' ? `could not stop a ${this.hub.commander()}; trying again soon` : 'could not wake her; trying again soon';
    this.hub.event({ kind: act === 'stop' ? 'lysica.stop.failed' : 'lysica.wake.failed', actor: 'system', data: { error, retryInMs: keepBackoffMs(this.failures) } });
  }
}

const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });
