// Fleet's own readings of every account's usage (ADR-043): whose turn it is and what a failure does, on a stand-in; then through the real Daemon and a stub PTY, where the
// test plays Claude Code's `/usage`: what the account says after, and that such a check is on no timeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { BOX, computer } from './conversation.testkit.ts';
import { UsageClock } from './usage-clock.ts';

const EVERY = 900_000, NOW = Date.parse('2026-01-01T12:00:00Z');
function world(t: { mock: { timers: { enable(o: { apis: ['Date']; now: number }): void; setTime(ms: number): void } } }, ids: string[]) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const accounts = ids.map((id) => ({ id, status: 'ready', email: null, usage: null }) as unknown as AccountInfo);
  const w = { accounts, read: [] as string[], failures: [] as Array<[string, number]>, occupied: new Set<string>(), broken: new Set<string>(), down: false, gate: null as Promise<void> | null };
  const clock = new UsageClock({
    accounts: () => w.accounts, occupied: (id) => w.occupied.has(id), shuttingDown: () => w.down,
    check: async (id) => { w.read.push(id); await w.gate; if (w.broken.has(id)) throw new Error('usage panel did not render'); },
    failed: async (id, _, times) => { w.failures.push([id, times]); },
  }, EVERY);
  const after = async (min: number) => { t.mock.timers.setTime(NOW + min * 60_000); w.read = []; await clock.look(); return w.read; };
  return { w, clock, after };
}

test('each account is read when its time comes, one after another, and never two looks at once; the owner\'s own check counts', async (t) => {
  const { w, clock, after } = world(t, ['a', 'b']);
  let go!: () => void;
  w.gate = new Promise((r) => { go = r; });
  const first = clock.look();
  await clock.look();
  assert.deepEqual(w.read, ['a'], 'the second look does nothing, and b waits for a');
  go();
  await first;
  assert.deepEqual(w.read, ['a', 'b']);
  assert.deepEqual(await after(14), []);
  clock.read('b');
  assert.deepEqual(await after(15), ['a']);
  assert.deepEqual(await after(29), ['b']);
});

test('one with a login open, or a hidden session of Fleet\'s that would not end, waits; one that fails is asked later and later, and at once after a new login', async (t) => {
  const { w, after } = world(t, ['a', 'b']);
  w.occupied.add('a');
  w.broken.add('b');
  assert.deepEqual(await after(0), ['b']);
  w.occupied.clear();
  assert.deepEqual(await after(1), ['a'], 'as soon as it is free');
  assert.deepEqual([(await after(15)).includes('b'), (await after(44)).includes('b'), (await after(45)).includes('b')], [true, false, true]);
  assert.deepEqual(w.failures, [['b', 1], ['b', 2], ['b', 3]]);
  w.accounts[1] = { ...w.accounts[1], status: 'needs-login' };
  assert.equal((await after(200)).includes('b'), false, 'nobody is logged in there');
  w.accounts[1] = { ...w.accounts[1], status: 'ready' };
  w.broken.clear();
  assert.equal((await after(201)).includes('b'), true);
  assert.equal((await after(215)).includes('b'), false, 'and it is a quarter of an hour again');
});

test('a node that goes down begins no other, and what it cut short is no failure', async (t) => {
  const { w, clock } = world(t, ['a', 'b']);
  w.broken.add('a');
  let go!: () => void;
  w.gate = new Promise((r) => { go = r; });
  const look = clock.look();
  w.down = true;
  go();
  await look;
  assert.deepEqual([w.read, w.failures], [['a'], []]);
});

const PANEL = '\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n  Current session\r\n  ███   41% used\r\n  Resets 3pm (UTC)\r\n  Current week (all models)\r\n  ██████   72% used\r\n  Resets Dec 16 at 10pm (UTC)\r\n  ←/→ to switch · esc to close';
const until = async (what: () => boolean) => { for (let n = 0; n < 3000 && !what(); n++) await sleep(20); assert.ok(what()); };

test('a node reads an account with nobody asking, in a session of its own that types /usage and nothing else and is on no timeline; asked for by the owner it is', { timeout: 170_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  /** Claude Code in the hidden session: its prompt box, then its panel once that was asked for. */
  const plays = async (n: number) => {
    await until(() => c.runs.length > n);
    const run = c.runs[n];
    run.prints(BOX);
    await until(() => run.written.includes('\r'));
    run.prints(PANEL);
    return run;
  };
  const look = d.accounts.usage.look();
  const runs = [await plays(0), await plays(1)];
  await look;
  for (const id of ['acc_1', 'acc_2']) { const u = d.accounts.must(id).usage; assert.deepEqual([u?.source, u?.weekPct, u?.sessionPct], ['probe', 72, 41], id); }
  for (const r of runs) assert.deepEqual(r.written.filter((x) => x !== '\x1b' && x !== '\r'), ['/usage'], 'no prompt: nothing that spends a token');
  assert.deepEqual(c.events.filter((e) => e.sessionId), [], 'no timeline has it');
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 2, 'not again before its time');
  const asked = d.probeAccount('acc_1');
  await plays(2);
  await asked;
  assert.ok(c.events.some((e) => e.kind === 'session.started'), 'the owner\'s own check is there as before');
});

test('a reading that cannot be had is said once, and whether anybody is still logged in there is asked: that is the owner\'s to mend', { timeout: 170_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  d.accounts.authStatus = async () => ({ loggedIn: false, email: null, plan: null, loginExpiresAt: null });
  const look = d.accounts.usage.look();
  for (const n of [0, 1]) { await until(() => c.runs.length > n); c.runs[n].end(1); }
  await look;
  assert.deepEqual(c.events.filter((e) => e.kind === 'account.usage.unread').length, 2, 'one an account');
  assert.deepEqual(d.accounts.list().map((a) => a.status), ['needs-login', 'needs-login']);
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 2, 'and nobody is asked again until somebody logs in');
});
