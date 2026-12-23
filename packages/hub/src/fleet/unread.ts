// The sessions a computer lists in a way this hub cannot read (intake.ts), in a state a newer release has and this one does not. One the
// hub knows stays as it was last read; one it does not know (a rollback, and it cannot read what the newer hub wrote of it either) is kept
// here, by what can be told of it. It is there, so nobody takes it for gone (Hub.gone): its secrets, its task and its card wait, nobody
// writes beside it in its folder, and while it may be Lysica no second one of her is started.
import { SessionInfo } from '@fleet/protocol';

/** `role`, `cwd`: undefined where this hub cannot read them either. */
export interface UnreadSession { id: string; role?: SessionInfo['role']; cwd?: string }

/** What can be told of one a computer lists. */
export function unreadSession(listed: { id: string; role?: unknown; cwd?: unknown }): UnreadSession {
  const { role, cwd } = SessionInfo.shape;
  return { id: listed.id, role: role.safeParse(listed.role).data, cwd: cwd.safeParse(listed.cwd).data };
}

export class UnreadSessions {
  private listed: Array<UnreadSession & { nodeId: string }> = [];

  /** `known`: the hub's sessions. One that is read after all, or was known from before, is no longer among these. */
  constructor(private readonly known: ReadonlyMap<string, SessionInfo>) {}

  /** A computer's inventory arrived, with these among its sessions. */
  inventory(nodeId: string, sessions: readonly UnreadSession[]): void { this.listed = [...this.listed.filter((s) => s.nodeId !== nodeId), ...sessions.map((s) => ({ ...s, nodeId }))]; }

  /** Its computer removed it. */
  forget(sessionId: string): void { this.listed = this.listed.filter((s) => s.id !== sessionId); }

  all(): Array<UnreadSession & { nodeId: string }> { return this.listed.filter((s) => !this.known.has(s.id)); }

  has(sessionId: string): boolean { return this.all().some((s) => s.id === sessionId); }
}
