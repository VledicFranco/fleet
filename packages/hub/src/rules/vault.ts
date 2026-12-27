// What a spawn may ask of the vault and of a browser (ADR-010), pure: which secrets a session may be granted (each must
// exist; the supervisor only those open to agents), whether a browser profile is free on that node (one live session
// per profile per node: a profile is locked by its browser), whether the supervisor may use a named profile (only one
// the owner opened to agents), and the browser profiles sessions have used.
import { isPluginSecret, profileKey, SessionBrowser, VaultName, type Actor, type SessionInfo, type VaultEntry } from '@fleet/protocol';

export type SpawnRefusal = { status: 400 | 403 | 404 | 409 | 503; error: string };

/** A spawn's `secrets`: absent → none; else distinct, valid names (400 otherwise). */
export function secretsAsked(v: unknown): { names: string[] } | SpawnRefusal {
  if (v === undefined || v === null) return { names: [] };
  if (!Array.isArray(v) || v.some((n) => typeof n !== 'string' || !VaultName.safeParse(n).success)) return { status: 400, error: 'secrets is a list of secret names' };
  return { names: [...new Set(v as string[])] };
}

/**
 * A spawn's `browser`: absent → none; else `{profile: name | null}`, or `{profile: null, join: a session's id}` for one that works
 * in that session's browser (ADR-040; whether it may: views.ts joinRefusal). 400 otherwise, a `join` with a named profile too.
 */
export function browserAsked(v: unknown): { browser: SessionBrowser | undefined } | SpawnRefusal {
  if (v === undefined || v === null) return { browser: undefined };
  const p = SessionBrowser.safeParse(v);
  if (!p.success) return { status: 400, error: 'browser is {profile: a name, or null for an isolated one}, or {profile: null, join: the id of the session whose browser it works in}' };
  if (p.data.join === undefined) return { browser: { profile: p.data.profile } };
  return p.data.profile === null ? { browser: { profile: null, join: p.data.join } } : { status: 400, error: 'a session that joins another\'s browser names no profile of its own: {profile: null, join: that session\'s id}' };
}

/**
 * Whether `actor` may grant these secrets: 400 one that does not exist, 409 a tampered one (it reads nothing until the
 * owner replaces it: granting it would hand the session a name that fails), 403 what is kept for a plugin, whoever asks
 * (the plugin alone reads its account, as far as the owner allowed there), and the supervisor and one closed to agents.
 */
export function grantRefusal(actor: Actor, names: readonly string[], entries: readonly VaultEntry[]): SpawnRefusal | null {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const missing = names.filter((n) => !byName.has(n));
  if (missing.length) return { status: 400, error: `no such secret: ${missing.join(', ')}` };
  const plugins = names.filter(isPluginSecret);
  if (plugins.length) return { status: 403, error: `kept for a plugin, and given to no session: ${plugins.join(', ')}` };
  const tampered = names.filter((n) => byName.get(n)!.tampered);
  if (tampered.length) return { status: 409, error: `a secret was changed outside Fleet and reads nothing until the owner replaces it: ${tampered.join(', ')}` };
  if (actor !== 'human') {
    const closed = names.filter((n) => !byName.get(n)!.agents);
    if (closed.length) return { status: 403, error: `only the owner can grant a secret closed to agents: ${closed.join(', ')}` };
  }
  return null;
}

/** A profile's key, the node's folder for it (`@fleet/protocol`'s names.ts, the rule's one home): `Gmail` and `gmail` are one. */
export { profileKey };

/**
 * A session that holds this profile's browser: on that node, not exited, other than `except` (a session relaunched
 * with its own profile). Null when the profile is free (or isolated). A session that joined another's browser (ADR-040)
 * reports that browser's profile and holds none: the one it joined does.
 */
export function profileHolder(sessions: Iterable<Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser'>>, nodeId: string, profile: string | null, except?: string): string | null {
  if (profile === null) return null;
  const k = profileKey(profile);
  for (const s of sessions) {
    if (s.id === except || s.nodeId !== nodeId || s.state === 'exited' || !s.browser?.profile || s.browser.join !== undefined) continue;
    if (profileKey(s.browser.profile) === k) return s.id;
  }
  return null;
}

