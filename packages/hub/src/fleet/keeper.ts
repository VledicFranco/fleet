// The keeper of Lysica (ADR-006): she is the fleet's one supervisor and is always awake. Whenever nodes, accounts or
// sessions change (and every few seconds, for timers), it asks lysica/keep.ts what to do and does it: revive her
// session, move it to an account with headroom, start her, retire a duplicate, or answer the folder question for a
// folder the owner already let her into. Failures back off (5 s doubling, at most 5 minutes) and are shown to the owner;
// every act is audited as the system.
import type { SessionInfo } from '@fleet/protocol';
import { LYSICA_NAME, campKey, isLysica, keepBackoffMs, lysicaCharter, planKeep, readCamps, startsTooFast, type KeepPlan } from '../lysica/index.ts';
import type { Hub } from './hub.ts';

/** The owner's earlier "let her in" answers, as a JSON list of camp keys (lysica/keep.ts campKey). */
export const LYSICA_TRUSTED = 'lysica.trusted';
/** The owner's "put her to sleep" switch ('true' while on): the keeper keeps none running until the owner wakes her. */
export const LYSICA_ASLEEP = 'lysica.asleep';

export interface KeeperOptions {
  /** The API token her `fleet` MCP server uses (she acts as the supervisor). */
  apiToken: string;
  /** Her model (FLEET_LYSICA_MODEL); Claude Code's default when unset. */
  model?: string;
  /** Off only for test fleets that do not want her (FLEET_LYSICA_KEEP=off). */
  enabled: boolean;
  strandedGraceMs?: number;
  bootGraceMs?: number;
  tickMs?: number;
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

const REVIVE_TRIES = 2;
/** Crash loops (three quick deaths each) on one session before it is given up for a fresh start, once. */
const LOOP_TRIES = 3;
/** How long she must stay up before the keeper forgets earlier failures and starts. */
const STABLE_MS = 60_000;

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
  private readonly reviveFailures = new Map<string, number>();
  private readonly abandoned = new Set<string>();
  /** When the keeper started or revived her (any session): a crash loop backs off instead of spinning. */
  private starts: number[] = [];
  private readonly loops = new Map<string, number>();
  /** A looping session was already given up since she last stayed up: the fresh one is kept, however it fares. */
  private loopGaveUp = false;
  /** What the step under way is doing, for the failure's wording. */
  private acting: 'wake' | 'stop' = 'wake';
  /**
   * Sessions the keeper started or revived in a base camp the owner had already let her into: only for these does it
   * answer the folder question, once. A session the owner is answering right now is never answered twice.
   */
  private readonly mayTrust = new Set<string>();
  private readonly onChange = () => this.poke();

  constructor(private readonly hub: Hub, private readonly o: KeeperOptions) {
    // Every handoff of Lysica (a rotation, the owner's, the keeper's move) brings what she is started with now.
    hub.relaunchFor = (s) => (isLysica(s) ? this.launch() : {});
  }

  start(): void {
    if (!this.o.enabled || this.timer) return;
    this.hub.bus.on('changed', this.onChange);
    this.timer = setInterval(() => void this.step(), this.o.tickMs ?? 5_000);
    this.timer.unref?.();
    this.poke();
  }

