// Sessions' vault tokens (ADR-009): a random token minted at spawn, kept only as its SHA-256, bound to the session the
// node started, checked when the session reads a secret (refused while the session is exited: ending a session ends
// its token; a resume brings it back), and dropped when the session is removed (the node said so, or its inventory no
// longer lists it). A hub on standby during a release prunes nothing: the database is shared with the
// hub that replaced it, which knows sessions this one does not.
import crypto from 'node:crypto';
import type { SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import type { GrantStore } from '../store/index.ts';

export const hashToken = (token: string) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

/** What a bearer token is worth on the session route. */
export type TokenCheck =
  | { ok: true; sessionId: string; nodeId: string; names: string[]; by: 'human' | 'supervisor' }
  | { ok: false; status: 401 | 503; error: string };

export class SessionGrants {
  private readonly onRemoved = (id: string) => { if (!this.hub.handingOver) this.store.dropSession(id); };
  private readonly onChanged = () => this.prune();

  constructor(private readonly hub: Hub, private readonly store: GrantStore) {}

  start(): void {
    this.hub.bus.on('session.removed', this.onRemoved);
    this.hub.bus.on('changed', this.onChanged);
  }

  stop(): void {
    this.hub.bus.off('session.removed', this.onRemoved);
    this.hub.bus.off('changed', this.onChanged);
  }

  /** A new token and its hash. The token goes to the node once, in SpawnParams.vault; the hub keeps the hash. */
  mint(): { token: string; hash: string } {
    const token = crypto.randomBytes(32).toString('base64url');
    return { token, hash: hashToken(token) };
  }

  /** Binds a minted token to the session the node started with it, and who granted it. */
  bind(hash: string, s: Pick<SessionInfo, 'id' | 'nodeId'>, names: string[], by: 'human' | 'supervisor'): void {
    this.store.add(hash, { sessionId: s.id, nodeId: s.nodeId, names, by });
  }

  /** A secret added anew (its name free before) leaves every grant: an old grant of a deleted one does not cover it. */
  forgetName(name: string): void { this.store.dropName(name); }

  /**
   * The session a token belongs to, while it runs: 401 for a token the hub never issued, whose session has exited or is
   * gone; 503 while the session's computer has not reported in since the hub started (the hub cannot yet tell whether
   * the session still runs, even one it remembers as running: no value until it can).
   */
  check(token: string): TokenCheck {
    const g = token ? this.store.byHash(hashToken(token)) : null;
    if (!g) return { ok: false, status: 401, error: 'not logged in' };
    if (!this.hub.reported.has(g.nodeId)) return { ok: false, status: 503, error: 'the session\'s computer is reconnecting to the hub' };
    const s = this.hub.sessions.get(g.sessionId);
    if (s) return s.state === 'exited' ? { ok: false, status: 401, error: 'not logged in' } : { ok: true, ...g };
    this.prune();
    return { ok: false, status: 401, error: 'not logged in' };
  }

  /** Drops the grants of sessions their node, having reported, no longer lists. */
  prune(): void {
    if (this.hub.handingOver) return;
    for (const g of this.store.sessions()) if (this.hub.reported.has(g.nodeId) && !this.hub.sessions.has(g.sessionId)) this.store.dropSession(g.sessionId);
  }
}
