// Which session is Lysica: the newest supervisor session named Lysica that has not exited and whose computer is online
// (the hub keeps an offline node's sessions as they were, and one of those cannot answer). Her identity is her role and
// her name, both set by the hub's keeper when it starts her (ADR-006), so it survives hub and node restarts with
// nothing stored. Pure.
import type { SessionInfo } from '@fleet/protocol';
import { isLysica } from './keep.ts';

export function findLysica(sessions: Iterable<SessionInfo>, online: (nodeId: string) => boolean = () => true): SessionInfo | null {
  let best: SessionInfo | null = null;
  for (const s of sessions) {
    if (!isLysica(s) || s.state === 'exited' || !online(s.nodeId)) continue;
    if (!best || s.createdAt > best.createdAt) best = s;
  }
  return best;
}
