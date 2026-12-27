import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, Usage } from '@fleet/protocol';
import { afterLimit, afterUsage, loginAfterAuth, prepareAccountDir, resetPassed, statusAfterAuth, statuslineCommandOf } from './index.ts';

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
