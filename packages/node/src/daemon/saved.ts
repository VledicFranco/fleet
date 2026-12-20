// What the node saves in state.json (pure, tested): which sessions a restart resumes, and as what. During a release's
// trial (ADR-006) a resumed session whose own process died is saved as it was when the trial began, so the rollback
// resumes it; one stopped on purpose (killed, or a clean exit) is saved as it is. One that waits because Claude Code's
// version is blocked (O-3) is saved as it was too, until it runs or is killed.
import type { SessionInfo } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';
import type { PersistedSession } from '../store/index.ts';

/** Only these roles are resumed after a restart; probes and logins are not. */
export const RESUMABLE_ROLES = new Set(['worker', 'supervisor']);

export function savedSessions(
  sessions: Iterable<{ id: string; info: SessionInfo; killRequested: boolean }>,
  /** The records to save in place of a session that is down: as the trial found it, or as it was when it began to wait. */
  held: ReadonlyMap<string, PersistedSession>,
  extras: ReadonlyMap<string, LaunchExtras>,
): PersistedSession[] {
  return [...sessions].filter((s) => RESUMABLE_ROLES.has(s.info.role)).map((s) => {
    const h = held.get(s.id);
    if (h && s.info.state === 'exited' && !s.killRequested && s.info.exitCode !== 0) return h;
    return { info: s.info, extras: extras.get(s.id) };
  });
}
