// N-14: what the node answers and shows once a stop is over, through the real Daemon. A process that nothing ends is a stub, since
// no system has one to order; the one that ignores the hang-up is real, in a real terminal, on Windows too.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { format } from 'node:util';
import { KEYS, type AccountInfo, type NodeToHub } from '@fleet/protocol';
import { isAlive, nodePtySpawner, type PtyExit, type PtyOptions, type PtyProcess } from '@fleet/terminal';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';
import { AccountBook, type AccountHost } from './account-book.ts';
import { Daemon } from './daemon.ts';
import { dispatchRpc, rpcAnswer } from './rpc.ts';

interface Stub extends PtyProcess { account: string; asked: string[]; written: string[]; obeys: boolean; draw(screen: string): void; end(): void }

/** Claude Code's prompt box. */
const BOX = `${'─'.repeat(60)}\r\n❯ \r\n${'─'.repeat(60)}`;
/** Its question whether to trust its folder, before it is ready. */
const TRUST = ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n enter to confirm · esc to cancel';
/** `ms` long, counted in looks of 20 ms: a busy computer looks later and waits longer. */
const until = async (what: () => boolean, ms = 10_000) => { for (let n = 0; n < ms / 20 && !what(); n++) await sleep(20); };

/** A process that ends only where it `obeys`. Pids past any real one: a stop looks its pid up on the real computer. */
function stubs() {
  const all: Stub[] = [];
  const spawner = (o: PtyOptions): PtyProcess => {
    const exits = new Set<(e: PtyExit) => void>();
    let exit: PtyExit | null = null, print = (_: string) => {};
    const p: Stub = {
      account: path.basename(o.env.CLAUDE_CONFIG_DIR ?? ''), asked: [], written: [], obeys: false, pid: 2 ** 24 + all.length, get exit() { return exit; }, write(d) { p.written.push(d); }, draw(screen) { print(screen); }, resize() {},
      kill(s = '') { p.asked.push(s); if (p.obeys) p.end(); },
      onData: (f) => { print = f; return () => {}; }, onExit: (cb) => { exits.add(cb); return () => { exits.delete(cb); }; },
      end() { exit ??= { exitCode: 0 }; for (const cb of [...exits]) cb(exit); },
    };
    all.push(p);
    return p;
  };
  return { all, spawner };
}

function fixture(spawner: (o: PtyOptions) => PtyProcess) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-stop-'))), work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner);
  d.nodeId = 'node_t';
  d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
  d.accounts.load(['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null, adopted: false }) as AccountInfo));
  const events: Array<{ session?: string | null; kind: string; data: unknown }> = [], removed: string[] = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'session.removed') removed.push(m.sessionId); if (m.t === 'event') events.push({ session: m.event.sessionId, kind: m.event.kind, data: m.event.data }); };
  /** What the hub is sent for a call of its own. */
  const answer = (method: 'session.kill' | 'session.handoff' | 'session.forget', params: object) => rpcAnswer(1, () => dispatchRpc(d, method, params as never), () => {}, () => {});
  const said = (kind: string) => events.filter((e) => e.kind === kind).map((e) => e.data), exits = () => said('session.exited');
  return { d, work, answer, said, exits, removed, of: (id: string) => events.filter((e) => e.session === id), kinds: () => events.map((e) => e.kind), cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }) }; // Windows keeps the folder of a process that just ended for a moment
}

/** A file in every folder that is to go is held by another program, until it is restored: said as Windows does, of the folder alone. */
const holdAll = (t: TestContext) => t.mock.method(fs, 'rmSync', (dir: string) => { throw Object.assign(new Error(`EPERM, Permission denied: '${dir}'`), { code: 'EPERM' }); });
/** What the node's own log is told from here on. */
const logOf = (t: TestContext) => { const log: string[] = []; t.mock.method(console, 'error', (...line: unknown[]) => { log.push(format(...line)); }); return log; };

