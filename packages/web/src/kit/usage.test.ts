// Whether another account can take a session on, until when one is used up, and what helps meanwhile (usage.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { canTake, hasUsage, moveFirst, outOfUsage, saidLast, stuckOnUsage, usageAgain, usageBack, usageLevel, usageOld, usageSaid, whenText } from './index.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const at = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const account = (id: string, more: Partial<AccountInfo> = {}): AccountInfo => ({ id, nodeId: 'n', status: 'ready', ...more }) as AccountInfo;

test('an account can take a session that is logged in, has usage left and is on the session\'s own computer, as the hub picks it', () => {
  const all = [account('own'), account('free'), account('back', { depletedUntil: at(-1) }), account('spent', { status: 'depleted' }), account('soon', { depletedUntil: at(1) }), account('out', { status: 'needs-login' }), account('new', { status: 'unknown' }), account('away', { nodeId: 'm' })];
  assert.deepEqual(canTake({ nodeId: 'n', accountId: 'own' } as SessionInfo, all, NOW).map((a) => a.id), ['free', 'back']);
  assert.equal(hasUsage(all[0], NOW), true);
});

test('a figure is calm, a warning from 70% and near its limit from 90%; one nobody read is at no level', () => {
  assert.deepEqual([0, 69.9, 70, 89.9, 90, 100, null, undefined].map((pct) => usageLevel(pct)), ['low', 'low', 'mid', 'mid', 'high', 'high', 'none', 'none']);
});

test('AUTO-USAGE: a figure read longer ago than Fleet waits between two readings stands without its level, and is said with its age', () => {
  const read = (hours: number | null) => account('a', { usage: hours === null ? null : { weekPct: 95, observedAt: at(-hours), source: 'probe' } });
  assert.deepEqual([read(0.3), read(1.1), read(1.5), read(30), read(null)].map((a) => usageOld(a, NOW)), [false, false, true, true, false]);
  assert.equal(usageLevel(95, true), 'none');
  assert.match(usageSaid(read(0.3), NOW), /^Week 95% used, near its limit, read /);
  assert.match(usageSaid(read(3), NOW), /^Week 95% used, read /);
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
  const again = (message: string, a: AccountInfo) => usageAgain(out(message), a, [], NOW);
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
  assert.equal(usageAgain(out(WEEKLY), account('a', { status: 'depleted', depletedUntil: at(1) }), [], NOW), null);
});

const HOURS = "You've hit your session limit · resets 3am (UTC)", WEEK = 7 * 24;
test('the first session to go on draws a reading of the new window over the one that was used up: the others are still told that their account has usage again', () => {
  const again = (message: string, u: object) => usageAgain(out(message), read(at(-0.1), u), [], NOW);
  const hours = { sessionPct: 2, sessionResetsAt: at(4.5) }, week = { weekPct: 1, weekResetsAt: at(WEEK - 0.5) };
  assert.equal(again(HOURS, { ...hours, weekPct: 60, weekResetsAt: at(50) }), 'known');
  assert.equal(again(WEEKLY, { ...hours, ...week }), 'known');
  for (const u of [{ ...hours, weekPct: 60, weekResetsAt: at(50) }, { sessionPct: 40, sessionResetsAt: at(1), ...week }]) assert.equal(again("You've hit your limit · resets 3am (UTC)", u), 'known', 'it does not say which: somebody was answered since, and nothing is used up');
  // The window it ran out in is over by its own end, read before the last of it was used.
  assert.equal(again(HOURS, { sessionPct: 97, sessionResetsAt: at(-0.5) }), 'known');
  for (const [why, message, u] of [
    ['a statusline drawn again repeats the old window', HOURS, { sessionPct: 97, sessionResetsAt: at(3.9) }],
    ['the same of the week', WEEKLY, { weekPct: 97, weekResetsAt: at(50) }],
    ['a new five hours says nothing of the week', WEEKLY, { ...hours, weekPct: 99, weekResetsAt: at(50) }],
    ['the week is used up now', HOURS, { ...hours, weekPct: 100, weekResetsAt: at(50) }],
    ['a model\'s own limit', "You've hit your Opus 5.5 weekly limit · resets Dec 30 at 10pm", { ...hours, ...week }],
    ['a window from before it ran out', HOURS, { sessionPct: 97, sessionResetsAt: at(-2) }],
  ] as const) assert.equal(again(message, u), null, why);
});

