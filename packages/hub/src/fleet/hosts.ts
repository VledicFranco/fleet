// What the hub knows of a session whose browser another works in (ADR-040), handed to the rules that judge it
// (rules/views.ts hostRefusal): at a start that joins it (api/sessions.ts) and when one that joined it is started again
// (Hub.relaunchRefused: a handoff, a rotation). The hub is named by what is read of it, so hub.ts can call this.
import type { Actor, SessionInfo, VaultEntry } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import { browserKey, DRIVE_ALL, profileKey, rejoinRefusal, relaunchRefusal, type HostFacts, type SpawnRefusal } from '../rules/index.ts';

interface Knows {
  db: Db;
  sessions: ReadonlyMap<string, SessionInfo>;
  commander: () => string;
  humanIsActive(sessionId: string): boolean;
  vaultEntries: () => readonly VaultEntry[] | null;
  /** Whether its computer has told of this session again since, in a way this hub cannot read (unread.ts): what the hub has of it may be over. */
  unread: { since(s: Pick<SessionInfo, 'id' | 'updatedAt'>): boolean };
  /** Its computer has reported and does not list it (Hub.gone): not known here alone is no proof, before that report or where it cannot be read. */
  gone(nodeId: string, sessionId: string): boolean;
}

/**
 * What is asked of `host` before anyone but the owner works in its browser; of no session, nothing. The secrets are
 * those of every session in that browser, the ones that joined it too: any of them may have logged in there with its own.
 */
export function hostFacts(hub: Knows, host: SessionInfo | undefined): HostFacts {
  const inIt = host ? [...hub.sessions.values()].filter((x) => x.nodeId === host.nodeId && browserKey(x) === host.id) : [];
  return {
    record: (profile) => (host ? hub.db.profiles.get(host.nodeId, profileKey(profile)) : null),
    her: hub.commander(),
    humanActive: host ? hub.humanIsActive(host.id) : false,
    driveAll: hub.db.setting(DRIVE_ALL) === 'true',
    held: [...new Set(inIt.flatMap((x) => hub.db.grants.namesOf(x.id)))],
    entries: hub.vaultEntries(),
  };
}

/**
 * Why `actor` may not start this session again where its browser is (ADR-010 §7, ADR-040 §6), or null: a handoff
 * relaunches it, an exited one too. On a named profile, the supervisor only onto one the owner opened to agents, as
 * at spawn; the hub itself (a rotation, the keeper's move) onto one the owner chose for the session, or one open to
 * agents. **That holds for one that joined a browser as for any session on that profile, running or not** (§7 stands):
 * it reports the profile of the browser it works in, and who put it there is on record; where it reports none (its
 * computer did not know the joined session as it started) the joined session's own counts, unless that one works in
 * another's browser itself. Where the session it joined is gone it starts with no browser, on no profile, and is
 * judged by none: gone by the hub's one rule, so not while its computer has not reported since it last linked (a hub that just started, a link that broke) or
 * tells of it in a way this hub cannot read; then it is there, and an ended helper is not started (503). What else happened in that
 * browser since (the owner's hands, her grant there, a secret closed) does not hold back one that runs: it is in that
 * browser already and stays there whatever is refused, so neither the hub's own rotation nor a handoff of a running one
 * is judged by it (P-5; a hold of the owner's there refuses the supervisor before this is asked). Only the supervisor
 * starting an ended one again is, as that start would be now (rejoinRefusal).
 */
export function relaunchRefused(hub: Knows, s: SessionInfo, actor: Actor): SpawnRefusal | null {
  const join = s.browser?.join, host = join === undefined ? undefined : hub.sessions.get(join);
  const gone = join !== undefined && hub.gone(s.nodeId, join);
  const profile = gone ? null : s.browser?.profile ?? (host?.browser?.join === undefined ? host?.browser?.profile : null) ?? null;
  const closed = profile === null ? null : relaunchRefusal(actor, hub.db.profiles.chosenBy(s.id), profile, hub.db.profiles.get(s.nodeId, profileKey(profile)), hub.commander());
  if (closed || join === undefined || actor === 'system' || s.state !== 'exited') return closed;
  return rejoinRefusal(actor, host, hostFacts(hub, host), host ? hub.unread.since(host) : !gone);
}