test('N-14 AC-1, AC-2: a session whose process ignores the hang-up has ended within 10 seconds of its stop, and is shown as ended', { timeout: 60_000 }, async () => {
  let drew = '';
  const f = fixture((o) => {
    const p = nodePtySpawner({ ...o, file: process.execPath, args: ['-e', 'process.on("SIGHUP", () => {}); console.log("READY"); setTimeout(() => {}, 60000)'] });
    p.onData((x) => { drew += x; });
    return p;
  });
  let pid = 0;
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    pid = s.pid!;
    while (!drew.includes('READY')) await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now(), said = await f.answer('session.kill', { sessionId: s.id }), ms = Date.now() - t0;
    assert.deepEqual([isAlive(pid), said], [false, { t: 'rpc.result', id: 1, ok: true, result: { ok: true } }]);
    assert.ok(ms < 10_000, `${ms} ms`);
    const { state, pid: shown } = f.d.session(s.id).info;
    assert.deepEqual([state, shown, f.exits().length], ['exited', null, 1]);
    assert.equal((f.exits()[0] as { requested: boolean }).requested, true);
  } finally { if (pid && isAlive(pid)) process.kill(pid, 'SIGKILL'); f.cleanup(); }
});

test('N-14 AC-3: a stop that left the process running is answered as failed, and the session stays as it is; asked again it is tried again, and it is shown as ended once it has (AC-2)', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    const both = await Promise.all([f.answer('session.kill', { sessionId: s.id }), f.answer('session.kill', { sessionId: s.id })]);
    const failed = { t: 'rpc.result', id: 1, ok: false, error: `the stop failed: its claude is still running on this computer (process ${s.pid})` };
    assert.deepEqual(both, [failed, failed], 'whoever asked meanwhile hears it too');
    assert.deepEqual([f.d.session(s.id).info.state, f.exits(), f.d.session(s.id).place?.outlived], ['spawning', [], true]);
    assert.deepEqual(all[0].asked, ['SIGHUP', 'SIGKILL']);
    all[0].obeys = true;
    assert.equal((await f.answer('session.kill', { sessionId: s.id })).ok, true);
    assert.deepEqual([f.d.session(s.id).info.state, f.exits()], ['exited', [{ exitCode: 0, requested: true }]]);
  } finally { f.cleanup(); }
});

test('an ended session whose files the system does not let go is answered as not removed, by the code alone: the hub writes that answer down, and the system\'s own words hold the path, and go in the node\'s log. It stays, and asked again it goes with its files', async (t) => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' }), s = f.d.session(id), { dir } = s;
    all[0].end();
    const held = holdAll(t), log = logOf(t), forget = () => f.answer('session.forget', { sessionId: id }), said = await forget();
    held.mock.restore();
    assert.deepEqual(said, { t: 'rpc.result', id: 1, ok: false, error: 'could not remove its files from its computer (EPERM)' });
    assert.ok(fs.existsSync(dir));
    assert.deepEqual([f.d.sessions.get(id) === s, f.removed], [true, []], 'what is not removed is not said to be');
    assert.ok(log.some((line) => line.includes(`'${dir}'`)), log.join('\n'));
    // Two at once: the first removes it, and the other finds none.
    assert.deepEqual(await Promise.all([forget(), forget()]), [{ t: 'rpc.result', id: 1, ok: true, result: { ok: true } }, { t: 'rpc.result', id: 1, ok: false, error: `no session ${id}` }]);
    assert.deepEqual([fs.existsSync(dir), f.removed], [false, [id]]);
  } finally { f.cleanup(); }
});

test('a session that cannot start is answered with why, also where its files are held as they are to go: that is in the node\'s log, and no session is left', async (t) => {
  const f = fixture(() => { throw new Error('no such program'); });
  try {
    const held = holdAll(t), log = logOf(t);
    const why = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' }).then(() => 'it started', (e: Error) => e.message);
    held.mock.restore();
    assert.equal(why, `could not start ${process.execPath}: no such program`);
    const dir = String(held.mock.calls.at(-1)!.arguments[0]); // (the first was its browser's folder in there)
    assert.ok(log.some((line) => line.includes(`'${dir}'`)), log.join('\n'));
    assert.deepEqual([path.basename(path.dirname(dir)), f.d.sessions.size], ['sessions', 0]);
  } finally { f.cleanup(); }
});

