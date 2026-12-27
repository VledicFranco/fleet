// A session that is started again under another login than it was last started under says so on its own page (docs/spec.md «A handoff and whose conversation it is», ADR-036):
// through the real Daemon and its own state.json, Claude Code played by the test (conversation.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { BOX, computer } from './conversation.testkit.ts';

const FIRST = 'first@example.com', SECOND = 'second@example.com', THIRD = 'third@example.com', NEW = 'c0ffee00-0000-4000-8000-0000000000d1';
/** What was only waiting for an answer that is there goes on. */
const tick = () => new Promise<void>((r) => { setImmediate(r); });
const until = async (what: () => boolean) => { for (let n = 0; n < 250 && !what(); n++) await sleep(20); assert.ok(what()); };
/** What sessions said of it so far: whose page it is on, and all that it says. */
const told = (c: ReturnType<typeof computer>) => c.events.filter((e) => e.kind === 'session.login.changed').map((e) => [e.sessionId, e.data]);

test('a session started again under another login says so once a move, by its account\'s name and with no address: at a restart, a handoff and a start again; under the same login, also on another account, it says nothing', async (t) => {
  const c = computer(t);
  await c.node();
  c.logsIn('acc_1', FIRST);
  c.logsIn('acc_2', SECOND);
  const { id } = await c.spawn('moves'), other = await c.spawn('ended');
  c.said(id);
  c.said(other.id);
  await other.stop();
  let d = await c.node();
  assert.deepEqual(told(c), [], 'its first start, and a restart under the same login');

  c.logsIn('acc_1', THIRD);
  d = await c.node();
  const said: unknown[] = [[id, { account: 'acc_1' }]];
  assert.deepEqual(told(c), said, 'a restart; the session that had ended is not started and says nothing');
  d = await c.node();
  assert.deepEqual(told(c), said, 'the next one, under the same login');

  await c.moves(d.session(id), 'acc_2');
  said.push([id, { account: 'acc_2' }]);
  assert.deepEqual(told(c), said, 'a handoff, as a rotation asks for it too');
  c.logsIn('acc_1', SECOND);
  await c.moves(d.session(id), 'acc_1');
  assert.deepEqual(told(c), said, 'another account of Fleet\'s with the same login');

  await d.revive({ sessionId: other.id });
  said.push([other.id, { account: 'acc_1' }]);
  assert.deepEqual(told(c), said, 'one that had ended under another login, started again');
});

test('an account logged in anew outside Fleet is asked for as a session is started again there or handed to it: it says so then, at that very start', async (t) => {
  const c = computer(t), d = await c.node();
  c.logsIn('acc_1', FIRST);
  c.logsIn('acc_2', FIRST);
  const { id } = await c.spawn('w'), s = d.session(id);
  c.said(id);
  await d.accounts.refresh('acc_2'); // the last that Fleet heard of it
  c.logsIn('acc_1', SECOND);
  await s.stop();
  await d.revive({ sessionId: id });
  assert.deepEqual([told(c), d.accounts.must('acc_1').email], [[[id, { account: 'acc_1' }]], SECOND], 'ended, and started again');
  c.logsIn('acc_2', THIRD);
  await c.moves(s, 'acc_2');
  assert.deepEqual([told(c), d.accounts.must('acc_2').email], [[[id, { account: 'acc_1' }], [id, { account: 'acc_2' }]], THIRD], 'handed over');
  // The transcript cannot be copied: it is started again where it was, and that is asked for as well.
  c.logsIn('acc_2', FIRST);
  fs.rmSync(path.join(c.dir, 'acc_1'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'acc_1'), 'no folder');
  await assert.rejects(c.moves(s, 'acc_1'), /could not copy the conversation/);
  assert.deepEqual([told(c).slice(2), s.info.accountId], [[[id, { account: 'acc_2' }]], 'acc_2']);
});

