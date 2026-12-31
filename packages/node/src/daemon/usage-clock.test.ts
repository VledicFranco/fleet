// Fleet's own readings of every account's usage (ADR-047): whose turn it is and what a failure does, on a stand-in; then through the real Daemon and a stub PTY, where the
// test plays Claude Code's `/usage`: what the account says after, and that such a check is on no timeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { transcriptPath } from '@fleet/claude';
import type { AccountInfo } from '@fleet/protocol';
import { BOX, computer, PANEL, until } from './conversation.testkit.ts';
import { UsageClock } from './usage-clock.ts';

const EVERY = 900_000, NOW = Date.parse('2026-01-01T12:00:00Z');
function world(t: { mock: { timers: { enable(o: { apis: ['Date']; now: number }): void; setTime(ms: number): void } } }, ids: string[]) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const accounts = ids.map((id) => ({ id, status: 'ready', email: null, usage: null }) as unknown as AccountInfo);
  const w = { accounts, read: [] as string[], failures: [] as Array<[string, number]>, occupied: new Set<string>(), broken: new Set<string>(), found: null as string | null, down: false, short: false, gate: null as Promise<void> | null };
  const clock = new UsageClock({
    accounts: () => w.accounts, occupied: (id) => w.occupied.has(id), shuttingDown: () => w.down, short: () => w.short, changed: () => undefined,
    check: async (id) => { w.read.push(id); await w.gate; if (w.broken.has(id)) throw new Error('usage panel did not render'); },
    failed: async (id, _, times) => { w.failures.push([id, times]); if (w.found) w.accounts = w.accounts.map((a) => ({ ...a, email: w.found })); },
  }, EVERY);
  const once = async (min: number) => { t.mock.timers.setTime(NOW + min * 60_000); w.read = []; await clock.look(); return w.read; };
  /** All that are read then, in as many looks as that takes. */
  const after = async (min: number) => { const all: string[] = []; for (let read = await once(min); read.length; read = await once(min)) all.push(...read); return all; };
  return { w, clock, once, after };
}

test('AUTO-USAGE: each account is read when its time comes, one a look, and never two looks at once; the owner\'s own check counts', async (t) => {
  const { w, clock, once, after } = world(t, ['a', 'b']);
  let go!: () => void;
  w.gate = new Promise((r) => { go = r; });
  const first = clock.look();
  await clock.look();
  assert.deepEqual(w.read, ['a'], 'the second look does nothing, and b waits for a');
  go();
  await first;
  assert.deepEqual(w.read, ['a'], 'the computer has its memory back, and an update its quiet moment, before the next');
  assert.deepEqual(await once(0), ['b']);
  assert.deepEqual(await after(14), []);
  clock.read('b', null);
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


test('a node reads an account with nobody asking, in a session of its own that types /usage and nothing else and is on no timeline; asked for by the owner it is', { timeout: 160_000 }, async (t) => {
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
  const first = await plays(0), s = [...d.sessions.values()].find((x) => x.info.role === 'probe')!;
  // What Claude Code may keep of it, beside a conversation of somebody else's.
  const kept = transcriptPath(d.accounts.must('acc_1').configDir, s.info.cwd, s.id), other = path.join(path.dirname(kept), 'other.jsonl');
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  for (const f of [kept, other]) fs.writeFileSync(f, 'x');
  await look;
  const second = d.accounts.usage.look(), runs = [first, await plays(1)];
  await second;
  assert.deepEqual([fs.existsSync(kept), fs.existsSync(other)], [false, true], 'it leaves no conversation behind');
  for (const id of ['acc_1', 'acc_2']) { const u = d.accounts.must(id).usage; assert.deepEqual([u?.source, u?.weekPct, u?.sessionPct], ['probe', 72, 41], id); }
  for (const r of runs) assert.deepEqual(r.written.filter((x) => x !== '\x1b' && x !== '\r'), ['/usage'], 'no prompt: nothing that spends a token');
  assert.equal(c.events.length, 0, 'no timeline has it');
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 2, 'not again before its time');
  const asked = d.probeAccount('acc_1');
  await plays(2);
  await asked;
  assert.ok(c.events.some((e) => e.kind === 'session.started'), 'the owner\'s own check is there as before');
});

test('AUTO-USAGE: a reading that cannot be had is said in the computer\'s log and on no timeline, and whether anybody is still logged in there is asked: that is the owner\'s to mend', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), logged = t.mock.method(console, 'error', () => undefined);
  const fails = async (n: number) => { const look = d.accounts.usage.look(); await until(() => c.runs.length > n); c.runs[n].end(1); await look; };
  d.accounts.authStatus = async () => ({ loggedIn: false, email: null, plan: null, loginExpiresAt: null, error: 'claude: not found' });
  await fails(0);
  assert.deepEqual([c.events.length, d.accounts.must('acc_1').status], [0, 'ready'], 'claude cannot run at all: this too would come again with each check');
  d.accounts.authStatus = async () => ({ loggedIn: false, email: null, plan: null, loginExpiresAt: null });
  await fails(1);
  assert.deepEqual([c.events.length, logged.mock.calls.map((x) => String(x.arguments[0]).replace(/read: .*/, 'read'))], [0, ['acc_1', 'acc_2'].map((a) => `[fleet-node] the usage of ${a} could not be read`)]);
  await d.accounts.refresh('acc_1');
  assert.deepEqual(d.accounts.list().map((a) => a.status), ['needs-login', 'needs-login']);
  await d.accounts.usage.look();
  assert.equal(c.runs.length, 2, 'and nobody is asked again until somebody logs in');
});