test('the session of a login or of a check of Fleet\'s own goes 4 seconds after its end; where its files are held it is tried again every minute, for nobody else can remove a reader\'s; not once the node goes down, and the wait keeps no process alive', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = globalThis.setTimeout, unheld: number[] = [];
  t.mock.method(globalThis, 'setTimeout', (go: () => void, ms: number) => { const timer = clock(go, ms), unref = timer.unref.bind(timer); timer.unref = () => { unheld.push(ms); return unref(); }; return timer; });
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    logOf(t);
    const ended = async (role: 'login' | 'probe', sealed = false) => { const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role, name: 'w', sealed }), { dir } = f.d.session(id); all.at(-1)!.end(); return { id, dir }; };
    for (const reader of [false, true]) {
      const { id, dir } = await ended(reader ? 'probe' : 'login', reader), held = holdAll(t), gone = () => [f.d.sessions.has(id), fs.existsSync(dir), f.removed.includes(id)];
      if (reader) assert.match((await f.answer('session.forget', { sessionId: id }) as { error: string }).error, /Fleet's own reader/);
      const tries = () => held.mock.calls.filter((c) => c.arguments[0] === dir).length;
      for (const [ms, tried] of [[3999, 0], [1, 1], [59_999, 1], [1, 2]]) { t.mock.timers.tick(ms); assert.equal(tries(), tried); }
      assert.deepEqual(gone(), [true, true, false]);
      held.mock.restore();
      t.mock.timers.tick(60_000);
      assert.deepEqual(gone(), [false, false, true]);
      assert.deepEqual(unheld.splice(0), [4000, 60_000, 60_000]);
    }
    const before = await ended('probe'), held = holdAll(t);
    t.mock.timers.tick(4000);
    const after = await ended('probe'), tried = held.mock.callCount();
    await f.d.shutdown();
    t.mock.timers.tick(600_000);
    assert.deepEqual([held.mock.callCount(), f.d.sessions.has(before.id), f.d.sessions.has(after.id)], [tried, true, true]);
    held.mock.restore();
  } finally { t.mock.restoreAll(); f.cleanup(); }
});

test('N-14 AC-4: a session whose stop failed is not started on the account it was to move to: it stays on its own, and can move once it has ended', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    const said = await f.answer('session.handoff', { sessionId: s.id, toAccountId: 'acc_2' });
    assert.deepEqual(said, { t: 'rpc.result', id: 1, ok: false, error: `handoff failed: the stop failed: its claude is still running on this computer (process ${s.pid})` });
    assert.deepEqual(all.map((p) => p.account), ['acc_1'], 'nothing was started');
    const { accountId, previousAccounts, state } = f.d.session(s.id).info;
    assert.deepEqual([accountId, previousAccounts ?? [], state], ['acc_1', [], 'spawning']);
    assert.ok(!f.kinds().includes('session.handoff'));
    all[0].end();
    assert.deepEqual([f.d.session(s.id).info.state, f.exits()], ['exited', [{ exitCode: 0, requested: true }]], 'nothing takes its place, so its end is shown (AC-2)');
    assert.equal((await f.answer('session.handoff', { sessionId: s.id, toAccountId: 'acc_2' })).ok, true);
    assert.deepEqual(all.map((p) => p.account), ['acc_1', 'acc_2']);
  } finally { f.cleanup(); }
});

// As where there are signals. On Windows its console is closed by then, and its terminal passes nothing on (pty.ts).
test('N-14 AC-4: a handoff whose stop failed leaves a session whose terminal still takes keys open to prompts: nothing is typed meanwhile, then its first prompt goes in there, and the next one', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w', prompt: 'build it' });
    const s = f.d.session(id), claude = all[0];
    s.handleHook({ hook_event_name: 'SessionStart' });
    claude.draw(BOX);
    assert.equal((await f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' })).ok, false);
    assert.deepEqual([claude.written, s.handingOff, s.info.accountId, all.length], [[], false, 'acc_1', 1]);
    /** Typed there, whole and once, with its Enter; then taken. */
    const goesIn = async (text: string, from: number) => {
      await until(() => claude.written.length >= from + 2);
      assert.deepEqual([claude.written.length, claude.written[from]?.includes(text), claude.written[from + 1]], [from + 2, true, KEYS.enter], text);
      s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: text });
    };
    await goesIn('build it', 0);
    await until(() => f.kinds().includes('session.initial-prompt'));
    assert.deepEqual(f.said('session.initial-prompt'), [{ accepted: true }]);
    s.handleHook({ hook_event_name: 'Stop' });
    const next = s.submit('and then this');
    await goesIn('and then this', 2);
    assert.deepEqual(await next, { accepted: true });
  } finally { all[0]?.end(); f.cleanup(); }
});

