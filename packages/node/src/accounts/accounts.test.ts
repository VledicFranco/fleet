import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, Usage } from '@fleet/protocol';
import { afterLimit, afterTurn, afterUsage, loginAfterAuth, underNewLogin, nextCheck, dueForCheck, USAGE_CHECK_MS, type Checked, prepareAccountDir, resetPassed, statusAfterAuth, statuslineCommandOf } from './index.ts';

const acc = (over: Partial<AccountInfo> = {}) => ({ id: 'a', nodeId: 'n', name: 'main', configDir: '/c', status: 'ready', usage: null, ...over }) as AccountInfo;
const usage = (weekPct: number, source: Usage['source'] = 'statusline'): Usage => ({ weekPct, sessionPct: 1, observedAt: '2026-01-01T00:00:00Z', source, weekResetsAt: '2026-01-05T00:00:00Z' });

test('auth status: logged out needs login; a new login is ready unless its usage is spent', () => {
  assert.equal(statusAfterAuth(acc(), false), 'needs-login');
  assert.equal(statusAfterAuth(acc({ status: 'needs-login' }), true), 'ready');
  assert.equal(statusAfterAuth(acc({ status: 'unknown', usage: usage(100) }), true), 'depleted');
  assert.equal(statusAfterAuth(acc({ status: 'depleted' }), true), 'depleted', 'a login does not undo a depletion');
});

test('an account that is logged in as somebody else than before says so once, also with a time without a login between the two; a first login and the same one again say nothing, and one that tells no address keeps the one that was known', () => {
  const after = (known: string | null | undefined, loggedIn: boolean, email: string | null) => { const { email: now, event } = loginAfterAuth(acc({ email: known }), { loggedIn, email }); return [now, event && [event.kind, event.data]]; };
  const first = 'first@example.com', second = 'second@example.com';
  assert.deepEqual(after(first, true, second), [second, ['account.login.changed', { from: first, email: second }]]);
  assert.deepEqual(after(first, false, null), [first, null], 'whose it was is kept for the login that comes next');
  assert.deepEqual([after(undefined, true, first), after(null, true, first), after(first, true, first), after(null, true, null), after(null, false, null)], [[first, null], [first, null], [first, null], [null, null], [null, null]]);
  const unsaid = after(first, true, null);
  assert.deepEqual(unsaid, [first, null]);
  assert.deepEqual(after(unsaid[0] as string, true, second), [second, ['account.login.changed', { from: first, email: second }]], 'and the next address told is held against it');
});

test('usage: 100 % depletes once; only a probe with headroom recovers', () => {
  const spent = afterUsage(acc(), usage(100));
  assert.equal(spent.account.status, 'depleted');
  assert.equal(spent.event?.kind, 'account.depleted');
  assert.equal(afterUsage(spent.account, usage(100)).event, null, 'no second depletion event');
  assert.equal(afterUsage(spent.account, usage(40)).account.status, 'depleted', 'a statusline reading does not recover it');
  const back = afterUsage(spent.account, usage(40, 'probe'));
  assert.deepEqual([back.account.status, back.event?.kind, back.account.depletedUntil], ['ready', 'account.recovered', null]);
});

test('H-14 AC-1: a reading after the reset goes by itself: the full window before it neither depletes the account again nor says when it is back', () => {
  const full: Usage = { sessionPct: 100, sessionResetsAt: '2026-01-01T05:00:00.000Z', weekPct: 40, observedAt: '2026-01-01T04:00:00.000Z', source: 'statusline' };
  const back = acc({ usage: full }), now = new Date('2026-01-01T09:00:00.000Z');
  const read = (u: Partial<Usage>) => afterUsage(back, { observedAt: now.toISOString(), source: 'probe', ...u }, now).account;
  assert.equal(read({ weekPct: 41 }).status, 'ready', 'its five hours were not read, and those of before are over');
  const again = read({ weekPct: 41, sessionPct: 100 });
  assert.deepEqual([again.status, again.depletedUntil], ['depleted', '2026-01-01T10:00:00.000Z'], 'for an hour, not until a time that has passed');
  const week = acc({ usage: { weekPct: 100, weekResetsAt: '2026-01-01T05:00:00.000Z', sessionPct: 40, observedAt: '2026-01-01T04:00:00.000Z', source: 'statusline' } });
  const fresh = afterUsage(week, { observedAt: now.toISOString(), source: 'statusline', sessionPct: 3, sessionResetsAt: '2026-01-01T14:00:00.000Z' }, now).account;
  assert.deepEqual([fresh.status, fresh.usage?.weekPct, fresh.usage?.sessionPct], ['ready', undefined, 3], 'and so of a week that is over, when only the five hours were read');
});

