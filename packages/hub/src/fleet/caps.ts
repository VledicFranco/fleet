// The hub's side of the per-account session cap (H-3): the starts asked of nodes and not answered yet, held per account
// so two quick spawns cannot both take the last place, which accounts are full, the 409 for one more session on a full
// one, and the limited sessions whose rotation the cap blocked (each retried once when a place frees up). What counts,
// and which call starts a session on which account, are decided in rules/caps.ts.
import { WORKTREE_SPAWN_MS, type AccountInfo, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { accountStartedOn, freesPlace, fullAccounts, noRotationReason } from '../rules/index.ts';

/** How long a start that may have happened (a timeout, a link lost mid-call) keeps its place: time for its node to report it. */
export const MAYBE_STARTED_MS = 30_000;

/** A place held for a start the node has not answered: on this account, for this session (a revive or handoff), or a
 *  new one (null). `until`: when a start that fails without an answer can no longer turn up, if that is past
 *  MAYBE_STARTED_MS (git making a worktree, N-7); `spawnId`: the session that turns up carries it, and takes the place. */
export interface Hold { accountId: string; sessionId: string | null; spawnId?: string; until?: number }

export class AccountCaps {
  private readonly holds = new Set<Hold>();
  /** Limited sessions whose rotation found every account with headroom full. */
  private readonly blocked = new Set<string>();
  /** Blocked sessions the owner was told about while they stay limited: told once, not at every retry the cap blocks. */
  private readonly announced = new Set<string>();

  constructor(
    /** undefined: no cap per account. */
    readonly cap: number | undefined,
    private readonly sessions: ReadonlyMap<string, SessionInfo>,
    private readonly accounts: ReadonlyMap<string, AccountInfo>,
  ) {}

  /** Accounts at their cap, held starts included, but for `except`'s own (Lysica's keeper asks whether her account has
   *  room for her: her own revive that timed out is not someone else taking it); none without a cap. */
  full(except?: string): Set<string> {
    const starting = new Map<string, number>();
    const turnedUp = new Set([...this.sessions.values()].map((s) => s.spawnId));
    for (const h of this.holds) if (!(h.spawnId && turnedUp.has(h.spawnId)) && (except === undefined || h.sessionId !== except)) starting.set(h.accountId, (starting.get(h.accountId) ?? 0) + 1);
    return fullAccounts(this.sessions.values(), this.cap, starting);
  }

  /** The 409 for one more session on this account, or null while it has a place; `sessionId`'s own held start does not
   *  count against it (a revive retried after a timeout, which the node answers with the running session). */
  refusal(accountId: string, sessionId?: string): HttpError | null {
    if (!this.full(sessionId).has(accountId)) return null;
    const name = this.accounts.get(accountId)?.name ?? accountId;
    return new HttpError(409, `account ${name} has reached its session cap (${this.cap})`, true);
  }

  /** Holds a place for the session this node call would start (release it once the node answered), null for a call
   *  that starts none; throws the 409 when that account is full. */
  hold(method: string, params: Record<string, unknown>): Hold | null {
    const accountId = accountStartedOn(method, params, (id) => this.sessions.get(id));
    if (accountId === null) return null;
    const sessionId = method === 'session.spawn' ? null : String(params.sessionId);
    const refused = this.refusal(accountId, sessionId ?? undefined);
    if (refused) throw refused;
    const h: Hold = { accountId, sessionId, ...(params.worktree ? { spawnId: params.spawnId as string | undefined, until: Date.now() + WORKTREE_SPAWN_MS } : {}) };
    this.holds.add(h);
    return h;
  }

  /** Gives a held place back; a second release of the same hold does nothing. */
  release(h: Hold): void { this.holds.delete(h); }

  /** A held start failed: its place is given back (then `freed`) at once when the node never acted (`unsent`), else
   *  after MAYBE_STARTED_MS (or at its `until`, if later), so a session that did start is reported before its place can be taken again. */
  failed(h: Hold, unsent: boolean, freed: () => void): void {
    if (unsent) { this.release(h); freed(); return; }
    setTimeout(() => { this.release(h); freed(); }, Math.max(MAYBE_STARTED_MS, (h.until ?? 0) - Date.now())).unref();
  }

  /** Rotation found no account for this limited session because of the cap: true the first time while it stays limited
   *  (the owner is told then), false after (a retry the cap blocked again). */
  block(sessionId: string): boolean {
    this.blocked.add(sessionId);
    if (this.announced.has(sessionId)) return false;
    this.announced.add(sessionId);
    return true;
  }

  /** Rotation found no account for this session (`capped`: one would take it but for the cap): what
   *  `rotation.unavailable` says, or null when the owner was already told it waits on a place. */
  unplaced(sessionId: string, capped: boolean): { reason: string; cap?: number } | null {
    if (capped && !this.block(sessionId)) return null; // placeFreed retries it
    return { reason: noRotationReason(capped, this.cap), ...(capped ? { cap: this.cap } : {}) };
  }

  /** A session changed: one no longer limited waits on no place (a later run-out is news); true when the change
   *  freed a place (placeFreed). */
  changed(prev: SessionInfo | undefined, s: SessionInfo): boolean {
    if (prev?.state === 'limited' && (s.state !== 'limited' || !s.autoRotate)) this.placed(s.id);
    return freesPlace(prev, s);
  }

  /** It no longer waits on a place: rotation found an account for it, or it is not limited any more. */
  placed(sessionId: string): void { this.blocked.delete(sessionId); this.announced.delete(sessionId); }

  /** The blocked sessions on this node that `canPlace` now finds an account for, each handed out once: a retry that
   *  fails does not come back (only the cap blocking it again does), so failures cannot set each other off. */
  unblock(nodeId: string, canPlace: (s: SessionInfo) => boolean): string[] {
    const out: string[] = [];
    for (const id of [...this.blocked]) {
      const s = this.sessions.get(id);
      if (!s || s.state !== 'limited' || !s.autoRotate) this.placed(id);
      else if (s.nodeId === nodeId && canPlace(s)) { this.blocked.delete(id); out.push(id); }
    }
    return out;
  }
}
