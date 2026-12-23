// What the node saves in state.json (pure, tested): which sessions a restart resumes, and as what. During a release's
// trial (ADR-006) a resumed session whose own process died is saved as it was when the trial began, so the rollback
// resumes it; one stopped on purpose (killed, or a clean exit) is saved as it is. With each goes what the end of this run
// would cut of its work (`cut`), which the next start tells the hub.
import type { SessionInfo } from '@fleet/protocol';
import type { Cut, LaunchExtras } from '../session/index.ts';
import type { PersistedSession } from '../store/index.ts';

/**
 * Without the question it waits with, nor the picture of its screen: what a yes would allow, and what a tool was given before and after it,
 * can be a password typed into a page (ADR-010 §4). What resumes asks anew and draws a new screen.
 */
const unseen = (r: PersistedSession): PersistedSession => (r.info.pendingPermission || r.info.preview ? { ...r, info: { ...r.info, pendingPermission: null, preview: '' } } : r);

/** Only these roles are resumed after a restart; probes and logins are not. */
export const RESUMABLE_ROLES = new Set(['worker', 'supervisor']);

export function savedSessions(
  sessions: Iterable<{ id: string; info: SessionInfo; killRequested: boolean; cut?: Cut | null }>,
  held: ReadonlyMap<string, PersistedSession>,
  extras: ReadonlyMap<string, LaunchExtras>,
): PersistedSession[] {
  return [...sessions].filter((s) => RESUMABLE_ROLES.has(s.info.role)).map((s) => {
    const h = held.get(s.id);
    if (h && s.info.state === 'exited' && !s.killRequested && s.info.exitCode !== 0) return unseen(h);
    return unseen({ info: s.info, extras: extras.get(s.id), ...(s.cut ? { cut: s.cut } : {}) });
  });
}
