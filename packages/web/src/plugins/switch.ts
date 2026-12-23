// The switch of a browser that keeps the owner's logins (ADR-010 §7), from the account that is in it (E-5): opened to Lysica
// with everything in it, which the question names first; closed at once.
import type { ConnectionInfo } from '@fleet/protocol';
import { profileKey } from '@fleet/protocol/browser';
import { named, ui, vault, wsManager } from '../data/index.ts';
import { profileSwitchText } from '../kit/index.ts';
import { accountsIn, listed, type BrowserAccount } from './place.ts';

export function openToHer(a: BrowserAccount, all: readonly ConnectionInfo[], done: () => void): void {
  const { nodeId, profile, node } = a.reach, inIt = listed(accountsIn(all, nodeId, profile).map((x) => x.title));
  ui.open({
    kind: 'confirm', title: named('Open this browser to Lysica?'), confirmLabel: 'Open it',
    // Only Fleet's own words say the commander's name: an account's name is shown as it is.
    body: `${named('Lysica can then start a session with the browser')} «${profile}» on ${node ?? 'its computer'}, signed in to everything in it: ${inIt}. You can close it here again.`,
    onConfirm: async () => { await vault.profileAgents(nodeId, profile, true); const t = profileSwitchText({ name: profile, inUse: null }, true, String); ui.toast('ok', t.title, t.body); done(); },
  });
}

export async function closeToHer({ reach: { nodeId, profile } }: BrowserAccount): Promise<void> {
  await vault.profileAgents(nodeId, profile, false);
  const holder = wsManager.getState().sessions.find((s) => s.nodeId === nodeId && s.state !== 'exited' && s.browser?.profile && profileKey(s.browser.profile) === profileKey(profile));
  const t = profileSwitchText({ name: profile, inUse: holder?.id ?? null }, false, () => holder?.name ?? '');
  ui.toast('ok', t.title, t.body);
}
