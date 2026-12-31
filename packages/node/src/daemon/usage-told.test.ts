// An account whose usage page was told to ask no more for now, and what a node that starts again remembers of its checks (USAGE-PANEL 2 and 3, ADR-047): the clock on a stand-in, then through
// the real Daemon, its state.json and a stub PTY, where the test plays Claude Code's screens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AccountInfo } from '@fleet/protocol';
import type { Checked } from '../accounts/index.ts';
import { sleep } from '../util.ts';
import { BOX, computer, PANEL, until } from './conversation.testkit.ts';
import { ToldToWait } from './probe.ts';
import { UsageClock } from './usage-clock.ts';

const LONG = { timeout: 160_000 }, HOUR = 3_600_000, MIN = 60_000, NOW = Date.parse('2026-01-01T12:00:00Z');
type Computer = ReturnType<typeof computer>;
/** A clock time some minutes from now, as Claude Code writes one: its computer's own. */
const clockIn = (min: number) => { const d = new Date(Date.now() + min * MIN), h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
const limited = (until: string) => `\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n\r\n  ✘ The usage page is rate limited until ${until}.\r\n\r\n  Session\r\n\r\n  ←/→ to switch · r to retry · esc to close`;
/** A page that could not ask: the figure it has is one from before. (Its words are the program's, 2.1.358; it was never seen drawn.) */
const older = (pct: number, said: string) => `\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n\r\n  Current week (all models)\r\n  ██████   ${pct}% used\r\n  Resets Dec 16 at 10pm (UTC)\r\n\r\n  ${said}\r\n\r\n  Session\r\n\r\n  ←/→ to switch · esc to close`;
/** Claude Code number `n` shows its box, is asked for its usage, and shows `page`. */
const plays = async (c: Computer, n: number, page: string) => { await until(() => c.runs.length > n); c.runs[n].prints(BOX); await until(() => c.runs[n].written.includes('\r')); c.runs[n].prints(page); };

test('USAGE-PANEL 2: told to wait, an account is asked at the first look after that and not before, and no guessed hour waits for it; a failure is counted apart, so the log has each once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const at = (min: number) => NOW + min * MIN, logged: Array<[string, number]> = [];
  let answers: Error | null = new ToldToWait(clockIn(40), NOW), asked = 0, kept = 0;
  const clock = new UsageClock({
    accounts: () => [{ id: 'a', status: 'ready', email: null, usage: null } as unknown as AccountInfo], occupied: () => false, shuttingDown: () => false, short: () => false,
    check: async () => { asked++; if (answers) throw answers; }, failed: async (_, error, times) => { logged.push([error.slice(0, 20), times]); }, changed: () => { kept++; },
  }, 15 * MIN);
  const look = async (min: number) => { t.mock.timers.setTime(at(min)); await clock.look(); return asked; };
  assert.deepEqual([await look(0), clock.decides('a'), clock.waits('a') !== null, kept], [1, false, true, 1]);
  assert.deepEqual([await look(16), await look(40)], [1, 1]);
  answers = new ToldToWait(null, at(41));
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

test('USAGE-PANEL 3: what is remembered of a check is written as it ends, whatever else is saved then: a node that is killed, or loses its power, saves nothing more', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR }), kept = () => (JSON.parse(fs.readFileSync(c.state, 'utf8')) as { usageChecks?: Record<string, Checked> }).usageChecks?.acc_1;
  // (What the start itself saves is over by then: it waits 0.2 s, for more to save at once.)
  await sleep(600);
  assert.equal(kept(), undefined);
  d.accounts.usage.told('acc_1', null, new ToldToWait(clockIn(120), Date.now()));
  for (const end = Date.now() + 5000; !kept() && Date.now() < end;) await sleep(20);
  assert.deepEqual(kept(), d.accounts.usage.checks().acc_1);
});

test('USAGE-PANEL 1: an account that its status line had used up stays used up where the page shows an older figure with usage left, limited or not: Fleet sends no work there (ADR-047, 10)', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR }), logged = t.mock.method(console, 'error', () => undefined);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const id of ['acc_1', 'acc_2']) d.accounts.applyUsage(id, { weekPct: 100, weekResetsAt: new Date(Date.now() + 24 * HOUR).toISOString(), observedAt: new Date().toISOString(), source: 'statusline' });
  const before = structuredClone(['acc_1', 'acc_2'].map((id) => d.accounts.must(id)));
  assert.deepEqual(before.map((a) => a.status), ['depleted', 'depleted']);
  const time = clockIn(120), first = d.accounts.usage.look();
  await plays(c, 0, older(97, `Showing last-known usage (rate limited until ${time})`));
  await first;
  const second = d.accounts.usage.look();
  await plays(c, 1, older(97, 'Showing last-known usage'));
  // 16 seconds of it, which only the clock says.
  await sleep(1000);
  t.mock.timers.setTime(Date.now() + 16_000);
  await second;
  assert.deepEqual(['acc_1', 'acc_2'].map((id) => d.accounts.must(id)), before, 'neither is ready, nor read just now');
  assert.deepEqual(logged.mock.calls.map((x) => String(x.arguments[0]).replace(/ \d+ s /, ' n s ')), [
    `[fleet-node] the usage of acc_1 could not be read: It is told to wait: Claude Code says that the usage page is rate limited until ${time}, by its computer's clock. Fleet asks again once that is over`,
    '[fleet-node] the usage of acc_2 could not be read: the usage page could not refresh its figures: after n s it had none, or older ones',
  ]);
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