test('its account ran out once more, as another session was told: until that is over too, nothing says that it has usage again, and the hour is that one\'s', () => {
  const fresh = read(at(-0.1), { sessionPct: 97, sessionResetsAt: at(4.5) });
  const later = (message: string, more: object = {}) => ({ ...out(message), id: 'later', limitHit: { at: at(-0.4), message }, ...more }) as SessionInfo;
  const stuck = (...others: SessionInfo[]) => { const h = stuckOnUsage(out(HOURS), [fresh], [out(HOURS), ...others], NOW)!; return [h.goOn ?? false, h.says]; };
  const again = "You've hit your session limit · resets 8am (UTC)";
  assert.deepEqual(stuck(), [true, 'Its account has usage again: tell it to go on.']);
  assert.deepEqual(stuck(later(again)), [false, 'Its computer has no other account. Add one in Claude accounts, or tell it to go on once its own has some again (resets 8am (UTC)).']);
  assert.equal(saidLast(out(HOURS), [later(again)]), again);
  // Not: on another account, since told to go on, before this one, or a model's own.
  for (const other of [later(again, { accountId: 'b' }), later(again, { limitHit: null }), later(WEEKLY, { limitHit: { at: at(-9), message: WEEKLY } }), later("You've hit your Opus 5.5 weekly limit · resets Dec 30 at 10pm")]) assert.equal(stuck(other)[0], true, JSON.stringify(other));
  // Both are over once the window they ran out in is.
  assert.equal(usageAgain(out(HOURS), read(at(-0.2), { sessionPct: 97, sessionResetsAt: at(-0.1) }), [later(again)], NOW), 'known');
});

test('a look at /usage that found it used up is newer than the hour a statusline gave before: that hour is over, and nothing is known of the next', () => {
  const a = read(at(-0.2), { sessionPct: 100, sessionResetsAt: at(-0.5), sessionResetsText: '4pm (UTC)' }, 'probe');
  assert.equal(usageAgain(out(HOURS), a, [], NOW), null);
  assert.equal(outOfUsage(a, '', NOW), 'out of usage · resets 4pm (UTC)');
});

test('«Move to» says first that Fleet picks the account, or why there is none to pick: used up is not the same as logged out', () => {
  const first = (...rest: AccountInfo[]) => moveFirst({ nodeId: 'n', accountId: 'a' }, [account('a'), account('away', { nodeId: 'm' }), ...rest], NOW);
  const spent = account('b', { status: 'depleted' });
  assert.equal(first(), 'No other account');
  assert.equal(first(spent), 'None has usage left');
  assert.equal(first(spent, account('c', { depletedUntil: at(1) })), 'None has usage left');
  for (const status of ['needs-login', 'unknown'] as const) assert.equal(first(spent, account('c', { status })), 'None is ready now', status);
  assert.equal(first(spent, account('c')), 'Most headroom');
});

test('out of usage, what helps is told apart: to log an account in, to wait until one is checked, to tell it to go on, or to add one', () => {
  const used = account('a', { status: 'depleted', depletedUntil: at(3), usage: { weekPct: 100, weekResetsAt: at(3), observedAt: RAN_OUT, source: 'statusline' } });
  const when = whenText(at(3), new Date(NOW)), go = `tell it to go on once its own has some again (${when}).`;
  const helps = (own: AccountInfo, ...rest: AccountInfo[]) => { const h = stuckOnUsage(out(WEEKLY), [own, ...rest], [], NOW); return h && [h.says, h.goOn ?? h.logIn?.id]; };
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
  const h = stuckOnUsage(out('Claude usage limit reached.'), [read(at(-2), { weekPct: 62 })], [], NOW)!;
  assert.deepEqual([h.says, h.goOn], ['Its computer has no other account. Add one in Claude accounts, or tell it to go on: its own may have some again.', true]);
  assert.match(stuckOnUsage(out('Claude usage limit reached.'), [read(at(-0.9), { weekPct: 100, weekResetsText: 'Dec 30 at 10pm (UTC)' }, 'probe')], [], NOW)!.says, /once its own has some again \(resets Dec 30 at 10pm \(UTC\)\)\.$/);
});
