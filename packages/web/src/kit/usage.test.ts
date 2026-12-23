// Whether another account can take a session on, until when one is used up, and what helps meanwhile (usage.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { canTake, hasUsage, outOfUsage, stuckOnUsage, usageAgain, usageBack, whenText } from './index.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const at = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const account = (id: string, more: Partial<AccountInfo> = {}): AccountInfo => ({ id, nodeId: 'n', status: 'ready', ...more }) as AccountInfo;

test('an account can take a session that is logged in, has usage left and is on the session\'s own computer, as the hub picks it', () => {
  const all = [account('own'), account('free'), account('back', { depletedUntil: at(-1) }), account('spent', { status: 'depleted' }), account('soon', { depletedUntil: at(1) }), account('out', { status: 'needs-login' }), account('new', { status: 'unknown' }), account('away', { nodeId: 'm' })];
  assert.deepEqual(canTake({ nodeId: 'n', accountId: 'own' } as SessionInfo, all, NOW).map((a) => a.id), ['free', 'back']);
  assert.equal(hasUsage(all[0], NOW), true);
});

test('until when: the end of what is used up, of two the later as its computer counts it; Claude Code\'s own words where Fleet has no hour; a guess is never told as known', () => {
  const usage = (u: object) => account('a', { status: 'depleted', depletedUntil: at(1), usage: { observedAt: '', source: 'statusline', ...u } });
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(3), weekPct: 40, weekResetsAt: at(50) }), NOW), whenText(at(3), new Date(NOW)));
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(3), weekPct: 100, weekResetsAt: at(50) }), NOW), whenText(at(50), new Date(NOW)));
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(4), weekPct: 100, weekResetsAt: at(1) }), NOW), whenText(at(4), new Date(NOW)), 'the week ends within the same five hours');
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(4), weekPct: 100 }), NOW), '', 'nobody said when the week ends, and that is what it waits for');
  assert.equal(usageBack(usage({ sessionPct: 100, sessionResetsAt: at(-1) }), NOW), '', 'that hour is over');
  assert.equal(usageBack(usage({ sessionPct: 80, sessionResetsAt: at(3) }), NOW), '', 'the hour Fleet looks again is its own guess');
  assert.equal(outOfUsage(usage({ sessionPct: 100, sessionResetsAt: at(3) }), 'resets 9pm (UTC)', NOW), `out of usage until ${whenText(at(3), new Date(NOW))}`);
  assert.equal(outOfUsage(usage({ weekPct: 100, weekResetsText: 'Dec 16 at 10pm (UTC)' }), '', NOW), 'out of usage · resets Dec 16 at 10pm (UTC)');
  assert.equal(outOfUsage(account('a', { depletedReason: "You've hit your limit · resets 3am (UTC)" }), undefined, NOW), 'out of usage · resets 3am (UTC)');
  assert.equal(outOfUsage(undefined, 'Claude usage limit reached.', NOW), 'out of usage');
});

/** A session that ran out an hour and a minute ago, and its account as the node leaves it: `ready` once `depletedUntil` is past, the hour it guesses where nobody said when a limit ends. */
const RAN_OUT = at(-61 / 60);
const out = (message: string): SessionInfo => ({ id: 's', nodeId: 'n', accountId: 'a', state: 'limited', limitHit: { at: RAN_OUT, message } }) as SessionInfo;
const read = (observedAt: string, u: object, source = 'statusline') => account('a', { depletedUntil: null, usage: { observedAt, source, ...u } as AccountInfo['usage'] });
const WEEKLY = "You've hit your weekly limit · resets Dec 30 at 10pm (UTC)";