test('a stop that comes once the claude a handoff or a restart of the node takes away has ended, before another is started, ends the session: nothing is started, and its end is told once', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    /** A worker with a first prompt whose claude a handoff ends, and what `then` does in that very moment, as what that one started is still being ended. */
    const leaving = async <T,>(name: string, then: (id: string) => T, screen = BOX) => {
      const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name, prompt: 'build it' }), s = f.d.session(id), claude = all.at(-1)!;
      const moved = f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' });
      if (screen === BOX) s.handleHook({ hook_event_name: 'SessionStart' });
      claude.draw(screen);
      await until(() => claude.asked.length > 0);
      claude.end();
      assert.deepEqual([s.pty, s.info.state], [null, screen === BOX ? 'idle' : 'gate'], 'nothing is said of it: the next one takes its place');
      const started = all.length, exits = f.exits().length;
      return { id, s, started, exits, said: await Promise.all([then(id), moved]) };
    };
    const ended = { exitCode: 0, requested: true };
    const givenUp = async (id: string) => {
      const said = () => f.of(id).filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind, e.data]);
      await until(() => said().length > 0);
      assert.deepEqual(said(), [['session.initial-prompt.skipped', { reason: 'its session was stopped, or ended, before it went in' }]]);
    };
    const w = await leaving('stopped', (sessionId) => f.answer('session.kill', { sessionId }));
    assert.deepEqual(w.said.map((x) => (x.t === 'rpc.result' && !x.ok ? x.error : 'ok')), ['ok', 'the session was stopped during the handoff']);
    assert.deepEqual([all.length, w.s.info.state, w.s.info.pid, w.s.info.accountId, f.exits().slice(w.exits)], [w.started, 'exited', null, 'acc_1', [ended]]);
    await w.s.stop();
    assert.equal(f.exits().length, w.exits + 1, 'told once');
    await givenUp(w.id);
    assert.equal((await f.answer('session.handoff', { sessionId: w.id, toAccountId: 'acc_2' })).ok, true, 'and it can be started again');
    assert.deepEqual([all.length, all.at(-1)!.account, w.s.info.state], [w.started + 1, 'acc_2', 'spawning']);

    // The start on the other account failed, which ended the session: a stop after that has no other end to tell. Its first prompt is given up in that moment, also
    // where it still waited for its session to be idle: what is started there later is typed nothing of it.
    for (const [n, screen] of [BOX, TRUST].entries()) {
      const lost = await leaving('lost', () => { fs.rmSync(f.work, { recursive: true }); }, screen);
      assert.equal(lost.said[1].ok, false);
      await givenUp(lost.id);
      await lost.s.stop();
      assert.deepEqual([lost.s.info.state, f.exits().length, f.said('session.start.failed').length], ['exited', lost.exits, n + 1]);
      fs.mkdirSync(f.work);
      await f.d.revive({ sessionId: lost.id });
      lost.s.handleHook({ hook_event_name: 'SessionStart' });
      all.at(-1)!.draw(BOX);
      await until(() => lost.s.lastClass?.box === true);
      await sleep(900);
      assert.deepEqual([lost.s.info.state, all.at(-1)!.written], ['idle', []]);
    }

    // A restart of the node takes it away: the next start does not bring it back.
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'restarted' }), s = f.d.session(id), before = f.exits().length;
    const stopped = s.stop({ replacing: true });
    await until(() => all.at(-1)!.asked.length > 0);
    all.at(-1)!.end();
    await Promise.all([s.stop(), stopped]);
    assert.deepEqual([s.info.state, s.killRequested, f.exits().slice(before)], ['exited', true, [ended]]);
  } finally { for (const p of all) p.end(); f.cleanup(); }
});