test('AUTO-USAGE: while the computer is short of memory none is read, and a guessed hour is waited for again; else a reading says who is back, until it has failed twice in a row', async (t) => {
  const { w, clock, after } = world(t, ['a']);
  assert.equal(clock.decides('a'), true);
  w.short = true;
  assert.deepEqual([await after(0), clock.decides('a')], [[], false]);
  w.short = false;
  w.broken.add('a');
  assert.deepEqual([await after(1), clock.decides('a')], [['a'], true], 'a network that is not there yet, as after a sleep');
  assert.deepEqual([await after(16), clock.decides('a')], [['a'], false]);
  w.broken.clear();
  assert.deepEqual([await after(46), clock.decides('a')], [['a'], true]);
});

test('the owner who asks while Fleet reads by itself gets that reading as theirs: it brings back an account that a notice stopped below 100%', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  for (const id of ['acc_1', 'acc_2']) d.accounts.markDepleted(id, "You've hit your Opus weekly limit");
  const look = d.accounts.usage.look();
  const plays = async (n: number) => { await until(() => c.runs.length > n); c.runs[n].prints(BOX); await until(() => c.runs[n].written.includes('\r')); };
  await plays(0);
  const asked = d.probeAccount('acc_1');
  c.runs[0].prints(PANEL);
  assert.equal((await asked).status, 'ready');
  await look;
  const second = d.accounts.usage.look();
  await plays(1);
  c.runs[1].prints(PANEL);
  await second;
  assert.deepEqual([d.accounts.must('acc_2').status, c.runs.length], ['depleted', 2], 'the one nobody asked for waits for its reset');
});

test('an account is removed also while Fleet reads its usage by itself, and nothing is said of the reading that cut short; the owner\'s own check still holds it', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), logged = t.mock.method(console, 'error', () => undefined);
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  await d.removeAccount('acc_1');
  assert.deepEqual([d.accounts.has('acc_1'), [...d.sessions.values()].some((s) => s.info.accountId === 'acc_1')], [false, false]);
  await look;
  assert.deepEqual([c.events.length, logged.mock.calls.length], [0, 0]);
  const asked = d.probeAccount('acc_2');
  await until(() => c.runs.length > 1);
  await assert.rejects(d.removeAccount('acc_2'), /running sessions/);
  c.runs[1].end(1);
  await assert.rejects(asked);
});

test('one that a failed reading found logged in as somebody else is read at the next look, and only that once', async (t) => {
  const { w, clock, once } = world(t, ['a']);
  w.broken.add('a');
  assert.deepEqual(await once(0), ['a']);
  w.found = 'b@example.com';
  assert.deepEqual(await once(15), ['a']);
  assert.deepEqual(await once(16), ['a']);
  assert.deepEqual(await once(17), []);
  clock.read('a', 'a@example.com');
  assert.deepEqual(await once(18), ['a'], 'the owner\'s own check too read the login before');
});

/** A routine check of acc_1 that has typed /usage and waits for its panel, with a transcript of it on the disk; `looks`: how often its screen was read. */
async function waiting(c: ReturnType<typeof computer>, d: Awaited<ReturnType<ReturnType<typeof computer>['node']>>) {
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  c.runs[0].prints(BOX);
  await until(() => c.runs[0].written.includes('\r'));
  const s = [...d.sessions.values()].find((x) => x.info.role === 'probe')!, kept = transcriptPath(d.accounts.must('acc_1').configDir, s.info.cwd, s.id), screen = s.screen.bind(s), n = { looks: 0 };
  s.screen = () => { n.looks++; return screen(); };
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.writeFileSync(kept, 'x');
  return { look, kept, n };
}

test('a check that waits for its panel is over once its claude is, when the account is removed', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), w = await waiting(c, d);
  await until(() => w.n.looks > 0);
  const before = w.n.looks;
  await d.removeAccount('acc_1');
  assert.ok(w.n.looks - before < 10, `${w.n.looks - before} more looks at a screen that is gone`);
  await w.look;
});

test('AUTO-USAGE: a node that goes down while a check waits for its panel leaves neither a transcript of it nor its folder', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 }), w = await waiting(c, d);
  await d.shutdown();
  assert.deepEqual([fs.existsSync(w.kept), fs.readdirSync(path.join(c.dir, 'data', 'sessions'))], [false, []]);
  await w.look;
  assert.equal(c.events.length, 0);
});