test('that an account has usage again is said only where it is known: the hour its computer guessed says nothing', () => {
  const again = (message: string, a: AccountInfo) => usageAgain(out(message), a, NOW);
  // Known: the end that was told is past, or a look at /usage since found some left.
  assert.equal(again(WEEKLY, read(RAN_OUT, { weekPct: 100, weekResetsAt: at(-0.5), sessionPct: 40 })), 'known');
  assert.equal(again("You've hit your session limit · resets 3am (UTC)", read(RAN_OUT, { weekPct: 60, sessionPct: 100, sessionResetsAt: at(-0.5) })), 'known');
  assert.equal(again(WEEKLY, read(at(-0.1), { weekPct: 3, sessionPct: 1 }, 'probe')), 'known');
  // Not: Claude Code's own words are all there is, and they stay.
  for (const [why, a] of [
    ['the limit was hit while the last reading was under 100 %', read(at(-2), { weekPct: 62, sessionPct: 6 })],
    ['a statusline drawn again repeats what it said', read(at(-0.1), { weekPct: 62, sessionPct: 6 })],
    ['a look at /usage tells the end in words alone', read(at(-0.9), { weekPct: 100, weekResetsText: 'Dec 30 at 10pm (UTC)' }, 'probe')],
    ['a look at /usage from before', read(at(-2), { weekPct: 62, sessionPct: 6 }, 'probe')],
    ['the five hours are over, and it was the week', read(RAN_OUT, { weekPct: 99, sessionPct: 100, sessionResetsAt: at(-0.5) })],
    ['the end of an earlier week', read(at(-200), { weekPct: 100, weekResetsAt: at(-30) })],
    ['nothing was ever read', account('a')],
  ] as const) assert.equal(again(WEEKLY, a), null, why);
  // A model's own limit is in no figure Fleet has.
  for (const own of ["You've hit your Opus 5.5 weekly limit · resets Dec 30 at 10pm", 'Opus weekly limit reached ∙ resets Dec 30 at 10pm']) assert.equal(again(own, read(at(-0.1), { weekPct: 3, sessionPct: 1 }, 'probe')), null, own);
  // Nobody said when: it may.
  assert.equal(again('Claude usage limit reached.', read(at(-2), { weekPct: 62 })), 'maybe');
  assert.equal(usageAgain(out(WEEKLY), account('a', { status: 'depleted', depletedUntil: at(1) }), NOW), null);
});

test('out of usage, what helps is told apart: to log an account in, to wait until one is checked, to tell it to go on, or to add one', () => {
  const used = account('a', { status: 'depleted', depletedUntil: at(3), usage: { weekPct: 100, weekResetsAt: at(3), observedAt: RAN_OUT, source: 'statusline' } });
  const when = whenText(at(3), new Date(NOW)), go = `tell it to go on once its own has some again (${when}).`;
  const helps = (own: AccountInfo, ...rest: AccountInfo[]) => { const h = stuckOnUsage(out(WEEKLY), [own, ...rest], NOW); return h && [h.says, h.goOn ?? h.logIn?.id]; };
  const named = (id: string, status: AccountInfo['status'], more: Partial<AccountInfo> = {}) => account(id, { name: id, status, ...more });
  assert.equal(helps(used, named('second', 'ready')), null);
  assert.deepEqual(helps(used, named('third', 'depleted'), named('second', 'needs-login')), [`second is not logged in to Claude. Logged in, it can take this on if it has usage left. Or ${go}`, 'second']);
  assert.deepEqual(helps(used, named('second', 'unknown')), [`second is still being checked: it may be able to take this on. Or ${go}`, undefined]);
  assert.deepEqual(helps(used, named('second', 'depleted')), [`No other account on its computer has usage left. Add one in Claude accounts, or ${go}`, undefined]);
  assert.deepEqual(helps(used, named('away', 'needs-login', { nodeId: 'm' })), [`Its computer has no other account. Add one in Claude accounts, or ${go}`, undefined]);
  assert.deepEqual(helps(named('a', 'needs-login'), named('second', 'needs-login')), ['a is not logged in to Claude. Log it in, then tell it to go on once its own has some again.', 'a']);
  // Its own, an hour later.
  assert.deepEqual(helps(read(at(-0.1), { weekPct: 3 }, 'probe'), named('second', 'needs-login')), ['Its account has usage again: tell it to go on.', true]);
  assert.deepEqual(helps(read(at(-2), { weekPct: 62 })), ['Its computer has no other account. Add one in Claude accounts, or tell it to go on once its own has some again.', undefined], 'when is in the words it stopped with');
  const h = stuckOnUsage(out('Claude usage limit reached.'), [read(at(-2), { weekPct: 62 })], NOW)!;
  assert.deepEqual([h.says, h.goOn], ['Its computer has no other account. Add one in Claude accounts, or tell it to go on: its own may have some again.', true]);
  assert.match(stuckOnUsage(out('Claude usage limit reached.'), [read(at(-0.9), { weekPct: 100, weekResetsText: 'Dec 30 at 10pm (UTC)' }, 'probe')], NOW)!.says, /once its own has some again \(resets Dec 30 at 10pm \(UTC\)\)\.$/);
});
