// The hub's side of the per-account session cap (H-3): the starts asked of nodes and not answered yet, held per account
// so two quick spawns cannot both take the last place, which accounts are full, the 409 for one more session on a full
// one, and the limited sessions whose rotation the cap blocked (each retried once when a place frees up). What counts,
// and which call starts a session on which account, are decided in rules/caps.ts.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { accountStartedOn, fullAccounts } from '../rules/index.ts';

/** How long a start that may have happened (a timeout, a link lost mid-call) keeps its place: time for its node to report it. */
export const MAYBE_STARTED_MS = 30_000;

/** A place held for a start the node has not answered: on this account, for this session (a revive or handoff), or a
 *  new one (null). */
export interface Hold { accountId: string; sessionId: string | null }

export class AccountCaps {
  private readonly holds = new Set<Hold>();
  /** Limited sessions whose rotation found every account with headroom full. */
  private readonly blocked = new Set<string>();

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
    for (const h of this.holds) if (except === undefined || h.sessionId !== except) starting.set(h.accountId, (starting.get(h.accountId) ?? 0) + 1);
    return fullAccounts(this.sessions.values(), this.cap, starting);
  }

  /** The 409 for one more session on this account, or null while it has a place. */
  refusal(accountId: string): HttpError | null {
    if (!this.full().has(accountId)) return null;
    const name = this.accounts.get(accountId)?.name ?? accountId;
    return new HttpError(409, `account ${name} has reached its session cap (${this.cap})`, true);
  }

  /** Holds a place for the session this node call would start (release it once the node answered), null for a call
   *  that starts none; throws the 409 when that account is full. */
  hold(method: string, params: Record<string, unknown>): Hold | null {
    const accountId = accountStartedOn(method, params, (id) => this.sessions.get(id));
    if (accountId === null) return null;
    const refused = this.refusal(accountId);
    if (refused) throw refused;
    const h: Hold = { accountId, sessionId: method === 'session.spawn' ? null : String(params.sessionId) };
    this.holds.add(h);
    return h;
  }

  /** Gives a held place back; a second release of the same hold does nothing. */
  release(h: Hold): void { this.holds.delete(h); }

  /** A held start failed: its place is given back (then `freed`) at once when the node never acted (`unsent`), else
   *  after MAYBE_STARTED_MS, so a session that did start is reported before its place can be taken again. */
  failed(h: Hold, unsent: boolean, freed: () => void): void {
    if (unsent) { this.release(h); freed(); return; }
    setTimeout(() => { this.release(h); freed(); }, MAYBE_STARTED_MS).unref();
  }

  /** Rotation found no account for this limited session because of the cap: false if it was blocked already. */
  block(sessionId: string): boolean {
    if (this.blocked.has(sessionId)) return false;
    this.blocked.add(sessionId);
    return true;
  }

  /** Rotation found an account for it another way: it is no longer waiting on a place. */
  placed(sessionId: string): void { this.blocked.delete(sessionId); }

  /** The blocked sessions on this node that `canPlace` now finds an account for, each handed out once: a retry that
   *  fails does not come back (only the cap blocking it again does), so failures cannot set each other off. */
  unblock(nodeId: string, canPlace: (s: SessionInfo) => boolean): string[] {
    const out: string[] = [];
    for (const id of [...this.blocked]) {
      const s = this.sessions.get(id);
      if (!s || s.state !== 'limited' || !s.autoRotate) this.blocked.delete(id);
      else if (s.nodeId === nodeId && canPlace(s)) { this.blocked.delete(id); out.push(id); }
    }
    return out;
  }
}
