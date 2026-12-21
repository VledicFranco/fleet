// A browser profile's switch with another commander: Fleet's own words say her name, the profile's name keeps its words,
// the word "Lysica" in it too, on the switch and in what the page says once it is changed (UX.md rule 9).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { ui } from '../data/index.ts';
import { draw, hub, newPage } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { VaultView } from './index.ts';

beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

test('the profile switch and its toast say her name in Fleet\'s words and the profile\'s as it is', async () => {
  hub.set('/api/vault', () => ({ key: 'file', secrets: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [{ nodeId: 'n', name: 'Lysica-work', inUse: null, agents: false }] }));
  hub.set('/api/vault/profiles/n/Lysica-work', (b) => ({ nodeId: 'n', name: 'Lysica-work', agents: b.agents }));
  const p = await draw(createElement(VaultView));
  await p.show(createElement(VaultView));
  assert.equal(p.props('vault-profile-agents')['aria-label'], 'Aurora may use Lysica-work');
  await p.fire('vault-profile-agents', 'onChange', { target: { checked: true } });
  const told = ui.get().toasts.at(-1);
  assert.deepEqual([told?.title, told?.body], ['Aurora may use Lysica-work', 'She can start a session signed in with this profile.']);
  await p.close();
});
