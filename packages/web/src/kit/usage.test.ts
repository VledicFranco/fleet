// Whether another account can take a session on, and until when one is used up (usage.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { canTake, hasUsage, outOfUsage, usageBack, whenText } from './index.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const at = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const account = (id: string, more: Partial<AccountInfo> = {}): AccountInfo => ({ id, nodeId: 'n', status: 'ready', ...more }) as AccountInfo;

test('an account can take a session that is logged in, has usage left and is on the session\'s own computer, as the hub picks it', () => {
  const all = [account('own'), account('free'), account('back', { depletedUntil: at(-1) }), account('spent', { status: 'depleted' }), account('soon', { depletedUntil: at(1) }), account('out', { status: 'needs-login' }), account('new', { status: 'unknown' }), account('away', { nodeId: 'm' })];
  assert.deepEqual(canTake({ nodeId: 'n', accountId: 'own' } as SessionInfo, all, NOW).map((a) => a.id), ['free', 'back']);
  assert.equal(hasUsage(all[0], NOW), true);
});

test('until when: the end of what is used up, the week\'s before the five hours\'; Claude Code\'s own words where Fleet has no hour; a guess is never told as known', () => {
  const usage = (u: object) => account('a', { status: 'depleted', depletedUntil: at(1), usage: { observedAt: '', source: 'statusline', ...u } });
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(3), weekPct: 40, weekResetsAt: at(50) }), NOW), whenText(at(3), new Date(NOW)));
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(3), weekPct: 100, weekResetsAt: at(50) }), NOW), whenText(at(50), new Date(NOW)));
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(-1) }), NOW), '', 'that hour is over');
  assert.equal(usageBack(usage({ sessionPct: 80, sessionResetsAt: at(3) }), NOW), '', 'the hour Fleet looks again is its own guess');
  assert.equal(outOfUsage(usage({ sessionPct: 100, sessionResetsAt: at(3) }), 'resets 9pm (UTC)', NOW), `out of usage until ${whenText(at(3), new Date(NOW))}`);
  assert.equal(outOfUsage(usage({ weekPct: 100, weekResetsText: 'Dec 16 at 10pm (UTC)' }), '', NOW), 'out of usage · resets Dec 16 at 10pm (UTC)');
  assert.equal(outOfUsage(account('a', { depletedReason: "You've hit your limit · resets 3am (UTC)" }), undefined, NOW), 'out of usage · resets 3am (UTC)');
  assert.equal(outOfUsage(undefined, 'Claude usage limit reached.', NOW), 'out of usage');
});