test('AUTO-USAGE: an old full figure drawn again calls no account out of usage that is back, nor one that is out of usage ready', () => {
  const now = new Date('2026-01-01T09:00:00.000Z'), old: Usage = { sessionPct: 100, sessionResetsAt: '2026-01-01T05:00:00.000Z', weekPct: 40, observedAt: now.toISOString(), source: 'statusline' };
  for (const a of [acc({ usage: { ...old, observedAt: '2026-01-01T04:00:00.000Z' } }), acc({ usage: usage(41, 'probe') }), acc({ status: 'depleted', depletedReason: 'usage at 100%', depletedUntil: '2026-01-01T09:30:00.000Z', usage: usage(100, 'probe') })]) {
    assert.deepEqual(afterUsage(a, old, now), { account: a, event: null });
  }
});

const ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
/** An account Claude Code refuses, whose last figures had its week used up, as on the computer where it was first seen. */
const refused = (over: Partial<AccountInfo> = {}) => afterLimit(acc({ usage: usage(100, 'probe'), ...over }), ENDED);

test('PLAN-ENDED: a refused plan names no time at which it ends, and none is made up: no hour brings the account back', () => {
  const a = refused();
  assert.deepEqual([a.status, a.depletedUntil, a.depletedReason], ['depleted', null, ENDED]);
  assert.equal(resetPassed(a, Date.parse('2999-01-01T00:00:00Z')), false);
  assert.deepEqual([afterLimit(a, 'weekly limit').depletedReason, typeof afterLimit(a, 'weekly limit').depletedUntil], ['weekly limit', 'string'], 'one at a limit since is paid for, and comes back by its hour');
});

test('PLAN-ENDED: a check that reads figures ends it, also one nobody asked for; read as used up the account is out of usage until its reset; what a session draws ends nothing', () => {
  for (const routine of [true, false]) {
    const { account, event } = afterUsage(refused(), usage(12, 'probe'), new Date(), routine);
    assert.deepEqual([account.status, account.depletedReason, event?.kind], ['ready', null, 'account.recovered']);
  }
  const { account, event } = afterUsage(refused({ usage: null }), usage(100, 'probe'), new Date('2026-01-01T00:00:00Z'), true);
  assert.deepEqual([account.status, account.depletedReason, account.depletedUntil, event?.kind], ['depleted', 'usage at 100%', '2026-01-05T00:00:00Z', 'account.depleted']);
  for (const pct of [12, 100]) { const drawn = afterUsage(refused({ usage: usage(100) }), { ...usage(pct), observedAt: '2026-01-02T00:00:00Z' }); assert.deepEqual([drawn.account.status, drawn.account.depletedReason, drawn.event], ['depleted', ENDED, null], String(pct)); }
});

test('PLAN-ENDED: a turn that goes through ends it, and is nothing to any other account', () => {
  const { account, event } = afterTurn(refused());
  assert.deepEqual([account.status, account.depletedUntil, account.depletedReason, event], ['ready', null, null, { kind: 'account.recovered', data: { reason: 'a turn went through' } }]);
  for (const a of [acc(), acc({ status: 'needs-login' }), afterLimit(acc(), 'weekly limit')]) assert.deepEqual(afterTurn(a), { account: a, event: null });
});

