// The owner's accounts on the page (E-5), pure: in which domain each is shown, and how one that is reached in a browser
// stands, in the owner's words, with the one thing that takes it further.
import type { ConnectionInfo, ConnectionKind, ConnectionReach, DomainBrief, Tone } from '@fleet/protocol';
import { profileKey } from '@fleet/protocol/browser';
import { named } from '../data/index.ts';

/** `name` null: the fleet has no domains, so the accounts are not told apart by them. */
export interface Group<T> { id: string; name: string | null; items: T[] }

/** By domain, in the order of the owner's file; then those the file does not have any more, by their id; then those in none. */
export function byDomain<T extends { domain?: string | null }>(items: readonly T[], domains: readonly DomainBrief[] | undefined): Group<T>[] {
  if (!domains?.length) return items.length ? [{ id: '', name: null, items: [...items] }] : [];
  const lost = [...new Set(items.flatMap((i) => (i.domain && !domains.some((d) => d.id === i.domain) ? [i.domain] : [])))].sort();
  return [...domains, ...lost.map((id) => ({ id, name: `${id} (not in your domains file)` })), { id: '', name: 'No domain' }]
    .map((d) => ({ id: d.id, name: d.name, items: items.filter((i) => (i.domain ?? '') === d.id) }))
    .filter((g) => g.items.length > 0);
}

export type BrowserReach = Extract<ConnectionReach, { by: 'browser' }>;
export type BrowserAccount = ConnectionInfo & { reach: BrowserReach };
/** Of the hub's list, those no plugin reaches: a plugin's are on the page already, over the socket. */
export const notOfPlugins = (all: readonly ConnectionInfo[]): ConnectionInfo[] => all.filter((a) => a.reach.by !== 'plugin');
export const inBrowser = (a: ConnectionInfo): a is BrowserAccount => a.reach.by === 'browser';

/** The accounts in that browser: whoever is given it is logged in to all of them. */
export const accountsIn = (all: readonly ConnectionInfo[], nodeId: string, profile: string): BrowserAccount[] =>
  all.filter(inBrowser).filter((a) => a.reach.nodeId === nodeId && profileKey(a.reach.profile) === profileKey(profile));

export interface Standing { tone: Tone; says: string; fix: 'session' | 'open' | null }
/** How an account that no plugin reaches stands. A way or a state this page does not know is said to be one. */
export function standing({ reach }: ConnectionInfo): Standing {
  if (reach.by !== 'browser') return { tone: 'unknown', says: 'Reached another way, which this page does not know: reload it', fix: null };
  const where = `the browser «${reach.profile}» on ${reach.node ?? 'a computer'}`;
  switch (reach.state) {
    case 'gone': return { tone: 'broken', says: 'Its computer is not in Fleet any more: remove it, or add it on another', fix: null };
    case 'unused': return { tone: 'needs-you', says: `Log in there once yourself, in ${where}`, fix: 'session' };
    case 'closed': return { tone: 'quiet', says: `Only you can use ${where}. ${named('Lysica may not yet')}`, fix: 'open' };
    case 'away': return { tone: 'unknown', says: `${reach.node} is offline`, fix: null };
    case 'busy': return { tone: 'working', says: `A session has ${where} now`, fix: null };
    case 'ready': return { tone: 'quiet', says: `${named('Lysica can use')} ${where}`, fix: null };
    default: return { tone: 'unknown', says: `In ${where}`, fix: null };
  }
}

export const KIND_WORDS: Record<ConnectionKind, string> = {
  mail: 'Mail', calendar: 'Calendar', chat: 'Chat', code: 'Code', files: 'Files', bank: 'Bank', shop: 'Shop', utility: 'Utility (power, water, phone)', other: 'Something else',
};

/** «A», «A and B», «A, B and C». */
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** What removing it does, before the owner says yes. `others`: the accounts left in that browser. */
export function removalText(a: BrowserAccount, others: readonly ConnectionInfo[]): string {
  const { profile, node, agents } = a.reach;
  const login = `Fleet forgets the account. Its login stays in the browser «${profile}» on ${node ?? 'its computer'}: sign out there to end it.`;
  if (!agents) return login;
  return `${login} ${others.length ? `${named('Lysica may still use that browser, for')} ${listed(others.map((o) => o.title))}.` : named('Lysica can no longer use that browser.')}`;
}