/** The hub's record of a named browser profile on a node: made when a session first uses it; agents off until the owner opens it. */
export interface ProfileRecord { nodeId: string; name: string; agents: boolean }

/**
 * Whether `actor` may start a session with this browser: an isolated one (null) always; the owner any profile; the
 * supervisor only a profile the hub knows on that node and the owner opened to agents (a profile holds live logins).
 * `her`: what the owner calls the supervisor now (V-10), here and below.
 */
export function profileRefusal(actor: Actor, profile: string | null, record: ProfileRecord | null, her: string): SpawnRefusal | null {
  if (profile === null || actor === 'human') return null;
  if (!record) return { status: 403, error: `there is no browser profile ${profile} on that computer that the owner opened to agents (${her} may use a fresh browser: profile null)` };
  if (!record.agents) return { status: 403, error: `the owner has not opened the browser profile ${record.name} to agents (${her} may use a fresh browser: profile null)` };
  return null;
}

/** Who chose a session's browser profile at spawn: the owner, or the supervisor (Lysica). */
export type ProfileChooser = 'human' | 'supervisor';

/**
 * Whether `actor` may relaunch a session (a handoff, a rotation) on its browser profile: an isolated one (null) and the
 * owner always; the supervisor only a profile open to agents (as at spawn); the hub itself (`system`: a rotation, the
 * keeper's move) a profile the owner chose for the session, or one open to agents. A session whose chooser the hub has
 * no record of counts as the supervisor's (it fails closed). A live session is never stopped by this: it is only not
 * started again on that profile.
 */
export function relaunchRefusal(actor: Actor, chosenBy: ProfileChooser | null, profile: string | null, record: ProfileRecord | null, her: string): SpawnRefusal | null {
  if (profile === null || actor === 'human') return null;
  if (actor === 'system' && chosenBy === 'human') return null;
  const closed = profileRefusal('supervisor', profile, record, her);
  if (!closed || actor === 'supervisor') return closed;
  return { status: 403, error: `${her} chose this session's browser profile ${record?.name ?? profile}, which the owner has not opened to agents: Fleet does not start it again there (the owner can hand it off)` };
}

/** Those of the secrets a session holds (`names`) that the owner closed to agents. A name no longer in the vault is not held. */
export function closedSecrets(names: readonly string[], entries: readonly VaultEntry[]): string[] {
  const open = new Map(entries.map((e) => [e.name, e.agents]));
  return [...new Set(names)].filter((n) => open.get(n) === false);
}

/**
 * Whether the supervisor may relaunch a session that holds these granted secrets: not while one is closed to agents
 * (the owner granted it; a relaunch must not be Lysica's to make). A name no longer in the vault is not held.
 */
export function heldSecretsRefusal(names: readonly string[], entries: readonly VaultEntry[]): SpawnRefusal | null {
  const closed = closedSecrets(names, entries);
  return closed.length ? { status: 403, error: `only the owner can hand off a session that holds a secret closed to agents: ${closed.join(', ')}` } : null;
}

export interface ProfileUse { nodeId: string; name: string; inUse: string | null; agents: boolean }

/**
 * The named browser profiles on record and those the sessions the hub knows have used, one per node and name (case
 * folded), with the live holder if any and whether agents may use it (off when there is no record).
 */
export function profilesUsed(sessions: Iterable<Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser'>>, records: readonly ProfileRecord[] = []): ProfileUse[] {
  const out = new Map<string, ProfileUse>();
  for (const r of records) out.set(`${r.nodeId}\u0000${profileKey(r.name)}`, { nodeId: r.nodeId, name: r.name, inUse: null, agents: r.agents });
  for (const s of sessions) {
    const name = s.browser?.profile;
    if (!name) continue;
    const k = `${s.nodeId}\u0000${profileKey(name)}`;
    const p = out.get(k) ?? { nodeId: s.nodeId, name, inUse: null, agents: false };
    if (s.state !== 'exited' && !p.inUse && s.browser?.join === undefined) p.inUse = s.id;
    out.set(k, p);
  }
  return [...out.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId) || a.name.localeCompare(b.name));
}