test('PLAN-ENDED: the same login again says nothing of what was paid; another login is another plan, and ready', () => {
  assert.equal(statusAfterAuth(refused(), true), 'depleted');
  const out = { ...refused({ usage: null }), status: 'needs-login' as const };
  assert.equal(statusAfterAuth(out, true), 'depleted', 'also with a time without a login in between');
  for (const a of [refused(), out]) { const next = underNewLogin(a); assert.deepEqual([statusAfterAuth(next, true), next.depletedReason, next.usage], ['ready', null, null]); }
  assert.deepEqual([underNewLogin(afterLimit(acc(), 'weekly limit')).status, underNewLogin(afterLimit(acc(), 'weekly limit')).depletedReason], ['depleted', 'usage at 100%'], 'one at a limit is read first, as before');
});

test('a limit notice depletes until the reset; the reset passing recovers it', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const a = afterLimit(acc({ usage: usage(90) }), 'weekly limit', now);
  assert.deepEqual([a.status, a.depletedReason], ['depleted', 'weekly limit']);
  assert.equal(resetPassed(a, Date.parse(a.depletedUntil!) - 1), false);
  assert.equal(resetPassed(a, Date.parse(a.depletedUntil!)), true);
  assert.equal(resetPassed(acc(), Date.now()), false);
});

