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

test('PLAN-ENDED: the accounts page says that a plan has ended or is unpaid, where that is mended and what to press after, and no figure from before it', async () => {
  newPage();
  const depletedReason = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const accounts = [{ id: 'a', nodeId: 'n1', name: 'spare', status: 'depleted', depletedUntil: null, depletedReason, usage: { source: 'probe', observedAt: new Date(-120_000).toISOString(), weekPct: 100 } }] as unknown as AccountInfo[];
  const p = await draw(createElement(AccountsPanel, { nodes: [{ id: 'n1', name: 'mini', online: true }] as unknown as NodeInfo[], accounts, sessions: [] }));
  assert.deepEqual([p.text('account-status'), p.text('account-foot'), p.text('account-week'), /out of usage/.test(p.text('account-row-spare')!)], ['plan ended or unpaid', 'pay or renew at claude.ai/settings/billing, then «Check usage» here', null, false]);
  assert.ok(p.node('account-probe-spare'), 'and that button is there');
  await p.close();
});

test('the accounts page says when each account\'s usage was read, and of one out of usage until when only where that is known', async () => {
  newPage();
  const at = (ms: number) => new Date(ms).toISOString();
  const accounts = [
    { id: 'a', name: 'told', usage: { source: 'statusline', observedAt: at(-120_000), weekPct: 100, weekResetsAt: at(3_600_000) }, depletedUntil: at(3_600_000), status: 'depleted' },
    { id: 'b', name: 'guessed', usage: { source: 'probe', observedAt: at(-120_000), weekPct: 100, weekResetsText: 'Dec 30 at 10pm (UTC)' }, depletedUntil: at(3_600_000), status: 'depleted' },
    { id: 'c', name: 'never', usage: null, status: 'ready' },
  ].map((a) => ({ nodeId: 'n1', ...a })) as unknown as AccountInfo[];
  const p = await draw(createElement(AccountsPanel, { nodes: [{ id: 'n1', name: 'mini', online: true }] as unknown as NodeInfo[], accounts, sessions: [] }));
  assert.match(p.text('account-row-told')!, /until .+ · read 2m ago$/);
  assert.match(p.text('account-row-guessed')!, /resets Dec 30 at 10pm \(UTC\) · read 2m ago$/, 'the hour its computer looks again is a guess');
  assert.doesNotMatch(p.text('account-row-never')!, /read \d|read just/);
  await p.close();
});

test('AUTO-USAGE: figures read hours ago, for their computer is off, keep their number on the accounts page and lose their colour', async () => {
  const account = (hours: number) => ({ id: 'a', nodeId: 'n1', name: 'main', status: 'ready', usage: { source: 'probe', observedAt: new Date(-hours * 3_600_000).toISOString(), weekPct: 95, sessionPct: 40 } }) as unknown as AccountInfo;
  for (const [hours, level, read] of [[0.5, 'high', 'read 30m ago'], [3, 'none', 'read 3h ago']] as const) {
    newPage();
    const p = await draw(createElement(AccountsPanel, { nodes: [{ id: 'n1', name: 'mini', online: false }] as unknown as NodeInfo[], accounts: [account(hours)], sessions: [] }));
    assert.deepEqual([p.text('account-week'), p.props('account-week').className, p.text('account-foot')], ['Week95%', `meter meter-${level}`, read]);
    await p.close();
  }
});