test('a new session is started at once and knows a moment later whom it was started as: what Fleet had heard before that is no other login', async (t) => {
  const c = computer(t), d = await c.node();
  c.logsIn('acc_1', FIRST);
  await d.accounts.refresh('acc_1');
  c.logsIn('acc_1', SECOND); // outside Fleet, before there was any session
  let answers = () => {};
  d.accounts.authStatus = (...of) => new Promise((r) => { answers = () => r(c.asks(...of)); });
  const s = await c.spawn('new');
  c.said(s.id);
  assert.equal(s.login, FIRST, 'it runs, and nothing waited');
  answers();
  d.accounts.authStatus = c.asks;
  await tick();
  assert.equal(s.login, SECOND);
  await s.stop();
  await d.revive({ sessionId: s.id });
  assert.deepEqual(told(c), []);
});

test('a login check that fails, that says nobody is logged in, or that hangs holds no start back: the address that was known stays, and so does the account; what a slow one says in the end is told at the next start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = computer(t), d = await c.node(), nobody = { loggedIn: false, email: null, plan: null, loginExpiresAt: null };
  c.logsIn('acc_1', FIRST);
  const s = await c.spawn('w'), { id } = s, known = () => { const { status, email } = d.accounts.must('acc_1'); return [status, email]; };
  const again = async () => { c.last().end(1); await d.revive({ sessionId: id }); return [s.info.state, told(c).length, known()]; };
  c.said(id);
  const asUsual = ['spawning', 0, ['ready', FIRST]];
  await tick();
  d.accounts.authStatus = async () => ({ ...nobody, error: 'could not read `claude auth status`: exit 139' });
  assert.deepEqual(await again(), asUsual, 'it fails');
  assert.equal(c.events.filter((e) => e.kind === 'account.refresh.failed').length, 1, 'and that is said');
  d.accounts.authStatus = async () => { throw new Error('no such thing'); };
  assert.deepEqual(await again(), asUsual, 'it throws');
  d.accounts.authStatus = async () => nobody;
  assert.deepEqual(await again(), asUsual, 'nobody is logged in: claude itself shows that, as before');

  let answers = () => {};
  d.accounts.authStatus = (...of) => new Promise((r) => { answers = () => r(c.asks(...of)); });
  c.last().end(1);
  const started = c.runs.length, waits = d.revive({ sessionId: id });
  await tick();
  t.mock.timers.tick(4999);
  await tick();
  assert.equal(c.runs.length, started, 'it waits five seconds for it');
  t.mock.timers.tick(1);
  await waits;
  assert.deepEqual([c.runs.length, s.info.state, told(c).length, known()], [started + 1, 'spawning', 0, ['ready', FIRST]], 'and no longer');
  c.logsIn('acc_1', SECOND);
  answers();
  await tick();
  assert.deepEqual([told(c).length, known()], [0, ['ready', SECOND]], 'the late answer counts');
  d.accounts.authStatus = c.asks;
  assert.deepEqual(await again(), ['spawning', 1, ['ready', SECOND]]);
});

test('an account is asked once for all that start on it at once, and once as the node starts; of two checks the one begun last counts, whichever answers first, and what the account learned meanwhile stays', async (t) => {
  const c = computer(t);
  await c.node();
  c.logsIn('acc_1', FIRST);
  const three = [await c.spawn('a'), await c.spawn('b'), await c.spawn('c')].map((s) => s.id);
  three.forEach((id) => c.said(id));
  c.asked.length = 0;
  let d = await c.node();
  assert.deepEqual([c.asked.sort(), c.runs.length], [['acc_1', 'acc_2'], 6], 'as the node starts: per account, not per session');
  c.runs.slice(-3).forEach((r) => r.end(1));
  c.logsIn('acc_1', SECOND);
  c.asked.length = 0;
  await Promise.all(three.map((sessionId) => d.revive({ sessionId })));
  assert.deepEqual([c.asked, told(c).map(([id]) => id).sort()], [['acc_1'], [...three].sort()]);

  const answers: Array<() => void> = [];
  d.accounts.authStatus = (...of) => { const said = c.asks(...of); return new Promise((r) => { answers.push(() => r(said)); }); };
  const changes = () => c.events.filter((e) => e.kind === 'account.login.changed').map((e) => e.data.email), before = changes();
  const older = d.accounts.asked('acc_1'); // reads SECOND
  c.logsIn('acc_1', THIRD);
  const newer = d.accounts.refresh('acc_1'); // a login through Fleet has ended
  d.accounts.markDepleted('acc_1', 'limit reached');
  answers[1]();
  assert.deepEqual([(await newer).email, (await newer).status], [THIRD, 'depleted'], 'its limit, told as it was asked, is not forgotten');
  answers[0]();
  await older;
  assert.deepEqual([d.accounts.must('acc_1').email, changes().slice(before.length)], [THIRD, [THIRD]], 'and nothing says that it went back');
  d = await c.node();
});

