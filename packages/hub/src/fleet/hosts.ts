// What the hub knows of a session whose browser another works in (ADR-040), handed to the rules that judge it
// (rules/views.ts hostRefusal): at a start that joins it (api/sessions.ts) and when one that joined it is started again
// (Hub.relaunchRefused: a handoff, a rotation). The hub is named by what is read of it, so hub.ts can call this.
import type { Actor, SessionInfo, VaultEntry } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import { DRIVE_ALL, profileKey, rejoinRefusal, relaunchRefusal, type HostFacts, type SpawnRefusal } from '../rules/index.ts';

interface Knows {
  db: Db;
  sessions: ReadonlyMap<string, SessionInfo>;
  commander: () => string;
  humanIsActive(sessionId: string): boolean;
  vaultEntries: () => readonly VaultEntry[] | null;
}

/** What is asked of `host` before anyone but the owner works in its browser; of no session, nothing. */
export function hostFacts(hub: Knows, host: SessionInfo | undefined): HostFacts {
  return {
    record: (profile) => (host ? hub.db.profiles.get(host.nodeId, profileKey(profile)) : null),
    her: hub.commander(),
    humanActive: host ? hub.humanIsActive(host.id) : false,
    driveAll: hub.db.setting(DRIVE_ALL) === 'true',
    held: host ? hub.db.grants.namesOf(host.id) : [],
    entries: hub.vaultEntries(),
  };
}

/**
 * Why `actor` may not start this session again where its browser is (ADR-010 §7, ADR-040 §6), or null: a handoff
 * relaunches it, an exited one too. On a profile of its own, the supervisor only onto one the owner opened to agents, as
 * at spawn; the hub itself (a rotation, the keeper's move) onto one the owner chose for the session, or one open to
 * agents. In a browser it joined, both as that start would be judged now (rejoinRefusal). A live session keeps running:
 * this only decides whether it is started again there.
 */
export function relaunchRefused(hub: Knows, s: SessionInfo, actor: Actor): SpawnRefusal | null {
  const profile = s.browser?.profile ?? null, chosenBy = hub.db.profiles.chosenBy(s.id);
  const closed = profile === null ? null : relaunchRefusal(actor, chosenBy, profile, hub.db.profiles.get(s.nodeId, profileKey(profile)), hub.commander());
  if (closed || s.browser?.join === undefined) return closed;
  const host = hub.sessions.get(s.browser.join);
  return rejoinRefusal(actor, chosenBy, host, hostFacts(hub, host));
}