test('a session stopped as a handoff moves it and started again before the handoff has gone on is not moved: it runs on where it was, and is shown so', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'supervisor', name: 'lysica' }), s = f.d.session(id);
    const refused = { t: 'rpc.result', id: 1, ok: false, error: 'the session was stopped during the handoff' };
    /** As the hub does for Lysica as soon as it hears that she ended. */
    const again = () => { void s.stop(); return f.d.revive({ sessionId: id }); };
    // In the second half, as what her claude started is still being ended.
    s.handleHook({ hook_event_name: 'SessionStart' });
    all[0].draw(BOX);
    await until(() => s.trust.past);
    const second = f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' });
    await until(() => all[0].asked.length > 0);
    all[0].end();
    await assert.rejects(f.d.revive({ sessionId: id }), /a handoff of this session is already under way/, 'not stopped: the handoff starts it');
    const back = again();
    assert.deepEqual(await second, refused);
    await back;
    assert.deepEqual([all.map((p) => p.account), s.info.state, s.info.pid, s.info.accountId], [['acc_1', 'acc_1'], 'spawning', all[1].pid, 'acc_1']);
    // In the first, as it waits for her screen.
    const first = f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' });
    void s.stop();
    all[1].end();
    const revived = f.d.revive({ sessionId: id }); // in that very moment: the handoff has not looked again yet
    assert.deepEqual(await first, refused);
    await revived;
    assert.deepEqual([all.map((p) => p.account), s.info.state, s.info.pid, s.info.accountId], [['acc_1', 'acc_1', 'acc_1'], 'spawning', all[2].pid, 'acc_1']);
    assert.deepEqual([all[2].asked, f.kinds().includes('session.handoff')], [[], false], 'and nothing ends that one');
  } finally { for (const p of all) p.end(); f.cleanup(); }
});

const noSignals = process.platform === 'win32' && 'nothing a claude started is ended there but with its console (docs/spec.md «Stopping and cleanup»)';
test('as what a stopped claude started is still being ended: a Stop, and the node going down, wait for it, also in a handoff; and a session handed over meanwhile is ended by the next Stop', { timeout: 60_000, skip: noSignals }, async () => {
  /** What each claude started, which only a SIGKILL ends: a stop sends that a second after it asked. */
  const helpers: number[] = [];
  const f = fixture((o) => {
    const helper = 'for (const s of ["SIGHUP", "SIGTERM"]) process.on(s, () => {}); console.log(`HELPER ${process.pid} `); setTimeout(() => {}, 60000)';
    const p = nodePtySpawner({ ...o, file: process.execPath, args: ['-e', `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], { stdio: "inherit" }); setTimeout(() => {}, 60000)`] });
    let drew = '', known = false;
    p.onData((x) => { drew += x; const pid = /HELPER (\d+) /.exec(drew)?.[1]; if (pid && !known) { known = true; helpers.push(Number(pid)); } });
    return p;
  });
  /** A session at work, and the moment its claude has ended after `ends` was asked for, as its helper runs on. */
  const ending = async (name: string, ends: (id: string) => Promise<unknown>) => {
    const n = helpers.length, { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name }), s = f.d.session(id);
    await until(() => helpers.length > n);
    const over = ends(id);
    await until(() => s.pty === null);
    assert.deepEqual([s.pty, isAlive(helpers[n])], [null, true], name);
    return { id, s, over, helper: helpers[n] };
  };
  const kill = (sessionId: string) => f.answer('session.kill', { sessionId }), move = (sessionId: string) => f.answer('session.handoff', { sessionId, toAccountId: 'acc_2' });
  try {
    for (const [name, ends, stop] of [
      ['a second Stop', kill, (w) => kill(w.id)], ['a Stop in a handoff', (id) => { const m = move(id); f.d.session(id).handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }); return m; }, (w) => kill(w.id)],
      ['the node going down', kill, (w) => w.s.stop({ replacing: true })],
    ] as Array<[string, (id: string) => Promise<unknown>, (w: { id: string; s: ManagedSession }) => Promise<unknown>]>) {
      const w = await ending(name, ends);
      await stop(w);
      assert.deepEqual([isAlive(w.helper), w.s.info.state], [false, 'exited'], `${name}: answered once that is over`);
      await w.over;
    }
    const w = await ending('stopped, handed over, stopped', kill), before = f.exits().length;
    assert.equal(((await move(w.id)) as { ok: boolean }).ok, true);
    assert.deepEqual([w.s.pty !== null, w.s.info.accountId, isAlive(w.helper)], [true, 'acc_2', true], 'it does not wait for that');
    const runs = w.s.pty!.pid;
    assert.equal(((await kill(w.id)) as { ok: boolean }).ok, true);
    assert.deepEqual([isAlive(runs), w.s.pty, w.s.info.state, f.exits().length], [false, null, 'exited', before + 1]);
    await w.over;
  } finally {
    for (const s of f.d.sessions.values()) await s.stop().catch(() => undefined);
    for (const pid of helpers) if (isAlive(pid)) process.kill(pid, 'SIGKILL');
    f.cleanup();
  }
});

