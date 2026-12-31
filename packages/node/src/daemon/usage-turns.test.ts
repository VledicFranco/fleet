// What stands beside a reading of an account's usage (ADR-047), through the real Daemon and a stub PTY: other readings, a login, the owner's sessions, a change of
// login, an hour that was only guessed. The test plays Claude Code's screens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOX, computer, PANEL, until } from './conversation.testkit.ts';

const HOUR = 3_600_000, LONG = { timeout: 160_000 };
type Computer = ReturnType<typeof computer>;
const checksOf = (d: Awaited<ReturnType<Computer['node']>>) => [...d.sessions.values()].filter((s) => s.info.role === 'probe' && s.pty).map((s) => s.info.accountId);
/** Claude Code number `n` shows its box, is asked for its usage, and shows it. */
const plays = async (c: Computer, n: number, panel = PANEL) => {
  await until(() => c.runs.length > n);
  c.runs[n].prints(BOX);
  await until(() => c.runs[n].written.includes('\r'));
  c.runs[n].prints(panel);
};
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

test('AUTO-USAGE: one reading at a time on a computer, whoever asks: the next has its turn after it, and Fleet\'s own looks wait', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR }), most: number[] = [];
  const asked = [d.probeAccount('acc_1'), d.probeAccount('acc_2'), d.probeAccount('acc_1')];
  await until(() => c.runs.length > 0);
  await d.accounts.usage.look();
  most.push(checksOf(d).length);
  await plays(c, 0);
  await until(() => c.runs.length > 1);
  most.push(checksOf(d).length);
  await plays(c, 1);
  assert.deepEqual((await Promise.all(asked)).map((a) => [a.id, a.usage?.weekPct]), [['acc_1', 72], ['acc_2', 72], ['acc_1', 72]]);
  assert.deepEqual([most, c.runs.length], [[1, 1], 2]);
});

test('AUTO-USAGE: a login that is opened ends the reading on that account, and none begins there while its page is open; closed, it is read', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR }), logged = t.mock.method(console, 'error', () => undefined);
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  const [page, again] = await Promise.all([d.accounts.login('acc_1'), d.accounts.login('acc_1')]);
  await look;
  assert.deepEqual([page.id === again.id, page.role, checksOf(d)], [true, 'login', []], 'one page, and nothing beside it');
  assert.deepEqual([c.runs.length, logged.mock.calls.length], [2, 0], 'that it was cut short is no failure');
  await assert.rejects(d.probeAccount('acc_1'), /^Error: a login of acc_1 is already under way: finish or close it first$/);
  const second = d.accounts.usage.look();
  await plays(c, 2);
  await second;
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 3, 'its time has come, and it waits');
  c.runs[1].end();
  const third = d.accounts.usage.look();
  await plays(c, 3);
  await third;
  assert.equal(d.accounts.must('acc_1').usage?.weekPct, 72);
  assert.deepEqual(c.runs[1].written, [], 'nothing was typed in the login');
});

test('AUTO-USAGE: a check that waits for its turn when a login is opened there never begins, and one asked for after the login is its own', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR });
  const first = d.probeAccount('acc_1'), waits = d.probeAccount('acc_2');
  waits.catch(() => undefined);
  await until(() => c.runs.length > 0);
  await d.accounts.login('acc_2');
  c.runs[1].end();
  const later = d.probeAccount('acc_2');
  await plays(c, 0);
  await first;
  await assert.rejects(waits, /^Error: the check of its usage was ended: a login is already under way there$/);
  await plays(c, 2);
  assert.deepEqual([(await later).usage?.weekPct, c.runs.length], [72, 3]);
});

test('AUTO-USAGE: a check whose claude does not end holds up no login, and what it still shows counts for nothing', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR });
  t.mock.method(console, 'error', () => undefined);
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  c.runs[0].prints(BOX);
  await until(() => c.runs[0].written.includes('\r'));
  const stop = t.mock.method([...d.sessions.values()][0], 'stop', async () => { throw new Error('the stop failed: its claude is still running'); });
  assert.equal((await d.accounts.login('acc_1')).role, 'login');
  assert.deepEqual([c.runs.length, checksOf(d)], [2, ['acc_1']], 'the login is there, and the check too');
  stop.mock.restore();
  c.runs[0].prints(PANEL);
  await look;
  assert.deepEqual([d.accounts.must('acc_1').usage, checksOf(d)], [null, []]);
});

