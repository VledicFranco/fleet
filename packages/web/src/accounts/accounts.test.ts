import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import { AccountsPanel, suggestAccountName } from './index.ts';

test('a new account gets a name not yet taken on that computer', () => {
  const acc = (name: string, nodeId = 'n1') => ({ id: name, name, nodeId }) as AccountInfo;
  const first = suggestAccountName([], 'n1');
  assert.ok(first.length > 0);
  const second = suggestAccountName([acc(first)], 'n1');
  assert.notEqual(second, first);
  assert.equal(suggestAccountName([acc(first, 'other')], 'n1'), first, 'names on another computer do not count');
});

test('H-14 AC-1: the accounts page says what the account\'s card on the map does: no figure that is over, nor when that was to start again', async () => {
  newPage();
  const usage = { source: 'statusline', observedAt: new Date(0).toISOString(), weekPct: 40, weekResetsAt: new Date(3_600_000).toISOString(), weekResetsText: 'Fri 9am', sessionPct: 90, sessionResetsAt: new Date(60_000).toISOString() };
  const accounts = [{ id: 'a', nodeId: 'n1', name: 'spare', status: 'ready', usage }] as unknown as AccountInfo[];
  const p = await draw(createElement(AccountsPanel, { nodes: [{ id: 'n1', name: 'mini', online: true }] as unknown as NodeInfo[], accounts, sessions: [] }));
  const says = () => [p.text('account-week'), p.text('account-session'), /resets Fri 9am/.test(p.text('account-row-spare')!)];
  assert.deepEqual(says(), ['Week40%', '5 hours90%', true]);
  await wait(90_000);
  assert.deepEqual(says(), ['Week40%', '5 hours—', true], 'by itself, without a word from the hub');
  await wait(3_600_000);
  assert.deepEqual(says(), ['Week—', '5 hours—', false]);
  await p.close();
});
