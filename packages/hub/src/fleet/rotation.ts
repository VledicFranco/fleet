// Rotation (P-5): when a session's account runs out, the hub moves it to the account with the most headroom on its node
// and sends the prompt that carries its work on once it is idle there. Rotations that reach a hub on standby are kept
// for a rollback; a resume prompt is kept in the database, so the hub that replaces this one sends it; a rotation the
// per-account session cap blocked (caps.ts, H-3) is tried once more when a place frees up. The hub (hub.ts) owns the
// registry and the node calls; this file decides when a session is rotated and carries the rotation out.
import type { AccountInfo, Actor, FleetEvent, NewFleetEvent, NodeInfo, RpcParams, RpcResults, SessionInfo } from '@fleet/protocol';
import { pickAccount, type SpawnRefusal } from '../rules/index.ts';
import type { AccountCaps } from './caps.ts';

/** After a rotation's handoff, how long its resume prompt waits for the session to be idle on its new account. */
const RESUME_MS = 180_000;
/** Rotations whose resume prompt is not sent yet, kept in the database: the hub that replaces this one sends them. */
const PENDING_RESUMES = 'rotation.pendingResumes';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** What rotation needs of the hub. */
export interface RotationHost {
  readonly sessions: ReadonlyMap<string, SessionInfo>;
  readonly accounts: ReadonlyMap<string, AccountInfo>;
  readonly nodes: ReadonlyMap<string, NodeInfo>;
  readonly db: { setting(key: string): string | null; setSetting(key: string, value: string): void };
  readonly caps: AccountCaps;
  /** The prompt that carries a rotated session's work on (empty: none), read at each rotation. */
  resumePrompt(): string;
  /** Replaced by a new release: the hub that has the port rotates. */
  standingBy(): boolean;
  pickAccount(nodeId: string, exclude?: string[]): AccountInfo | null;
  handoff(sessionId: string, toAccountId: string | undefined, actor: Actor): Promise<SessionInfo>;
  relaunchRefused(s: SessionInfo, actor: Actor): SpawnRefusal | null;
  submitRefusal(s: SessionInfo): string | null;
  rpc(nodeId: string, method: 'session.submit', params: RpcParams<'session.submit'>): Promise<RpcResults['session.submit']>;
  audit(actor: Actor, action: string, refs: { sessionId?: string | null; nodeId?: string | null }, data?: Record<string, unknown>): void;
  event(e: Omit<NewFleetEvent, 'at'> & { at?: string }): FleetEvent;
}

export class Rotation {
  private readonly rotating = new Set<string>();
  /** Sessions whose resume prompt a loop of this hub is sending (sendResume runs once per session). */
  private readonly resuming = new Set<string>();
  /** Sessions that ran out while this hub was on standby: rotated if it gets the port back (a rollback). */
  private readonly missed = new Set<string>();

  constructor(private readonly h: RotationHost) {}

  /** A session changed: rotated when it has just run out (and rotates itself). */
  changed(prev: SessionInfo | undefined, s: SessionInfo): void {
    if (s.state === 'limited' && prev?.state !== 'limited' && s.autoRotate && (s.role === 'worker' || s.role === 'supervisor')) void this.rotate(s.id);
  }

  /**
   * Rotations that reached this hub on standby, looked at once their node's inventory (not its hello) says how each
   * session is now, or at once for a node whose link stayed open: one still limited is rotated; one the other hub
   * rotated meanwhile is not rotated again.
   */
  rotateMissed(nodeId: string): void {
    if (this.h.standingBy()) return; // replaced again: they stay missed
    for (const id of [...this.missed]) {
      const s = this.h.sessions.get(id);
      if (s && s.nodeId !== nodeId) continue;
      this.missed.delete(id);
      if (s?.state === 'limited' && s.autoRotate) void this.rotate(id);
    }
  }

  /**
   * A place under the per-account cap freed up on this node (a session exited, left or was removed, or a start
   * failed): the limited sessions whose rotation the cap blocked are rotated now, once each, if an account has a place.
   */
  placeFreed(nodeId: string): void {
    if (this.h.standingBy()) return;
    for (const id of this.h.caps.unblock(nodeId, (s) => this.h.pickAccount(nodeId, [s.accountId]) !== null)) void this.rotate(id);
  }

  /** Sends the resume prompts of rotations a hub before this one started (a release, a crash restart). */
  resumePending(): void {
    for (const id of Object.keys(this.pending())) {
      void this.sendResume(id).catch((e) => this.h.event({ kind: 'rotation.failed', sessionId: id, actor: 'system', data: { error: `resume: ${e instanceof Error ? e.message : String(e)}` } }));
    }
  }

  private async rotate(sessionId: string): Promise<void> {
    const h = this.h;
    // On standby the hub that has the port rotates: a prompt queued here now would come after it looked for them.
    // Rolled back to, this hub rotates it then (rotateMissed).
    if (h.standingBy()) { this.missed.add(sessionId); return; }
    if (this.rotating.has(sessionId)) return;
    // A hub before this one (a release) is rotating it: its handoff finishes on the node, and activate() resumes it.
    // An entry past its time is a rotation long over, whose prompt was never sent: it holds nothing up. Once its time
    // is up the session is looked at again: still limited, that handoff failed, and this hub rotates it.
    const pending = this.pending()[sessionId];
    if (pending && Date.now() <= pending.until) {
      setTimeout(() => {
        const s = h.sessions.get(sessionId);
        if (s?.state === 'limited' && s.autoRotate) void this.rotate(sessionId);
      }, pending.until - Date.now() + 1000).unref();
      return;
    }
    this.rotating.add(sessionId);
    try {
      const s = h.sessions.get(sessionId)!;
      // Lysica chose its browser profile and the owner has closed it since: the session is left as it is, and why is logged.
      const closed = h.relaunchRefused(s, 'system');
      if (closed) { h.event({ kind: 'rotation.unavailable', sessionId, nodeId: s.nodeId, accountId: s.accountId, actor: 'system', data: { reason: closed.error } }); return; }
      const target = h.pickAccount(s.nodeId, [s.accountId]);
      if (!target) {
        const data = h.caps.unplaced(sessionId, pickAccount(h.accounts.values(), s.nodeId, [s.accountId]) !== null);
        if (data) h.event({ kind: 'rotation.unavailable', sessionId, nodeId: s.nodeId, accountId: s.accountId, actor: 'system', data });
        return;
      }
      h.caps.placed(sessionId);
      // Recorded before the handoff: if a new release of the hub takes over meanwhile, that hub sends the prompt.
      const prompt = h.resumePrompt();
      if (prompt) this.queueResume(sessionId, prompt);
      try {
        await h.handoff(sessionId, target.id, 'system');
      } catch (e) {
        if (!h.standingBy()) this.queueResume(sessionId, null);
        throw e;
      }
      const resumed = await this.sendResume(sessionId);
      h.event({ kind: 'rotation.complete', sessionId, nodeId: s.nodeId, accountId: target.id, actor: 'system', data: { from: s.accountId, to: target.id, resumed: resumed ?? 'by the hub that replaced this one' } });
    } catch (e) {
      // Replaced meanwhile, the hand-over cut the call: the node may still finish it, and the hub that has the port
      // sends the resume prompt or, if it failed, rotates the session once that prompt's time is up.
      if (!h.standingBy()) h.event({ kind: 'rotation.failed', sessionId, actor: 'system', data: { error: e instanceof Error ? e.message : String(e) } });
    } finally {
      this.rotating.delete(sessionId);
    }
  }

  /** Records (or with null forgets) the prompt that carries a rotated session's work on. */
  queueResume(sessionId: string, text: string | null): void {
    const all = this.pending();
    if (text) all[sessionId] = { text, until: Date.now() + RESUME_MS };
    else delete all[sessionId];
    this.h.db.setSetting(PENDING_RESUMES, JSON.stringify(all));
  }

  /**
   * Sends a rotated session's resume prompt once the session is idle on its new account: true if it was accepted,
   * false if not or never idle in time, null if this hub was replaced first (the new one sends it, from activate()).
   */
  async sendResume(sessionId: string): Promise<boolean | null> {
    const h = this.h;
    if (this.resuming.has(sessionId)) return null;
    this.resuming.add(sessionId);
    try {
      for (;;) {
        const p = this.pending()[sessionId];
        if (!p) return false;
        if (h.standingBy()) return null;
        if (Date.now() > p.until) { this.queueResume(sessionId, null); return false; }
        const s = h.sessions.get(sessionId);
        // A session restarting (Lysica taking her current charter) is waited for: the prompt goes once she is back.
        if (s?.state === 'idle' && h.nodes.get(s.nodeId)?.online && !h.submitRefusal(s)) {
          this.queueResume(sessionId, null);
          const r = await h.rpc(s.nodeId, 'session.submit', { sessionId, text: p.text });
          h.audit('system', 'prompt', { sessionId, nodeId: s.nodeId }, { text: p.text, reason: 'auto-rotate resume', accepted: r.accepted });
          return r.accepted;
        }
        await sleep(500);
      }
    } finally {
      this.resuming.delete(sessionId);
    }
  }

  /** A rotation's resume prompt still waits to be sent to this session (here, or by the hub that replaces this one). */
  hasPendingResume(sessionId: string): boolean {
    const p = this.pending()[sessionId];
    return this.resuming.has(sessionId) || (p !== undefined && Date.now() <= p.until);
  }

  private pending(): Record<string, { text: string; until: number }> {
    try { return JSON.parse(this.h.db.setting(PENDING_RESUMES) ?? '{}') as Record<string, { text: string; until: number }>; } catch { return {}; }
  }
}