  stop(): void {
    this.hub.bus.off('changed', this.onChange);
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
    // Sessions given up on stay given up on (an old node, a session that cannot start or keeps dying on resume).
    this.failures = 0;
    this.nextTryAt = 0;
    this.starts = [];
    return this.settle();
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
      this.acting = 'wake';
      const plan = planKeep({
        sessions: [...hub.sessions.values()], nodes: [...hub.nodes.values()], accounts: [...hub.accounts.values()],
        asleep: hub.db.setting(LYSICA_ASLEEP) === 'true',
        reported: hub.reported, abandoned: this.abandoned, trusted: readCamps(hub.db.setting(LYSICA_TRUSTED)), now,
        booting: now - hub.startedAt < (this.o.bootGraceMs ?? 20_000) && [...hub.nodes.keys()].some((id) => !hub.reported.has(id)),
        strandedGraceMs: this.o.strandedGraceMs ?? 120_000,
      });
      await this.carry(plan);
    } catch (e) {
      this.fail(e, this.acting);
    }
  }

  private async carry(plan: KeepPlan): Promise<void> {
    const hub = this.hub;
    switch (plan.do) {
      case 'nothing':
        this.ok();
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
        await hub.rpc(s.nodeId, 'session.trust', { sessionId: s.id });
        hub.audit('system', 'lysica.trust', refs(s), { cwd: s.cwd, reason: 'a folder the owner let her into before' });
        return;
      }
      case 'retire':
        this.acting = 'stop';
        for (const s of plan.retire) {
          await hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id });
          // A duplicate goes from the list too, or a later revive could bring it back instead of the one kept. Put to
          // sleep, she stays listed: waking her resumes that session.
          if (plan.keep) await hub.rpc(s.nodeId, 'session.forget', { sessionId: s.id });
          hub.audit('system', 'lysica.retire', refs(s), plan.keep ? { reason: 'another Lysica is running', keep: plan.keep.id } : { reason: 'the owner put her to sleep' });
        }
        if (!plan.keep) { this.state = 'asleep'; this.reason = 'you put her to sleep'; }
        return;
      case 'revive': {
        const s = plan.session;
        this.waking();
        // She exited because Fleet was asked to stop her (the owner's Restart, a retire): not a crash.
        if (hub.stopRequested.delete(s.id)) this.starts = [];
        this.notTooFast(s.id);
        try {
          this.allowTrust(s);
          const r = await hub.rpc(s.nodeId, 'session.revive', { sessionId: s.id, ...this.launch() }, 60_000);
          this.starts.push(Date.now());
          hub.audit('system', 'lysica.revive', refs(r), {});
          this.reviveFailures.delete(s.id);
        } catch (e) {
          const n = (this.reviveFailures.get(s.id) ?? 0) + 1;
          this.reviveFailures.set(s.id, n);
          // An older node has no revive, or her session itself fails to start (twice): start her afresh instead. A
          // refusal (the session cap, a login, a node going down) or a timeout only backs off: her conversation is kept.
          const old = /unknown method/.test(String(e));
          if (old || (n >= REVIVE_TRIES && /could not revive/.test(String(e)))) { this.abandoned.add(s.id); this.again = true; }
          throw e;
        }
        return;
      }
      case 'move': {
        const s = plan.session;
        this.waking();
        if (hub.stopRequested.delete(s.id)) this.starts = [];
        this.notTooFast(s.id);
        try {
          await hub.handoff(s.id, plan.accountId, 'system');
          this.starts.push(Date.now());
          this.reviveFailures.delete(s.id);
        } catch (e) {
          // A move that keeps failing (the copy of her conversation, the new account's start) gives way to a fresh start.
          const n = (this.reviveFailures.get(s.id) ?? 0) + 1;
          this.reviveFailures.set(s.id, n);
          if (n >= REVIVE_TRIES) { this.abandoned.add(s.id); this.again = true; }
          throw e;
        }
        return;
      }
      case 'spawn': {
        this.waking();
        this.notTooFast();
        const s = await hub.rpc(plan.nodeId, 'session.spawn', {
          accountId: plan.accountId, cwd: plan.cwd, name: LYSICA_NAME, role: 'supervisor', grant: 'observe', autoRotate: true,
          ...this.launch(), model: this.o.model,
        }, 60_000);
        this.starts.push(Date.now());
        this.allowTrust(s);
        hub.audit('system', 'lysica.start', refs(s), { model: s.model });
        return;
      }
    }
  }

  /**
   * Three starts inside a minute that ended without Fleet stopping her: she dies as she starts, so this attempt fails
   * and the back-off grows; the same session is tried again after it (a short crash loop must not cost her
   * conversation). A session that has looped LOOP_TRIES times is given up once for a fresh start (its conversation may
   * be what kills her); if the fresh one loops too, it is kept and retried, so sessions never pile up.
   */
  private notTooFast(sessionId?: string): void {
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < 60_000);
    if (!startsTooFast(this.starts, now)) return;
    if (sessionId) {
      const n = (this.loops.get(sessionId) ?? 0) + 1;
      this.loops.set(sessionId, n);
      // Given up: the fresh session gets a fresh count (the back-off from this failure still applies).
      if (n >= LOOP_TRIES && !this.loopGaveUp) { this.loopGaveUp = true; this.abandoned.add(sessionId); this.starts = []; }
    }
    throw new Error('she stops right after every start; look at her terminal and the node log');
  }

  /** What she is started with, now: her charter, her MCP server (this hub's URL and API token) and her model. */
  private launch(): { appendSystemPrompt: string; mcp: { hubUrl: string; apiToken: string }; model: string | null } {
    return { appendSystemPrompt: lysicaCharter(), mcp: { hubUrl: this.hub.cfg.publicUrl, apiToken: this.o.apiToken }, model: this.o.model ?? null };
  }

  private allowTrust(s: SessionInfo): void {
    if (readCamps(this.hub.db.setting(LYSICA_TRUSTED)).has(campKey(s.nodeId, s.cwd))) this.mayTrust.add(s.id);
  }

  /**
   * She is running. The back-off and the start count are forgotten only once she has stayed up a minute: a Lysica that
   * exits right after each start must not reset them every time she briefly comes up (review of ADR-006, M1).
   */
  private ok(): void {
    this.reason = null;
    this.state = 'awake';
    if (Date.now() - (this.starts.at(-1) ?? 0) < STABLE_MS) return;
    this.failures = 0;
    this.nextTryAt = 0;
    this.lastError = null;
    this.starts = [];
    this.loops.clear();
    this.loopGaveUp = false;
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
    this.reason = act === 'stop' ? 'could not stop a Lysica; trying again soon' : 'could not wake her; trying again soon';
    this.hub.event({ kind: act === 'stop' ? 'lysica.stop.failed' : 'lysica.wake.failed', actor: 'system', data: { error, retryInMs: keepBackoffMs(this.failures) } });
  }
}

const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });
