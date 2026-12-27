// Rotation (P-5): when a session's account runs out, the hub moves it to the account with the most headroom on its node
// and sends the prompt that carries its work on once it is idle there. Rotations that reach a hub on standby are kept
// for a rollback; a resume prompt is kept in the database, so the hub that replaces this one sends it; a rotation the
// per-account session cap blocked (caps.ts, H-3) is tried once more when a place frees up. The prompt that has a session go
// on whose work a restart of its computer cut waits here too, in the same list and by the same rules (cuts/ says when there is
// one, and types it): a session it waits for is moved to another account and told nothing else. The hub (hub.ts) owns the registry and the node calls; this file decides when a session is rotated and
// carries the rotation out.
import type { AccountInfo, Actor, FleetEvent, NewFleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { browserHeldAmong, pickAccount, type SpawnRefusal } from '../rules/index.ts';
import type { AccountCaps } from './caps.ts';

/** After a rotation's handoff or a restart, how long a resume prompt waits for the session to be idle again. */
const RESUME_MS = 180_000;
/** That time does not run for a cut session that waits for the owner or an account: it is written anew this often. */
const RENEW_MS = 30_000;
/** Resume prompts not sent yet, by session, kept in the database: the hub that replaces this one sends them. */
const PENDING_RESUMES = 'rotation.pendingResumes';
/** `cut`: a restart cut its work (cuts/). A hub from before that sends it as a rotation's prompt. */
interface PendingResume { text: string; until: number; cut?: true }
/** What came of waiting to send one: null, another does it (a loop of this hub, or the hub that replaced it); none waits any more; it was never idle in time. */
export type Unsent = null | 'gone' | 'late';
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
  humanIsActive(sessionId: string): boolean;
  /** Types a prompt of the hub's own. */
  submit(s: SessionInfo, text: string): Promise<{ accepted: boolean }>;
  audit(actor: Actor, action: string, refs: { sessionId?: string | null; nodeId?: string | null }, data?: Record<string, unknown>): void;
  event(e: Omit<NewFleetEvent, 'at'> & { at?: string }): FleetEvent;
}

export class Rotation {
  private readonly rotating = new Set<string>();
  /** Sessions whose resume prompt a loop of this hub is sending: one loop per session after a rotation, one after a cut. */
  private readonly resuming = { rotated: new Set<string>(), cut: new Set<string>() };
  /** Sessions that ran out while this hub was on standby: rotated if it gets the port back (a rollback). */
  private readonly missed = new Set<string>();
  /** Sessions that ran out while the owner held the browser they work in: moved once they let go (changed). */
  private readonly heldBack = new Set<string>();
  /** What a rotation would have this session go on with is work a restart cut, and whether it does is said by cuts/, which sets this: the session is moved and told nothing. */
  cutHeld: (sessionId: string) => boolean = () => false;

  constructor(private readonly h: RotationHost) {}

  /** A session changed: rotated when it has just run out (and rotates itself). The owner let go of a browser: what waited for that is looked at again, and moved if it still rotates itself. */
  changed(prev: SessionInfo | undefined, s: SessionInfo): void {
    if (s.state === 'limited' && prev?.state !== 'limited' && s.autoRotate && (s.role === 'worker' || s.role === 'supervisor')) void this.rotate(s.id);
    if (!prev?.browsing?.held || s.browsing?.held || !this.heldBack.size) return;
    const waited = [...this.heldBack];
    this.heldBack.clear();
    for (const id of waited) { const x = this.h.sessions.get(id); if (x?.state === 'limited' && x.autoRotate) void this.rotate(id); }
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

  /** Sends the resume prompts of rotations a hub before this one started (a release, a crash restart). Those of cut work are cuts/'s to send. */
  resumePending(): void {
    for (const [id, p] of Object.entries(this.pending())) {
      if (p.cut) continue;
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
    if (pending && !pending.cut && Date.now() <= pending.until) {
      setTimeout(() => {
        const s = h.sessions.get(sessionId);
        if (s?.state === 'limited' && s.autoRotate) void this.rotate(sessionId);
      }, pending.until - Date.now() + 1000).unref();
      return;
    }
    // The owner holds the browser it works in (ADR-040): a handoff ends its claude, and a browser of its own with it,
    // under their hand, a login half typed. It waits until they let go; a hold nobody moves in ends by itself.
    if (browserHeldAmong(h.sessions.get(sessionId), h.sessions.values())) { this.heldBack.add(sessionId); return; }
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
      const prompt = this.cutHeld(sessionId) ? '' : h.resumePrompt();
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

  /** Records the prompt that carries a rotated session's work on, or with null forgets it, never what a cut session waits for. */
  queueResume(sessionId: string, text: string | null): void {
    if (text) this.keep(sessionId, { text, until: Date.now() + RESUME_MS });
    else if (!this.pending()[sessionId]?.cut) this.keep(sessionId, null);
  }

  /** Records the prompt that has a session go on whose work a restart cut (`until`: one put back keeps its time), or with null forgets it, never a rotation's. */
  queueCut(sessionId: string, text: string | null, until = Date.now() + RESUME_MS): void {
    if (text !== null) this.keep(sessionId, { text, until, cut: true });
    else if (this.pending()[sessionId]?.cut) this.keep(sessionId, null);
  }

  /**
   * Sends a rotated session's resume prompt once the session is idle on its new account: true if it was accepted,
   * false if not or never idle in time, null if this hub was replaced first (the new one sends it, from activate()).
   */
  async sendResume(sessionId: string): Promise<boolean | null> {
    const h = this.h;
    const r = await this.whenIdle(sessionId, false, async (s, { text }) => {
      const { accepted } = await h.submit(s, text);
      h.audit('system', 'prompt', { sessionId, nodeId: s.nodeId }, { text, reason: 'auto-rotate resume', accepted });
      return accepted;
    });
    return typeof r === 'string' ? false : r;
  }

  /** The same for a session whose work a restart cut, once the owner is not typing there either: `type` types the words, once, and what it gives is given back. */
  sendCut<T>(sessionId: string, type: (s: SessionInfo, p: { text: string; until: number }) => Promise<T>): Promise<T | Unsent> { return this.whenIdle(sessionId, true, type); }

  /**
   * Waits for the session, and takes its prompt off the list before it is typed: a hub that dies meanwhile never types it twice. A cut session
   * at a gate (a login, its folder) or out of usage asks the owner for that itself, or waits for an account: its own time runs once that is over.
   */
  private async whenIdle<T>(sessionId: string, cut: boolean, type: (s: SessionInfo, p: PendingResume) => Promise<T>): Promise<T | Unsent> {
    const h = this.h, under = cut ? this.resuming.cut : this.resuming.rotated;
    if (under.has(sessionId)) return null;
    under.add(sessionId);
    try {
      for (;;) {
        const p = this.pending()[sessionId];
        if (!p || (p.cut ?? false) !== cut) return 'gone';
        if (h.standingBy()) return null;
        // The computer said of the cut only once this waited: whether that work goes on is no rotation's to say.
        if (!cut && this.cutHeld(sessionId)) { this.keep(sessionId, null); return 'gone'; }
        const s = h.sessions.get(sessionId);
        if (cut && (s?.state === 'gate' || s?.state === 'limited')) {
          if (p.until < Date.now() + RESUME_MS - RENEW_MS) this.keep(sessionId, { ...p, until: Date.now() + RESUME_MS });
        } else if (Date.now() > p.until) { this.keep(sessionId, null); return 'late'; }
        // A session restarting (Lysica taking her current charter) is waited for: the prompt goes once she is back.
        if (s?.state === 'idle' && h.nodes.get(s.nodeId)?.online && !h.submitRefusal(s) && !(cut && h.humanIsActive(sessionId))) {
          this.keep(sessionId, null);
          return await type(s, p);
        }
        await sleep(500);
      }
    } finally {
      under.delete(sessionId);
    }
  }

  /** This session is being moved to another account by itself, or has yet to go on there (idle/). */
  moving(sessionId: string): boolean { return this.rotating.has(sessionId) || this.hasPendingResume(sessionId); }

  /** A resume prompt still waits to be sent to this session (here, or by the hub that replaces this one). */
  hasPendingResume(sessionId: string): boolean {
    const p = this.pending()[sessionId];
    return this.resuming.rotated.has(sessionId) || this.resuming.cut.has(sessionId) || (p !== undefined && Date.now() <= p.until);
  }

  private keep(sessionId: string, p: PendingResume | null): void {
    const all = this.pending();
    if (p) all[sessionId] = p; else delete all[sessionId];
    this.h.db.setSetting(PENDING_RESUMES, JSON.stringify(all));
  }

  private pending(): Record<string, PendingResume> {
    try { return JSON.parse(this.h.db.setting(PENDING_RESUMES) ?? '{}') as Record<string, PendingResume>; } catch { return {}; }
  }
}
