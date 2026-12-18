// What a spawn may ask of the vault and of a browser (ADR-009), pure: which secrets a session may be granted (each must
// exist; the supervisor only those open to agents), whether a browser profile is free on that node (one live session
// per profile per node: a profile is locked by its browser), whether the supervisor may use a named profile (only one
// the owner opened to agents), and the browser profiles sessions have used.
import { SessionBrowser, VaultName, type Actor, type SessionInfo, type VaultEntry } from '@fleet/protocol';

export type SpawnRefusal = { status: 400 | 403 | 409; error: string };

/** A spawn's `secrets`: absent → none; else distinct, valid names (400 otherwise). */
export function secretsAsked(v: unknown): { names: string[] } | SpawnRefusal {
  if (v === undefined || v === null) return { names: [] };
  if (!Array.isArray(v) || v.some((n) => typeof n !== 'string' || !VaultName.safeParse(n).success)) return { status: 400, error: 'secrets is a list of secret names' };
  return { names: [...new Set(v as string[])] };
}

/** A spawn's `browser`: absent → none; else `{profile: name | null}` (400 otherwise). */
export function browserAsked(v: unknown): { browser: SessionBrowser | undefined } | SpawnRefusal {
  if (v === undefined || v === null) return { browser: undefined };
  const p = SessionBrowser.safeParse(v);
  return p.success ? { browser: { profile: p.data.profile } } : { status: 400, error: 'browser is {profile: a name, or null for an isolated one}' };
}

/** Whether `actor` may grant these secrets: 400 one that does not exist, 403 the supervisor and one closed to agents. */
export function grantRefusal(actor: Actor, names: readonly string[], entries: readonly VaultEntry[]): SpawnRefusal | null {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const missing = names.filter((n) => !byName.has(n));
  if (missing.length) return { status: 400, error: `no such secret: ${missing.join(', ')}` };
  if (actor !== 'human') {
    const closed = names.filter((n) => !byName.get(n)!.agents);
    if (closed.length) return { status: 403, error: `only the owner can grant a secret closed to agents: ${closed.join(', ')}` };
  }
  return null;
}

/**
 * The folder a profile name ends up as, for comparing: a profile is `<node data>/browser-profiles/<name>`, and Windows
 * and macOS file systems ignore case (Windows also a trailing dot), so `Gmail`, `gmail` and `gmail.` are one profile.
 */
export const profileKey = (name: string) => name.toLowerCase().replace(/\.+$/, '');

/**
 * A session that holds this profile's browser: on that node, not exited, other than `except` (a session relaunched
 * with its own profile). Null when the profile is free (or isolated).
 */
export function profileHolder(sessions: Iterable<Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser'>>, nodeId: string, profile: string | null, except?: string): string | null {
  if (profile === null) return null;
  const k = profileKey(profile);
  for (const s of sessions) {
    if (s.id === except || s.nodeId !== nodeId || s.state === 'exited' || !s.browser?.profile) continue;
    if (profileKey(s.browser.profile) === k) return s.id;
  }
  return null;
}

/** The hub's record of a named browser profile on a node: made when a session first uses it; agents off until the owner opens it. */
export interface ProfileRecord { nodeId: string; name: string; agents: boolean }

/**
 * Whether `actor` may start a session with this browser: an isolated one (null) always; the owner any profile; the
 * supervisor only a profile the hub knows on that node and the owner opened to agents (a profile holds live logins).
 */
export function profileRefusal(actor: Actor, profile: string | null, record: ProfileRecord | null): SpawnRefusal | null {
  if (profile === null || actor === 'human') return null;
  if (!record) return { status: 403, error: `there is no browser profile ${profile} on that computer that the owner opened to agents (Lysica may use a fresh browser: profile null)` };
  if (!record.agents) return { status: 403, error: `the owner has not opened the browser profile ${record.name} to agents (Lysica may use a fresh browser: profile null)` };
  return null;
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
    if (s.state !== 'exited' && !p.inUse) p.inUse = s.id;
    out.set(k, p);
  }
  return [...out.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId) || a.name.localeCompare(b.name));
}
