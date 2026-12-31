// An account whose usage page was told to ask no more for now, and what a node that starts again remembers of its checks (USAGE-PANEL 2 and 3, ADR-047): the clock on a stand-in, then through
// the real Daemon, its state.json and a stub PTY, where the test plays Claude Code's screens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { BOX, computer, PANEL, until } from './conversation.testkit.ts';
import { ToldToWait } from './probe.ts';
import { UsageClock } from './usage-clock.ts';

const LONG = { timeout: 160_000 }, HOUR = 3_600_000, MIN = 60_000, NOW = Date.parse('2026-01-01T12:00:00Z');
type Computer = ReturnType<typeof computer>;
/** A clock time some minutes from now, as Claude Code writes one: its computer's own. */
const clockIn = (min: number) => { const d = new Date(Date.now() + min * MIN), h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
const limited = (until: string) => `\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n\r\n  ✘ The usage page is rate limited until ${until}.\r\n\r\n  Session\r\n\r\n  ←/→ to switch · r to retry · esc to close`;
/** Claude Code number `n` shows its box, is asked for its usage, and shows `page`. */
const plays = async (c: Computer, n: number, page: string) => { await until(() => c.runs.length > n); c.runs[n].prints(BOX); await until(() => c.runs[n].written.includes('\r')); c.runs[n].prints(page); };

test('USAGE-PANEL 2: told to wait, an account is asked at the first look after that and not before, and no guessed hour waits for it; a failure is counted apart, so the log has each once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const at = (min: number) => NOW + min * MIN, logged: Array<[string, number]> = [];
  let answers: Error | null = new ToldToWait('12:40pm', at(41)), asked = 0, kept = 0;
  const clock = new UsageClock({
    accounts: () => [{ id: 'a', status: 'ready', email: null, usage: null } as unknown as AccountInfo], occupied: () => false, shuttingDown: () => false, short: () => false,
    check: async () => { asked++; if (answers) throw answers; }, failed: async (_, error, times) => { logged.push([error.slice(0, 20), times]); }, changed: () => { kept++; },
  }, 15 * MIN);
  const look = async (min: number) => { t.mock.timers.setTime(at(min)); await clock.look(); return asked; };
  assert.deepEqual([await look(0), clock.decides('a'), clock.waits('a') !== null, kept], [1, false, true, 1]);
  assert.deepEqual([await look(16), await look(40)], [1, 1]);
  answers = new ToldToWait(null, null);
  assert.deepEqual([await look(41), await look(100), await look(101)], [2, 2, 3], 'with no time that can be read, an hour');
  answers = new Error('the usage page did not come');
  assert.deepEqual([await look(161), clock.decides('a'), await look(175), await look(176)], [4, true, 4, 5]);
  assert.deepEqual(logged, [['It is told to wait: ', 1], ['It is told to wait: ', 2], ['It is told to wait: ', 3], ['the usage page did n', 1], ['the usage page did n', 2]]);
  answers = null;
  assert.deepEqual([await look(206), clock.waits('a'), clock.checks().a], [6, null, { at: at(206), failed: 0, login: null }]);
});

test('USAGE-PANEL 3: a node that starts again waits as long as the one before would have, and its log, which has no word of that one\'s failures, says the first of its own', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const logged: number[] = [];
  const clock = new UsageClock({
    accounts: () => [{ id: 'a', status: 'ready', email: null, usage: null } as unknown as AccountInfo], occupied: () => false, shuttingDown: () => false, short: () => false,
    check: async () => { throw new Error('the usage page did not come'); }, failed: async (_, __, times) => { logged.push(times); }, changed: () => undefined,
  }, 15 * MIN);
  clock.load('a', { at: NOW - 5 * MIN, failed: 3, login: null });
  for (const min of [0, 54, 55, 115]) { t.mock.timers.setTime(NOW + min * MIN); await clock.look(); logged.push(min); }
  assert.deepEqual(logged, [0, 54, 1, 55, 5, 115]);
  assert.equal(clock.checks().a.failed, 5);
});

test('USAGE-PANEL 2: the owner who asks is told so in words, and asked again before that time is over no claude is started; by itself Fleet asks the others and not that one', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR }), logged = t.mock.method(console, 'error', () => undefined), time = clockIn(120);
  const asked = d.probeAccount('acc_1'), says = new RegExp(`^Error: It is told to wait: Claude Code says that the usage page is rate limited until ${time}, by its computer's clock\\. Fleet asks again once that is over$`);
  await Promise.all([assert.rejects(asked, says), plays(c, 0, limited(time))]);
  await assert.rejects(d.probeAccount('acc_1'), says);
  assert.equal(c.runs.length, 1);
  const look = d.accounts.usage.look();
  await plays(c, 1, PANEL);
  await look;
  await d.accounts.usage.look();
  assert.deepEqual([d.accounts.must('acc_2').usage?.weekPct, c.runs.length], [72, 2]);
  assert.deepEqual([d.accounts.must('acc_1').status, d.accounts.must('acc_1').usage, logged.mock.calls.length], ['ready', null, 0], 'nothing of the account is another for it');
  assert.deepEqual(c.runs[0].written, ['/usage', '\r', '\x1b'], 'no r, and it leaves with Esc');
  assert.deepEqual(c.runs.map((r) => [r.opts.cols, r.opts.rows]), [[120, 100], [120, 100]], 'a terminal that the whole page has room in');
  // Somebody else's login there was told nothing.
  c.logsIn('acc_1', 'b@example.com');
  await d.accounts.refresh('acc_1');
  const other = d.probeAccount('acc_1');
  await plays(c, 2, PANEL);
  assert.equal((await other).usage?.weekPct, 72);
});

test('USAGE-PANEL 3: a node that starts again asks nobody who was asked a moment ago: not one whose check failed, nor one whose figures a status line told since, nor one that is to wait', LONG, async (t) => {
  const c = computer(t), logged = t.mock.method(console, 'error', () => undefined);
  let d = await c.node({ usageCheckMs: HOUR });
  const first = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  c.runs[0].end(1);
  await first;
  const second = d.accounts.usage.look();
  await plays(c, 1, PANEL);
  await second;
  d.accounts.applyUsage('acc_2', { weekPct: 73, weekResetsAt: new Date(Date.now() + 24 * HOUR).toISOString(), observedAt: new Date().toISOString(), source: 'statusline' });
  assert.match(String(logged.mock.calls.map((x) => x.arguments[0])), /^\[fleet-node\] the usage of acc_1 could not be read: claude ended before its prompt was there$/);
  d = await c.node({ usageCheckMs: HOUR });
  assert.equal(d.accounts.must('acc_2').usage?.source, 'statusline');
  await d.accounts.usage.look();
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 2);
  // Told to wait, it holds over a start too, for the owner as well.
  const time = clockIn(120), asked = d.probeAccount('acc_1');
  await Promise.all([assert.rejects(asked, /told to wait/), plays(c, 2, limited(time))]);
  d = await c.node({ usageCheckMs: 1 });
  await assert.rejects(d.probeAccount('acc_1'), new RegExp(`until ${time}`));
  assert.equal(d.accounts.usage.decides('acc_1'), false);
});