test('a session that is stopped or removed as its start waits for the login check is not brought back, by a revive or a handoff; one that cannot be started is refused before any wait', async (t) => {
  const c = computer(t), d = await c.node();
  const held = async (name: string, start: (id: string) => Promise<unknown>, meanwhile: (id: string) => unknown) => {
    const { id } = await c.spawn(name);
    c.said(id);
    await tick();
    await d.session(id).stop();
    let answers = () => {};
    d.accounts.authStatus = (...of) => new Promise((r) => { answers = () => r(c.asks(...of)); });
    const runs = c.runs.length, over = start(id).then(() => 'started', String);
    await tick();
    await meanwhile(id);
    answers();
    d.accounts.authStatus = c.asks;
    return [await over, c.runs.length - runs];
  };
  const revive = (sessionId: string) => d.revive({ sessionId }), move = (sessionId: string) => d.handoff({ sessionId, toAccountId: 'acc_2' });
  assert.deepEqual(await held('a', revive, () => {}), ['started', 1]);
  for (const [n, meanwhile] of [(id: string) => d.session(id).stop(), (id: string) => d.forget(id)].entries()) {
    assert.deepEqual(await held(`b${n}`, revive, meanwhile), ['Error: the session was stopped as it was being started again', 0]);
    assert.deepEqual(await held(`c${n}`, move, meanwhile), ['Error: the session was stopped during the handoff', 0]);
  }
  assert.deepEqual(await held('d', (id) => Promise.all([revive(id), revive(id)]), () => {}), ['started', 1], 'asked for twice, it is started once');
  // On the way back of a handoff whose conversation could not be copied, which asks for its own account.
  const { id: back } = await c.spawn('back');
  c.said(back);
  fs.rmSync(path.join(c.dir, 'acc_2'), { recursive: true, force: true });
  fs.writeFileSync(path.join(c.dir, 'acc_2'), 'no folder');
  await tick();
  let answers: (() => void) | undefined;
  d.accounts.authStatus = (...of) => (of[1].endsWith('acc_2') ? c.asks(...of) : new Promise((r) => { answers = () => r(c.asks(...of)); }));
  const runs = c.runs.length, moved = c.moves(d.session(back), 'acc_2').then(() => 'moved', String);
  await until(() => answers !== undefined);
  await d.session(back).stop();
  answers!();
  d.accounts.authStatus = c.asks;
  assert.deepEqual([await moved, c.runs.length, d.session(back).info.state], ['Error: the session was stopped during the handoff', runs, 'exited']);

  const { id } = await c.spawn('e');
  await d.session(id).stop();
  d.accounts.load([{ ...d.accounts.must('acc_1'), status: 'needs-login' }]);
  c.asked.length = 0;
  await assert.rejects(revive(id), /login/);
  assert.deepEqual(c.asked, []);
});

/** The checks of this node answer only when told to. */
const slow = (c: ReturnType<typeof computer>, d: Awaited<ReturnType<ReturnType<typeof computer>['node']>>) => {
  const waiting: Array<() => void> = [];
  d.accounts.authStatus = (...of) => new Promise((r) => { waiting.push(() => r(c.asks(...of))); });
  return () => { d.accounts.authStatus = c.asks; for (const answer of waiting.splice(0)) answer(); };
};

