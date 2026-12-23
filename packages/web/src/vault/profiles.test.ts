// The switch of a browser profile on the Vault page (ADR-010 §7) once the owner's accounts are in it (E-5): the same question
// as on the Plugins page before it opens, one click where none is, and none to close it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { ui } from '../data/index.ts';
import { calls, draw, hub, newPage, wait } from '../page.testkit.ts';
import { VaultView } from './index.ts';

const account = (title: string, profile: string, nodeId = 'n') => ({ id: title, title, kind: 'bank', domain: null, purpose: 'x', reach: { by: 'browser', nodeId, node: 'alpha', profile, agents: false, state: 'closed' } });

test('E-5 AC-1: the Vault page opens a browser with the owner\'s accounts in it only after a question that names each, and one without any at once', async () => {
  newPage();
  let agents = false, list: unknown[] = [account('The bank', 'Bank'), account('The cards', 'bank'), account('Elsewhere', 'bank', 'm'), { ...account('Mail', 'bank'), reach: { by: 'plugin' } }];
  hub.set('/api/vault', () => ({ key: 'file', secrets: [] }));
  hub.set('/api/connections', () => ({ connections: list, noDomain: 0, left: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [{ nodeId: 'n', name: 'bank', inUse: null, agents }] }));
  hub.set('/api/vault/profiles/n/bank', (b) => { agents = b.agents === true; return { nodeId: 'n', name: 'bank', agents }; });
  const p = await draw(createElement(VaultView));
  await wait(20);
  const press = async (checked: boolean) => { await p.fire('vault-profile-agents', 'onChange', { target: { checked } }); await wait(20); };
  const sent = () => calls.filter((c) => c.path === '/api/vault/profiles/n/bank').map((c) => c.body.agents);
  await press(true);
  const asked = ui.get().dialog;
  assert.ok(asked?.kind === 'confirm' && /«bank» on .*, signed in to everything in it, such as The bank and The cards\./.test(asked.body), JSON.stringify(asked));
  assert.deepEqual([sent(), p.props('vault-profile-agents').checked], [[], false], 'nothing is open before the yes');
  await act(async () => { await asked.onConfirm(); });
  await wait(20);
  ui.close();
  assert.deepEqual([sent(), p.props('vault-profile-agents').checked], [[true], true]);
  await press(false);
  assert.deepEqual([sent(), ui.get().dialog], [[true, false], null], 'closing asks nothing');
  list = [];
  await press(true);
  assert.deepEqual([sent(), ui.get().dialog], [[true, false, true], null]);
  // Which accounts are in it is not known: it stays closed, and the page says that it did not work.
  await press(false);
  hub.set('/api/connections', () => { throw new Error('no answer'); });
  await press(true);
  assert.deepEqual([sent().length, ui.get().toasts.at(-1)?.title], [4, 'Could not change bank']);
  await p.close();
});
