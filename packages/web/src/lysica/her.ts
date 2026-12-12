// Which session is Lysica in the browser's fleet state (the same rule as the hub's findLysica: the newest supervisor
// named Lysica that has not exited, on a computer that is online), which of her replies the owner has already seen
// (for the launcher's dot), and what her drive switch really allows.
import type { NodeInfo, SessionInfo } from '@fleet/protocol';

export function herSession(sessions: SessionInfo[], nodes: NodeInfo[]): SessionInfo | null {
  const online = new Set(nodes.filter((n) => n.online).map((n) => n.id));
  return sessions.filter((s) => s.role === 'supervisor' && s.name === 'Lysica' && s.state !== 'exited' && online.has(s.nodeId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** A Lysica that is still running on a computer that is offline right now (she comes back when it reconnects). */
export function strandedLysica(sessions: SessionInfo[], nodes: NodeInfo[]): { session: SessionInfo; node: string } | null {
  const offline = new Map(nodes.filter((n) => !n.online).map((n) => [n.id, n.name]));
  const s = sessions.filter((x) => x.role === 'supervisor' && x.name === 'Lysica' && x.state !== 'exited' && offline.has(x.nodeId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return s ? { session: s, node: offline.get(s.nodeId) ?? 'a computer' } : null;
}

/** What the drive switch really allows (the hub cannot tell supervisors apart: they share one token). */
export const DRIVE_ALL_TITLE = 'When on, every supervisor (Lysica and any other you start) acts on every worker session as if you had granted it drive: '
  + 'prompt, answer permissions, send keys, interrupt, kill, forget and hand off. Never on another supervisor, a login or a usage check, '
  + 'and you typing in a session still wins. Stays on until you turn it off.';

const SEEN = 'fleet.lysica.seen';
export function seenReply(): number {
  try { return Number(localStorage.getItem(SEEN) ?? 0) || 0; } catch { return 0; }
}
export function markSeen(id: number): void {
  try { if (id > seenReply()) localStorage.setItem(SEEN, String(id)); } catch { /* private mode */ }
}
