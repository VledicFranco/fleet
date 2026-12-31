// An account that Claude Code refuses for its plan, as the page says it: never as one out of usage, which comes back by itself, and with the page of Claude's where it is mended (plan.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, FleetEvent, SessionInfo } from '@fleet/protocol';
import { accountTone, eventText, momentToast, moveFirst, outOfUsage, planTrouble, sessionWords, stuckOnUsage, usageAgain, usageLine, usageSaid } from './index.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z'), ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
const SEAT = "Claude Code can't use your Claude subscription, usually because your organization's payment is past due, its plan has ended, or you don't have a seat that includes Claude Code";
const account = (id: string, more: Partial<AccountInfo> = {}) => ({ id, name: id, nodeId: 'n', status: 'ready', ...more }) as AccountInfo;
/** Refused, its week used up as it was read last, before that. */
const refused = (more: Partial<AccountInfo> = {}) => account('a', { status: 'depleted', depletedUntil: null, depletedReason: ENDED, usage: { weekPct: 100, observedAt: '2026-01-01T09:00:00Z', source: 'probe' }, ...more });
const stopped = { id: 's', name: 'shop', nodeId: 'n', accountId: 'a', role: 'worker', state: 'limited', limitHit: { at: '2026-01-01T11:00:00Z', message: ENDED } } as SessionInfo;

test('PLAN-ENDED: an account whose plan is refused needs the owner and says so in few words, not that it is out of usage nor figures from before', () => {
  assert.deepEqual([accountTone(refused(), true), accountTone(refused(), false), accountTone(refused({ depletedReason: 'usage at 100%' }), true)], ['needs-you', 'unknown', 'quiet']);
  assert.deepEqual([usageLine(refused()), usageSaid(refused(), NOW), outOfUsage(refused(), undefined, NOW), outOfUsage(undefined, ENDED, NOW)], Array(4).fill('plan ended or unpaid'));
  assert.equal(sessionWords(stopped, 'needs-you'), 'plan ended or unpaid');
});

test('PLAN-ENDED: where it is mended is one of Claude\'s own pages, by what the refusal is about, never an address out of its words', () => {
  const pay = (depletedReason: string) => planTrouble({ depletedReason }).pay;
  assert.deepEqual([pay(ENDED), pay(SEAT), pay("Claude Code isn't included in your plan"), pay(`${ENDED} https://example.com/pay`)],
    ['https://claude.ai/settings/billing', 'https://claude.ai/admin-settings/billing', 'https://claude.ai/upgrade', 'https://claude.ai/settings/billing']);
});

test('PLAN-ENDED: a session stopped by it is told to go on once its account is ready, whatever nobody has read since, and until then that its own has to be paid for', () => {
  assert.equal(usageAgain(stopped, refused(), [], NOW), null);
  assert.equal(usageAgain(stopped, account('a', { usage: { weekPct: 12, observedAt: '2026-01-01T09:00:00Z', source: 'probe' } }), [], NOW), 'known');
  assert.equal(usageAgain(stopped, account('a', { usage: { weekPct: 100, weekResetsAt: '2026-01-03T00:00:00Z', observedAt: '2026-01-01T11:30:00Z', source: 'probe' } }), [], NOW), 'maybe', 'paid for, and used up as it was read');
  assert.equal(stuckOnUsage(stopped, [refused(), account('b')], [], NOW), null, 'another takes it on');
  assert.equal(stuckOnUsage(stopped, [refused()], [], NOW)?.says, 'Its computer has no other account. Add one in Claude accounts, or pay for its own (claude.ai/settings/billing) and tell it to go on once that is ready.');
  // Another that is refused is not out of usage either: of one like that, beside others or alone, it is said that none can be used.
  const spent = account('a', { status: 'depleted' }), other = refused({ id: 'b' });
  for (const rest of [[other], [other, account('c', { status: 'depleted' })]]) assert.deepEqual([stuckOnUsage(stopped, [spent, ...rest], [], NOW)?.says.split('.')[0], moveFirst(stopped, [spent, ...rest], NOW)], ['No other account on its computer can be used now', 'None can be used now']);
  assert.deepEqual([stuckOnUsage(stopped, [refused(), account('c', { status: 'depleted' })], [], NOW)?.says.split('.')[0], moveFirst(stopped, [refused(), account('c', { status: 'depleted' })], NOW)], ['No other account on its computer has usage left', 'None has usage left']);
});

test('PLAN-ENDED: the toasts and the timeline say it too', () => {
  const ev = (kind: string, data: object, sessionId: string | null = null) => ({ id: 1, at: '2026-01-01T11:00:00Z', kind, actor: 'node', accountId: 'a', sessionId, data }) as unknown as FleetEvent;
  const title = (e: FleetEvent) => momentToast(e, [stopped], [refused()])?.title;
  assert.deepEqual([title(ev('account.depleted', { reason: ENDED })), title(ev('account.depleted', { reason: 'usage at 100%' })), title(ev('rotation.unavailable', {}, 's'))], ['a cannot be used: plan ended or unpaid', 'a ran out of usage', 'shop stopped: plan ended or unpaid']);
  assert.deepEqual([eventText(ev('account.depleted', { reason: ENDED })), eventText(ev('account.depleted', { reason: "You've hit your weekly limit" }))], ['Account cannot be used: its plan ended or is unpaid', 'Account ran out of usage']);
});