test('AUTO-USAGE: a reading takes no place of a session, types into none, and starts nothing the account has configured', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR, maxSessions: 2 }), mine = await c.spawn('at-work');
  c.runs[0].prints(BOX);
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 1);
  await c.spawn('beside');
  await assert.rejects(c.spawn('third'), /cap/, 'the two workers alone fill the computer');
  await plays(c, 1);
  await look;
  assert.deepEqual([c.runs[0].written, mine.info.state, mine.info.accountId, d.accounts.must('acc_1').usage?.weekPct], [[], 'idle', 'acc_1', 72]);
  const { args, env } = c.runs[1].opts;
  assert.deepEqual([args.includes('--strict-mcp-config'), args.includes('--mcp-config'), args.includes('--append-system-prompt')], [true, false, false]);
  assert.deepEqual([env?.CLAUDE_CODE_SKIP_PROMPT_HISTORY, env?.DISABLE_AUTOUPDATER], ['1', '1']);
  assert.deepEqual([c.runs[0].opts.args.includes('--strict-mcp-config'), c.runs[0].opts.env?.CLAUDE_CODE_SKIP_PROMPT_HISTORY], [false, undefined], 'a session of the owner\'s has all of it');
});

test('AUTO-USAGE: figures read while somebody else logged in are nobody\'s: they are dropped, and it is read again', LONG, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: HOUR });
  t.mock.method(console, 'error', () => undefined);
  c.logsIn('acc_1', 'first@example.com');
  await d.accounts.refresh('acc_1');
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  c.logsIn('acc_1', 'second@example.com');
  await d.accounts.refresh('acc_1');
  await plays(c, 0);
  await look;
  assert.equal(d.accounts.must('acc_1').usage, null);
  // The one that waited longer goes first; then it is its turn.
  for (const n of [1, 2]) { const next = d.accounts.usage.look(); await plays(c, n); await next; }
  assert.deepEqual([d.accounts.must('acc_1').email, d.accounts.must('acc_1').usage?.weekPct], ['second@example.com', 72]);
});

test('AUTO-USAGE: after a sleep an account whose end was only guessed is not called ready by the hour: a reading says it; where none can be had, or the end was told, the hour does', LONG, async (t) => {
  const c = computer(t), spent = { status: 'depleted' as const, depletedReason: 'usage at 100%', depletedUntil: ago(HOUR) };
  const figures = { weekPct: 100, observedAt: ago(2 * HOUR), source: 'probe' as const };
  let d = await c.node({ usageCheckMs: HOUR / 4 });
  t.mock.method(console, 'error', () => undefined);
  const set = (over: object) => d.accounts.load(d.accounts.list().map((a) => ({ ...a, ...spent, usage: figures, ...over })));
  const now = () => { d.accounts.recover(); return d.accounts.must('acc_1').status; };
  set({});
  assert.equal(now(), 'depleted');
  const look = d.accounts.usage.look();
  await plays(c, 0, PANEL.replace('72%', '100%'));
  await look;
  assert.deepEqual([d.accounts.must('acc_1').status, Date.parse(d.accounts.must('acc_1').depletedUntil!) > Date.now()], ['depleted', true], 'still used up: no work was sent there');
  set({ usage: { ...figures, weekResetsAt: spent.depletedUntil } });
  assert.equal(now(), 'ready', 'Claude Code said when: nobody has to look');
  set({ usage: { ...figures, weekPct: 60 }, depletedReason: 'You\'ve hit your Opus weekly limit' });
  assert.equal(now(), 'ready', 'a notice\'s hour, which no reading ends');
  set({});
  await d.accounts.login('acc_1');
  assert.equal(now(), 'ready', 'a login left open keeps it from being read');
  d = await c.node();
  set({});
  assert.equal(now(), 'ready', 'none is read by itself here');
});
