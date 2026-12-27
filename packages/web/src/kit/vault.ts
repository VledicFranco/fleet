// The vault's rules for the page (ADR-010), pure but for the commander's name that Fleet's own words say: which secrets
// are the owner's own, the name rule in the owner's words,
// what a session's browser reads as, whether a browser choice can start, what switching a profile for Lysica means, and
// the vault part of a New session body (sent only when set).
import type { SessionBrowser, SessionInfo, VaultEntry } from '@fleet/protocol';
import { isPluginSecret, profileKey, VAULT_NAME } from '@fleet/protocol/browser';
import { named, type BrowserProfile, type VaultKeySource } from '../data/index.ts';

/**
 * The secrets that are the owner's to change or to give to a session, by name. What Fleet keeps there for a plugin's
 * account is neither: it is changed in Plugins, and a session has no use for it.
 */
export const ownSecrets = (all: VaultEntry[]): VaultEntry[] =>
  all.filter((s) => !isPluginSecret(s.name)).sort((a, b) => a.name.localeCompare(b.name));

/** Why a secret's or a profile's name would be refused, before it is sent; null when it is fine. */
export function vaultNameProblem(name: string): string | null {
  if (!name) return 'Give it a name.';
  if (VAULT_NAME.test(name)) return null;
  if (!/^[A-Za-z]/.test(name)) return 'A name starts with a letter.';
  if (name.length > 64) return 'A name has at most 64 characters.';
  return 'Use only letters, digits and _ . - (no spaces).';
}

/** Where the master key lives, in plain words. */
export function keySourceText(key: VaultKeySource): string {
  return key === 'keychain'
    ? "Encrypted with a key in this computer's keychain."
    : "Encrypted with a key in a key file in the hub's data folder.";
}

/**
 * The browser picked in New session. Every session has one (ADR-040): its own, which keeps nothing; a named profile that
 * keeps its logins; or the one of a session that runs on the same computer (`join`: that session's id), tabs and logins and all.
 */
export type BrowserChoice = { mode: 'own' } | { mode: 'profile'; name: string } | { mode: 'shared'; join: string };

/** The sessions on one computer whose browser another can work in: live, with a browser of their own, oldest first. A login has none to share. */
export function sharable(sessions: readonly SessionInfo[], nodeId: string): SessionInfo[] {
  return sessions.filter((s) => s.nodeId === nodeId && s.state !== 'exited' && s.role !== 'login' && !!s.browser && !s.browser.join)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** A session's browser as a short label, or null when it has none. */
export function browserLabel(b: SessionBrowser | null | undefined): string | null {
  if (!b) return null;
  return b.profile ?? 'isolated';
}

/** The profiles known on one computer, sorted by name. */
export function profilesOn(profiles: BrowserProfile[], nodeId: string): BrowserProfile[] {
  return profiles.filter((p) => p.nodeId === nodeId).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Why this browser choice cannot start on that computer, known before submit (UX rule 4): a bad profile name, or a
 * profile a live session already holds (its browser locks it), or a session to share with that no longer runs there with
 * a browser of its own. `sessionName` turns a session's id into its name.
 */
export function browserProblem(choice: BrowserChoice, profiles: BrowserProfile[], nodeId: string, sessionName: (id: string) => string, sessions: readonly SessionInfo[] = []): string | null {
  if (choice.mode === 'shared') return sharable(sessions, nodeId).some((s) => s.id === choice.join) ? null : 'The session whose browser it would share no longer runs on that computer. Pick another, or give it its own.';
  if (choice.mode !== 'profile') return null;
  const name = choice.name.trim();
  const bad = vaultNameProblem(name);
  if (bad) return `Profile name: ${bad}`;
  const held = profiles.find((p) => p.nodeId === nodeId && profileKey(p.name) === profileKey(name) && p.inUse);
  return held?.inUse ? `The profile ${name} is open in ${sessionName(held.inUse)}. Stop that session first, or pick another profile.` : null;
}

/**
 * What switching a profile for Lysica did, in the owner's words (ADR-010 §7): opened, she may start a session with it;
 * closed, she can no longer start one with it, nor restart or move a session she started with it, and a session open
 * now keeps it until it is stopped (`sessionName` names the one that holds it, if any).
 */
export function profileSwitchText(p: Pick<BrowserProfile, 'name' | 'inUse'>, agents: boolean, sessionName: (id: string) => string): { title: string; body: string } {
  // Only Fleet's own words say the commander's name: a profile's or a session's name is shown as it is.
  if (agents) return { title: `${named('Lysica')} may use ${p.name}`, body: 'She can start a session signed in with this profile.' };
  const rule = named('Lysica can no longer start a session with it, nor restart or move a session she started with it.');
  return {
    title: `${p.name} is yours alone`,
    body: p.inUse ? `${rule} ${sessionName(p.inUse)} still has it open: stop that session to end its use now.` : rule,
  };
}

/** The vault fields of POST /api/sessions: each only when set, so a plain session's body is unchanged. */
export function vaultSpawnFields(secrets: string[], browser: BrowserChoice): { secrets?: string[]; browser?: SessionBrowser } {
  const out: { secrets?: string[]; browser?: SessionBrowser } = {};
  const names = [...new Set(secrets)];
  if (names.length) out.secrets = names;
  // Its own is what the hub gives a session that asks for none.
  if (browser.mode === 'shared') out.browser = { profile: null, join: browser.join };
  else if (browser.mode === 'profile') out.browser = { profile: browser.name.trim() };
  return out;
}