test('a transcript that cannot be deleted does not undo what was read', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  t.mock.method(console, 'error', () => undefined);
  const asked = d.probeAccount('acc_1');
  await until(() => c.runs.length > 0);
  c.runs[0].prints(BOX);
  await until(() => c.runs[0].written.includes('\r'));
  t.mock.method(fs, 'rmSync', () => { throw new Error('EBUSY'); });
  c.runs[0].prints(PANEL);
  assert.equal((await asked).usage?.weekPct, 72);
  t.mock.restoreAll();
});

test('a reader on the account refuses its removal also beside a check of Fleet\'s own, and goes on', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  Object.assign(d.accounts, { platform: 'linux' }); // refused on Windows; its claude is the stub here
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  const answer = d.accounts.read('acc_1', 'text');
  answer.catch(() => undefined);
  await until(() => c.runs.length > 1);
  await assert.rejects(d.removeAccount('acc_1'), /running sessions/);
  assert.equal([...d.sessions.values()].filter((s) => s.pty).length, 2, 'neither was ended');
  c.runs[1].end(1);
  await assert.rejects(answer);
  c.runs[0].end(1);
  await look;
});

test('logged in as somebody else, an account that a notice had stopped is back with the next reading, which shows usage left', { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  c.logsIn('acc_1', 'a@example.com');
  await d.accounts.refresh('acc_1');
  d.accounts.applyUsage('acc_1', { weekPct: 100, weekResetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString(), observedAt: new Date().toISOString(), source: 'statusline' });
  d.accounts.markDepleted('acc_1', "You've hit your weekly limit");
  c.logsIn('acc_1', 'b@example.com');
  const other = await d.accounts.refresh('acc_1');
  assert.deepEqual([other.status, other.usage], ['depleted', null]);
  const look = d.accounts.usage.look();
  await until(() => c.runs.length > 0);
  c.runs[0].prints(BOX);
  await until(() => c.runs[0].written.includes('\r'));
  c.runs[0].prints(PANEL);
  await look;
  assert.deepEqual([d.accounts.must('acc_1').status, d.accounts.must('acc_1').usage?.weekPct], ['ready', 72]);
});

test('logged out in between, an account is ready with somebody else\'s login, whatever the one before was stopped by and for how long', async (t) => {
  const c = computer(t), d = await c.node(), logged = d.accounts.authStatus;
  for (const [id, until] of [['acc_1', 4 * 86_400_000], ['acc_2', -1000]] as const) {
    c.logsIn(id, 'a@example.com');
    await d.accounts.refresh(id);
    d.accounts.applyUsage(id, { weekPct: 100, weekResetsAt: new Date(Date.now() + until).toISOString(), observedAt: new Date(Date.now() - 5000).toISOString(), source: 'statusline' });
    d.accounts.markDepleted(id, "You've hit your weekly limit");
    d.accounts.recover();
    d.accounts.authStatus = async () => ({ loggedIn: false, email: null, plan: null, loginExpiresAt: null });
    assert.equal((await d.accounts.refresh(id)).status, 'needs-login');
    d.accounts.authStatus = logged;
    c.logsIn(id, 'b@example.com');
    const a = await d.accounts.refresh(id);
    assert.deepEqual([a.status, a.usage, a.depletedUntil, a.depletedReason], ['ready', null, null, null], id);
  }
});

for (const answering of [false, true]) test(`a node that goes down waits for no ${answering ? 'answer' : 'prompt'} of a hidden session whose claude has ended: its run is over by then, and a reader's transcript is gone`, { timeout: 160_000 }, async (t) => {
  const c = computer(t), d = await c.node({ usageCheckMs: 3_600_000 });
  Object.assign(d.accounts, { platform: 'linux' }); // refused on Windows; its claude is the stub here
  const over: string[] = [], ends = (what: string) => () => { over.push(what); };
  d.probeAccount('acc_1').then(ends('read'), ends('check'));
  d.accounts.read('acc_2', 'Summarise.').then(ends('answered'), ends('reader'));
  await until(() => c.runs.length > 1);
  const reader = [...d.sessions.values()].find((s) => s.info.accountId === 'acc_2')!, kept = transcriptPath(d.accounts.must('acc_2').configDir, reader.info.cwd, reader.id);
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.writeFileSync(kept, 'x');
  if (answering) {
    const run = c.runs[[...d.sessions.values()].indexOf(reader)], submit = reader.submit.bind(reader);
    let taken = false;
    reader.submit = async (...of) => { const r = await submit(...of); taken = true; return r; };
    run.prints(BOX);
    await until(() => run.written.includes('\r'));
    reader.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'Summarise.', session_id: reader.id });
    await until(() => taken); // from here it waits for its answer alone
  }
  await d.shutdown();
  assert.deepEqual([over.sort(), fs.existsSync(kept)], [['check', 'reader'], false]);
});
