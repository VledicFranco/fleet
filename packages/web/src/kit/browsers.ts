// The browsers that keep the owner's logins (ADR-010 §7), for every page with their switch: which of the owner's accounts are
// in one (E-5), which session has it now, and the switch. It is opened to Lysica with everything in it, so where the owner's
// accounts are in it a question names them first; it is closed at once.
import type { ConnectionInfo, ConnectionReach } from '@fleet/protocol';
import { profileKey } from '@fleet/protocol/browser';
import { named, ui, vault, wsManager } from '../data/index.ts';
import { profileSwitchText } from './vault.ts';

export type BrowserReach = Extract<ConnectionReach, { by: 'browser' }>;
export type BrowserAccount = ConnectionInfo & { reach: BrowserReach };
export const inBrowser = (a: ConnectionInfo): a is BrowserAccount => a.reach.by === 'browser';

/** One browser profile on one computer. `node`: the computer's name, null when it is not known. */
export interface BrowserAt { nodeId: string; node: string | null; profile: string }
const same = (a: Pick<BrowserAt, 'nodeId' | 'profile'>, b: Pick<BrowserAt, 'nodeId' | 'profile'>): boolean => a.nodeId === b.nodeId && profileKey(a.profile) === profileKey(b.profile);
const where = ({ profile, node }: BrowserAt): string => `«${profile}» on ${node ?? 'its computer'}`;

/** The owner's accounts in that browser: whoever is given it is logged in to all of them. */
export const accountsIn = (all: readonly ConnectionInfo[], nodeId: string, profile: string): BrowserAccount[] =>
  all.filter(inBrowser).filter((a) => same(a.reach, { nodeId, profile }));

/** «A», «A and B», «A, B and C». */
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** The name of the session that has that browser now, or null. */
export const holderOf = (at: Pick<BrowserAt, 'nodeId' | 'profile'>): string | null =>
  wsManager.getState().sessions.find((s) => s.state !== 'exited' && !!s.browser?.profile && same(at, { nodeId: s.nodeId, profile: s.browser.profile }))?.name ?? null;

/** What it means that a browser is closed to Lysica, with the session (`holder`) that has it all the same until it is stopped. */
export const closedText = (profile: string, holder: string | null): { title: string; body: string } =>
  profileSwitchText({ name: profile, inUse: holder }, false, (name) => name);

/** Only Fleet's own words say the commander's name: an account's name is shown as it is. An account taken off the list may still be logged in to there, so the names are never said to be all. */
export function openToHer(at: BrowserAt, names: readonly string[], done: () => void): void {
  ui.open({
    kind: 'confirm', title: named('Open this browser to Lysica?'), confirmLabel: 'Open it',
    body: `${named('Lysica can then start a session with the browser')} ${where(at)}, signed in to everything in it, such as ${listed(names)}. You can close it again at any time.`,
    onConfirm: async () => {
      await vault.profileAgents(at.nodeId, at.profile, true);
      const t = profileSwitchText({ name: at.profile, inUse: null }, true, String);
      ui.toast('ok', t.title, t.body);
      done();
    },
  });
}

/** The other way in: an account goes into a browser that is open to her already, so it is asked before it does. `beside`: the accounts there. */
export function addToOpen(at: BrowserAt, name: string, beside: readonly string[], add: () => Promise<void>): void {
  ui.open({
    kind: 'confirm', title: named('This browser is open to Lysica'), confirmLabel: 'Add it there',
    body: `${named('Lysica can already start a session with the browser')} ${where(at)}, signed in to everything in it${beside.length ? `, such as ${listed(beside)}` : ''}. From your first login to ${name} there, she can use that too. To keep it to yourself, pick another browser, or close this one to her first.`,
    onConfirm: add,
  });
}

export async function closeToHer({ nodeId, profile }: Pick<BrowserAt, 'nodeId' | 'profile'>): Promise<void> {
  await vault.profileAgents(nodeId, profile, false);
  const t = closedText(profile, holderOf({ nodeId, profile }));
  ui.toast('ok', t.title, t.body);
}