test('account dirs: a new one is private and seeded from the template; an adopted one is used as it is', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-accounts-')));
  try {
    const tpl = path.join(tmp, 'tpl');
    fs.mkdirSync(path.join(tpl, 'skills'), { recursive: true });
    fs.writeFileSync(path.join(tpl, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo hi' } }));
    const dir = prepareAccountDir({ dataDir: tmp, id: 'acc_1', template: tpl, existing: [] });
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.ok(fs.existsSync(path.join(dir, 'skills')));
    assert.equal(statuslineCommandOf(dir), 'echo hi');
    const own = path.join(tmp, 'own');
    fs.mkdirSync(own);
    assert.equal(prepareAccountDir({ dataDir: tmp, id: 'acc_2', adoptConfigDir: own, template: tpl, existing: [] }), own);
    assert.ok(!fs.existsSync(path.join(own, 'settings.json')), 'an adopted dir is never seeded');
    assert.throws(() => prepareAccountDir({ dataDir: tmp, id: 'acc_3', adoptConfigDir: own, existing: [acc({ configDir: own })] }), /already an account/);
    assert.throws(() => prepareAccountDir({ dataDir: tmp, id: 'acc_4', adoptConfigDir: path.join(tmp, 'nope'), existing: [] }), /not found/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('ADR-047: an account is read a quarter of an hour after its last check, or at once where there was none or somebody else is logged in; not while nobody is, or it is not known', () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), MIN = 60_000, at = (min: number) => new Date(now + min * MIN).toISOString();
  const next = (a: Partial<AccountInfo>, last?: Partial<Checked>) => { const n = nextCheck(acc(a), last && { at: now, failed: 0, login: null, ...last }, USAGE_CHECK_MS, now); return n === null || n === 0 ? n : (n - now) / MIN; };
  const probed = (min: number) => ({ usage: { ...usage(40, 'probe'), observedAt: at(min) } });
  assert.equal(next({}), 0, 'never read');
  assert.equal(next(probed(-5)), 10, 'a node that starts again goes by the record');
  assert.equal(next({ usage: { ...usage(40), observedAt: at(-1) } }), 0, 'a statusline says nothing of when /usage was read');
  assert.equal(next(probed(30)), 0, 'the clock was set back');
  assert.equal(next({ usage: { ...usage(40, 'probe'), observedAt: 'x' } }), 0);
  assert.equal(next({ status: 'depleted' }, {}), 15, 'one out of usage as any other');
  for (const status of ['needs-login', 'unknown'] as const) assert.equal(next({ status }), null, status);
  assert.equal(next({ email: 'b@example.com' }, { login: 'a@example.com' }), 0);
  assert.deepEqual([1, 2, 3, 4, 50].map((failed) => next({}, { failed })), [15, 30, 60, 60, 60], 'later and later while it fails, but once an hour');
  const all = [acc({ id: 'late', ...probed(-20) }), acc({ id: 'new' }), acc({ id: 'fresh', ...probed(-1) }), acc({ id: 'later', ...probed(-40) })];
  assert.deepEqual(dueForCheck(all, new Map(), USAGE_CHECK_MS, now), ['new', 'later', 'late'], 'who waited longest first');
});

test('ADR-047: a check nobody asked for brings back only an account whose own figures had it used up; one still used up is not called ready in between', () => {
  const now = new Date('2026-01-01T12:00:00Z'), hour = new Date(now.getTime() + 3_600_000).toISOString();
  const read = (a: AccountInfo, week: number, routine: boolean) => { const r = afterUsage(a, { weekPct: week, sessionPct: 1, observedAt: now.toISOString(), source: 'probe' }, now, routine); return [r.account.status, r.account.depletedUntil, r.event?.kind ?? null]; };
  const spent = acc({ status: 'depleted', depletedUntil: '2026-01-01T12:05:00.000Z', usage: { weekPct: 100, observedAt: '2026-01-01T11:05:00Z', source: 'probe' } });
  const known = () => acc({ ...spent, usage: { ...spent.usage!, weekResetsAt: '2026-01-04T00:00:00.000Z' } });
  const model = acc({ status: 'depleted', depletedUntil: '2026-01-01T12:05:00.000Z', usage: { weekPct: 60, observedAt: '2026-01-01T11:05:00Z', source: 'statusline' }, depletedReason: "You've hit your Opus weekly limit" });
  assert.deepEqual(read(spent, 100, true), ['depleted', hour, null], 'the guess begins anew, and nothing is said twice');
  assert.deepEqual(read(spent, 3, true), ['ready', null, 'account.recovered']);
  const five = acc({ status: 'depleted', depletedUntil: '2026-01-01T12:05:00.000Z', usage: { weekPct: 40, sessionPct: 100, observedAt: '2026-01-01T11:45:00Z', source: 'probe' } });
  const back = afterUsage(five, { weekPct: 41, sessionPct: null, observedAt: now.toISOString(), source: 'probe' }, now, true).account;
  assert.deepEqual([back.status, back.usage?.sessionPct], ['ready', undefined], 'its five hours are on the panel no more: it does not stay used up for good');
  const early = acc({ status: 'depleted', depletedUntil: '2026-01-04T00:00:00.000Z', depletedReason: 'usage at 100%', usage: { weekPct: 3, observedAt: '2026-01-01T11:45:00Z', source: 'statusline' } });
  assert.deepEqual(read(early, 3, true), ['ready', null, 'account.recovered'], 'a statusline of a session there had it lower already');
  assert.deepEqual(read({ ...known(), usage: null, depletedReason: 'usage at 100%' }, 3, true), ['ready', null, 'account.recovered'], 'used up was the login before, whose figures are gone');
  const told = { ...known(), depletedReason: "You've hit your weekly limit" };
  const drawn = afterUsage(told, { weekPct: 3, observedAt: now.toISOString(), source: 'statusline' }, now).account;
  assert.equal(drawn.status, 'depleted', 'a statusline brings none back');
  assert.deepEqual(read(drawn, 3, true), ['ready', null, 'account.recovered'], 'also where a notice had said it as well');
  const out = afterUsage({ ...told, status: 'needs-login' }, { weekPct: 3, observedAt: now.toISOString(), source: 'statusline' }, now).account;
  assert.equal(out.status, 'needs-login');
  const again = { ...out, status: statusAfterAuth(out, true, now.getTime()) };
  assert.equal(again.status, 'depleted');
  assert.deepEqual(read(again, 3, true), ['ready', null, 'account.recovered'], 'also where that came while it was seen logged out');
  assert.deepEqual([statusAfterAuth({ ...model, status: 'needs-login' }, true, now.getTime()), statusAfterAuth({ ...model, status: 'needs-login' }, true, now.getTime() + 3_600_000)], ['depleted', 'ready'], 'a login of the same person ends no limit before its time');
  assert.deepEqual(read(model, 60, true), ['depleted', '2026-01-01T12:05:00.000Z', null], 'perhaps at a limit no figure is about');
  assert.deepEqual(read(model, 60, false), ['ready', null, 'account.recovered'], 'the owner asked');
  assert.deepEqual(read(known(), 100, true), ['depleted', '2026-01-04T00:00:00.000Z', null], 'where the end is known it stays');
});