test('the login check holds up no handoff: the old claude is ended while it runs, and only the new one\'s start waits for it; from its beginning on a prompt is refused, and one on its way in is said to be cut and never sent', async (t) => {
  const c = computer(t), d = await c.node(), under = /^Error: a handoff of this session is already under way$/;
  c.logsIn('acc_1', FIRST);
  c.logsIn('acc_2', SECOND);
  const s = await c.spawn('w'), first = c.last(), move = () => d.handoff({ sessionId: s.id, toAccountId: 'acc_2' });
  c.said(s.id);
  first.prints(BOX);
  await until(() => s.trust.past && s.info.state === 'idle');
  const answers = slow(c, d), sent = s.submit('one');
  await until(() => first.written.length > 0); // pasted: its Enter follows a moment later
  const moved = move();
  assert.deepEqual(await sent, { accepted: false, cut: true });
  await until(() => s.pty === null);
  const written = [...first.written];
  for (const meanwhile of [() => s.submit('two'), move, () => d.revive({ sessionId: s.id })]) await assert.rejects(meanwhile(), under);
  await assert.rejects(d.accounts.remove('acc_1'), /account has running sessions/, 'its conversation is there');
  await sleep(400); // the Enter would have been due
  assert.deepEqual([first.written, written.includes(KEYS.enter), c.runs.length], [written, false, 1]);
  answers();
  await moved;
  assert.deepEqual([c.runs.length, s.info.accountId, told(c)], [2, 'acc_2', [[s.id, { account: 'acc_2' }]]]);
});

test('between the two claudes of a handoff, as the check still runs: a session that is stopped or removed stays so, one that had ended and is started again stays where it is, one whose new account is removed goes back, and one whose node goes down is resumed by the next', async (t) => {
  const c = computer(t);
  let d = await c.node();
  const held = async (name: string, meanwhile: (id: string) => unknown, ended = false) => {
    const s = await c.spawn(name), { id } = s;
    c.said(id);
    await tick();
    if (ended) await s.stop();
    const answers = slow(c, d), runs = c.runs.length;
    c.last().prints(BOX);
    const over = d.handoff({ sessionId: id, toAccountId: 'acc_2' }).then(() => 'moved', String);
    await until(() => s.pty === null);
    await tick();
    const does = meanwhile(id);
    answers();
    await does;
    return [await over, c.runs.length - runs, s.info.accountId];
  };
  assert.deepEqual(await held('goes', () => {}), ['moved', 1, 'acc_2']);
  assert.deepEqual(await held('stopped', (id) => d.session(id).stop()), ['Error: the session was stopped during the handoff', 0, 'acc_1']);
  assert.equal([...d.sessions.values()].find((s) => s.info.name === 'stopped')!.info.state, 'exited');
  let refused = '';
  const removes = (id: string) => { try { d.forget(id); } catch (e) { refused = String(e); } };
  assert.deepEqual([await held('kept', removes), refused], [['moved', 1, 'acc_2'], 'Error: session is still running; kill it first'], 'no claude runs, and yet it is not over');
  assert.deepEqual(await held('removed', (id) => { const over = d.session(id).stop(); d.forget(id); return over; }), ['Error: the session was stopped during the handoff', 0, 'acc_1']);
  assert.equal([...d.sessions.values()].some((s) => s.info.name === 'removed'), false);
  // Its revive shares no check with the handoff: that one is of the other account.
  assert.deepEqual(await held('revived', (id) => { d.accounts.authStatus = c.asks; return d.revive({ sessionId: id }); }, true), ['Error: the session was started again during the handoff', 1, 'acc_1']);

  assert.deepEqual(await held('down', () => d.shutdown()), ['Error: node is shutting down', 0, 'acc_1']);
  d = await c.node();
  const down = [...d.sessions.values()].find((s) => s.info.name === 'down')!;
  assert.deepEqual([c.how('down'), down.info.accountId, down.pty !== null], [['--resume', down.id], 'acc_1', true]);

  for (const s of d.sessions.values()) if (s.info.accountId === 'acc_2') await s.stop();
  const [said, runs, on] = await held('back', () => d.accounts.remove('acc_2'));
  assert.match(String(said), /^Error: handoff failed: could not copy the conversation to acc_2: /);
  assert.deepEqual([runs, on, c.how('back')[0], fs.existsSync(path.join(c.dir, 'acc_2'))], [1, 'acc_1', '--resume', false]);
});

