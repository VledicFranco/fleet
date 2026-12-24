// The sessions a computer tells of in a way this hub cannot read (intake.ts), in a state a newer release has and this one does not. One the
// hub knows stays as it was last read, but for its end; one it does not know (a rollback, and it cannot read what the newer hub wrote of it
// either) is kept here, by what can be told of it. It is there, so nobody takes it for gone (Hub.gone): its secrets, its task and its card
// wait. Unless its state reads as ended it runs (`running`): it holds its place in the supervisor's budget, nobody writes beside it in its
// folder, and while it may be Lysica no second one of her is started; nor beside one that ended and is her current session, or may be (lysica/keep.ts).
import { SessionInfo } from '@fleet/protocol';

/** All but `id`: undefined where this hub cannot read it either. */
export type UnreadSession = Pick<SessionInfo, 'id'> & Partial<Pick<SessionInfo, 'role' | 'cwd' | 'state' | 'spawnId' | 'updatedAt'>>;

/** What can be told of one a computer tells of: each field read on its own. */
export function unreadSession(told: { id: string } & { [k in keyof UnreadSession]?: unknown }): UnreadSession {
  const { role, cwd, state, spawnId, updatedAt } = SessionInfo.shape;
  return { id: told.id, role: role.safeParse(told.role).data, cwd: cwd.safeParse(told.cwd).data, state: state.safeParse(told.state).data, spawnId: spawnId.safeParse(told.spawnId).data, updatedAt: updatedAt.safeParse(told.updatedAt).data };
}

export class UnreadSessions {
  private listed: Array<UnreadSession & { nodeId: string }> = [];

  /**
   * `known`: the hub's sessions. One that is read after all, or was known from before, is no longer among these. `ended` is told of one the
   * hub knew, as it is now; `seen` of any other, for the supervisor's budget.
   */
  constructor(private readonly known: ReadonlyMap<string, SessionInfo>, private readonly ended: (s: SessionInfo) => void, private readonly seen: (s: UnreadSession & { nodeId: string }) => void) {}

  /** A computer's inventory arrived, with these among its sessions. */
  inventory(nodeId: string, sessions: readonly UnreadSession[]): void { this.listed = [...this.listed.filter((s) => s.nodeId !== nodeId), ...sessions.map((s) => ({ ...s, nodeId }))]; }

  /** A computer told of this one, in its inventory or by itself. */
  take(nodeId: string, s: UnreadSession): void {
    this.forget(s.id);
    this.listed.push({ ...s, nodeId });
    const known = this.known.get(s.id);
    if (known && known.state !== 'exited' && s.state === 'exited') this.ended({ ...known, state: 'exited' }); else this.seen(known ?? { ...s, nodeId });
  }

  /** Its computer removed it. */
  forget(sessionId: string): void { this.listed = this.listed.filter((s) => s.id !== sessionId); }

  all(): Array<UnreadSession & { nodeId: string }> { return this.listed.filter((s) => !this.known.has(s.id)); }

  /** Those that run, as far as can be told: all but the ended. */
  running(): Array<UnreadSession & { nodeId: string }> { return this.all().filter((s) => s.state !== 'exited'); }

  /** What its computer last told of this one that could not be read, whether or not the hub knows it from before. */
  told(sessionId: string): UnreadSession | undefined { return this.listed.find((s) => s.id === sessionId); }

  /** Whether its computer has told of this one again since, in a way this hub cannot read: what the hub has of it may be over. In doubt it has. */
  since(s: Pick<SessionInfo, 'id' | 'updatedAt'>): boolean {
    const told = this.told(s.id);
    return told !== undefined && !(Date.parse(told.updatedAt ?? '') < Date.parse(s.updatedAt));
  }

  has(sessionId: string): boolean { return this.all().some((s) => s.id === sessionId); }
}
