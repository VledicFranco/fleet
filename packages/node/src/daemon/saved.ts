// What the node saves in state.json (pure, tested): which sessions a restart resumes, and as what. During a release's
// trial (ADR-006) a resumed session whose own process died is saved as it was when the trial began, so the rollback
// resumes it; one stopped on purpose (killed, or a clean exit) is saved as it is. With each goes what the end of this run
// would cut of its work (`cut`), which the next start tells the hub, the usage limits it went on after (`pastLimits`), whose notices its
// resumed conversation shows again, and the conversations it was in (`conversations`), of which that start goes on in the last.
import type { SessionInfo } from '@fleet/protocol';
import type { Conversations, Cut, LaunchExtras } from '../session/index.ts';
import type { PersistedSession } from '../store/index.ts';

/**
 * Without the question it waits with, nor the picture of its screen: what a yes would allow, and what a tool was given before and after it,
 * can be a password typed into a page (ADR-010 §4). Nor that it asks about another folder than its own (`otherFolder`): a node of a release from before
 * that field would never take it back. What resumes asks anew and draws a new screen.
 */
function unseen(r: PersistedSession): PersistedSession {
  if (!r.info.pendingPermission && !r.info.preview && r.info.otherFolder === undefined) return r;
  const { otherFolder: _, ...info } = r.info;
  return { ...r, info: { ...info, pendingPermission: null, preview: '' } };
}

/** Only these roles are resumed after a restart; probes and logins are not. */
export const RESUMABLE_ROLES = new Set(['worker', 'supervisor']);

export function savedSessions(
  sessions: Iterable<{ id: string; info: SessionInfo; killRequested: boolean; cut?: Cut | null; pastLimits?: string[]; conversations?: Pick<Conversations, 'all'> }>,
  held: ReadonlyMap<string, PersistedSession>,
  extras: ReadonlyMap<string, LaunchExtras>,
): PersistedSession[] {
  return [...sessions].filter((s) => RESUMABLE_ROLES.has(s.info.role)).map((s) => {
    const h = held.get(s.id), went = s.pastLimits?.length || s.conversations ? { ...(s.pastLimits?.length ? { pastLimits: s.pastLimits } : {}), ...(s.conversations ? { conversations: s.conversations.all } : {}) } : null;
    // (The limits it went on after, its conversations and what became of its first prompt are those of its end: it went on during the trial.)
    if (h && s.info.state === 'exited' && !s.killRequested && s.info.exitCode !== 0) {
      const then = h.info.firstPrompt ? { ...h, info: { ...h.info, firstPrompt: s.info.firstPrompt } } : h;
      return unseen(went ? { ...then, ...went } : then);
    }
    return unseen({ info: s.info, extras: extras.get(s.id), ...(s.cut ? { cut: s.cut } : {}), ...went });
  });
}