test('a handoff that is refused before its claude was stopped leaves that one as it was, and a check that nobody waits for: whatever becomes of it is no error', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w'), first = c.last();
  c.said(s.id);
  let fails: (() => void) | undefined;
  d.accounts.authStatus = () => new Promise((_, no) => { fails = () => no(new Error('no such thing')); });
  const refused = d.handoff({ sessionId: s.id, toAccountId: 'acc_2' }).then(() => 'moved', String); // its screen was not seen yet
  await tick();
  assert.ok(fails, 'asked as the handoff begins, and not only between the two claudes');
  d.accounts.load([{ ...d.accounts.must('acc_2'), status: 'needs-login' }]);
  first.prints(BOX);
  assert.match(await refused, /account acc_2 needs login/);
  assert.deepEqual([s.pty !== null, s.handingOff, c.runs.length], [true, false, 1]);
  fails();
  await tick();
  const sent = s.submit('one');
  await until(() => first.written.includes(KEYS.enter));
  s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'one' });
  assert.deepEqual(await sent, { accepted: true });
});

test('a login check that hangs ends with the node, also one that does not end when told to; none is begun as the node goes down, and one that was ended says nothing of its account', async (t) => {
  const c = computer(t), hung: ChildProcess[] = [], up: string[] = [];
  t.after(async () => { for (const p of hung) p.kill('SIGKILL'); });
  const hangs = (d: Awaited<ReturnType<typeof c.node>>) => {
    d.accounts.authStatus = (_, configDir, started) => new Promise((r) => {
      const deaf = configDir.endsWith('acc_2') ? "process.on('SIGTERM', () => {}); " : '';
      const p = spawn(process.execPath, ['-e', `${deaf}console.log('up'); setTimeout(() => {}, 60000)`], { stdio: ['ignore', 'pipe', 'ignore'] });
      p.stdout.once('data', () => up.push(configDir));
      p.once('close', () => r({ loggedIn: false, email: null, plan: null, loginExpiresAt: null, error: 'ended' }));
      hung.push(p);
      started?.(p);
    });
  };
  const how = () => hung.map((p) => p.signalCode), windows = process.platform === 'win32'; // where any signal ends a process
  let d = await c.node();
  const s = await c.spawn('w');
  await s.stop();
  hangs(d);
  const revived = d.revive({ sessionId: s.id }).then(() => 'started', String), asked = d.accounts.refresh('acc_2');
  await until(() => up.length === 2);
  const down = d.shutdown();
  await d.accounts.refresh('acc_1');
  await down;
  assert.deepEqual(how(), ['SIGTERM', windows ? 'SIGTERM' : 'SIGKILL'], 'both are over as the node is');
  assert.match(await revived, /node is shutting down/);
  assert.equal((await asked).status, 'ready');
  assert.deepEqual([c.runs.length, c.events.filter((e) => e.kind === 'account.refresh.failed')], [1, []]);
  // And where it has to go at once.
  d = await c.node();
  hangs(d);
  void d.accounts.refresh('acc_2');
  await until(() => up.length === 3);
  d.forceKill();
  await until(() => how().length === 3 && how()[2] !== null);
  assert.equal(how()[2], 'SIGKILL');
});

test('a session from before this, whose last login nobody knows, says nothing and guesses nothing; from its next start on it is known', async (t) => {
  const c = computer(t);
  await c.node();
  c.logsIn('acc_1', FIRST);
  const { id } = await c.spawn('older');
  c.said(id);
  c.logsIn('acc_1', SECOND);
  await c.older();
  assert.deepEqual(told(c), []);
  c.logsIn('acc_1', THIRD);
  await c.node();
  assert.deepEqual(told(c), [[id, { account: 'acc_1' }]]);
});

test('a login with no address told is none: the last known one stays, and the next that is told is held against it; a conversation begun with nothing in it says nothing, for nothing goes along', async (t) => {
  const c = computer(t);
  await c.node();
  c.logsIn('acc_1', FIRST);
  const { id } = await c.spawn('unsaid');
  c.said(id);
  c.logsIn('acc_1', null);
  let d = await c.node();
  assert.deepEqual(told(c), []);
  c.logsIn('acc_1', SECOND);
  d = await c.node();
  assert.deepEqual(told(c), [[id, { account: 'acc_1' }]]);
  c.clears(d.session(id), id, NEW); // and nothing was said there: its next start begins an empty one
  c.logsIn('acc_1', THIRD);
  await c.node();
  assert.deepEqual([c.how(), told(c).length], [['--session-id', NEW], 1]);
});