test('the first prompt of a worker that is stopped, or whose claude ends, before it went in is given up, and said to be: what is started there later is typed nothing, as where its task was canceled', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  type W = { s: ManagedSession; claude: Stub };
  const idle = (w: W) => { w.s.handleHook({ hook_event_name: 'SessionStart' }); };
  /** What happens to a worker that was given «build it», what its claude was typed by then, and whether that prompt was still not typed: the timeline says that it was not sent, and which. */
  const ways: Array<[string, (w: W) => unknown, RegExp | null, boolean]> = [
    ['stopped before it was idle', (w) => { w.claude.obeys = true; return w.s.stop(); }, null, true],
    ['ended by itself before it was idle', (w) => { w.claude.end(); }, null, true],
    ['ended between idle and the paste', async (w) => { idle(w); await sleep(0); w.claude.end(); }, null, true],
    ['ended as it waited for its turn', async (w) => {
      idle(w);
      void w.s.submit('and then this').catch(() => undefined);
      await until(() => w.claude.written.length === 2);
      await sleep(200);
      w.claude.end();
    }, /and then this/, true],
    ['ended between the paste and its Enter', async (w) => { idle(w); await until(() => w.claude.written.length === 1); w.claude.end(); }, /build it/, false],
    ['a stop that failed', (w) => assert.rejects(w.s.stop(), /the stop failed/), null, true],
  ];
  try {
    const done = await Promise.allSettled(ways.map(async ([way, happens, typed, given]) => {
      const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: way, prompt: 'build it' }), s = f.d.session(id), claude = all.find((p) => p.pid === s.pty!.pid)!;
      await happens({ s, claude });
      if (claude.exit) await f.d.handoff({ sessionId: id, toAccountId: 'acc_2' });
      const now = all.find((p) => p.pid === s.pty!.pid)!, before = now === claude ? claude.written.length : 0;
      assert.equal(now === claude, way === 'a stop that failed', way);
      idle({ s, claude: now });
      now.draw(BOX);
      await sleep(900);
      assert.deepEqual(now.written.slice(before), [], `${way}: nothing is typed there`);
      assert.deepEqual([claude.written.filter((x) => x !== KEYS.enter).length, typed?.test(claude.written[0]) ?? true], [typed ? 1 : 0, true], way);
      const said = () => f.of(id).filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind, e.data]);
      await until(() => said().length > 0);
      assert.deepEqual(said(), [['session.initial-prompt.skipped', { reason: `its session was stopped, or ended, before ${given ? 'it went in' : 'anything said that it was taken'}` }]], way);
    }));
    assert.deepEqual(done.flatMap((d) => (d.status === 'rejected' ? [String((d.reason as Error).message)] : [])), []);
  } finally { for (const p of all) p.end(); f.cleanup(); }
});

test('N-14 AC-3: a check of Fleet\'s own whose stop failed still gives its answer, its conversation is deleted all the same, and the node\'s log says that it runs on', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-stop-')), log: string[] = [];
  t.mock.method(console, 'error', (line: string) => { log.push(line); });
  try {
    const s = { info: { name: 'reader-a' }, stop: async () => { throw new Error('the stop failed'); } };
    const host = { nodeId: () => 'n', dataDir: dir, shuttingDown: () => false, spawn: async () => ({ id: 'r1' }), session: () => s } as unknown as AccountHost;
    const book = new AccountBook(host, 'linux');
    book.load([{ id: 'a', nodeId: 'n', name: 'a', configDir: dir, status: 'ready', usage: null, adopted: false }]);
    let after = 0;
    const hidden = (book as unknown as { hidden: (id: string, what: string, o: object, use: () => Promise<string>, after: () => void) => Promise<string> }).hidden.bind(book);
    assert.equal(await hidden('a', 'reader', {}, async () => 'the answer', () => { after++; }), 'the answer');
    assert.deepEqual([after, log], [1, ['[fleet-node] reader-a: the stop failed']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
