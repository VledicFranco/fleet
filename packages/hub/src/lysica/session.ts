// Which session is Lysica: the newest supervisor session named Lysica that has not exited and whose computer is online
// (the hub keeps an offline node's sessions as they were, and one of those cannot answer). Her identity is her role and
// her name, both set by the hub when it starts her (POST /api/lysica), so it survives hub and node restarts with
// nothing stored. Pure.
import type { SessionInfo } from '@fleet/protocol';
import { LYSICA_NAME } from './persona.ts';

export function findLysica(sessions: Iterable<SessionInfo>, online: (nodeId: string) => boolean = () => true): SessionInfo | null {
  let best: SessionInfo | null = null;
  for (const s of sessions) {
    if (s.role !== 'supervisor' || s.name !== LYSICA_NAME || s.state === 'exited' || !online(s.nodeId)) continue;
    if (!best || s.createdAt > best.createdAt) best = s;
  }
  return best;
}
