// The owner's limit on the memory of all sessions together (O-12, AC-2) through the real Daemon, with a stub PTY and a
// stub operating system: past it a new worker is refused with the figures; Lysica (the supervisor) is started, revived
// and handed over all the same, a running worker changes account, and a restarted node resumes every session it had. A
// reader (ADR-017 §10) is started too, and counts. A burst of starts does not pass it together. The session cap is asked
// by the same check, and one the owner wrote wrong lets no new work in.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, SpawnParams } from '@fleet/protocol';
import type { PtyExit, PtyProcess } from '@fleet/terminal';
import { limitsOf, memoryLimitOf, type ProcUse, type ResourceReader } from '../resources/index.ts';
import { Daemon } from './daemon.ts';

const MB = 1024 * 1024;
/** Claude Code's prompt box, drawn as each claude starts: a handoff waits for the screen of one that shows nothing yet. */
const BOX = `${'─'.repeat(60)}\r\n❯ \r\n${'─'.repeat(60)}`;

/** A computer whose every claude holds 1000 MB, unless told otherwise. Pids past any real one: a stop looks its pid up on the real computer. */
function computer() {
  const live = new Map<number, ProcUse>();
  let pid = 2 ** 24;
  let asked = 0;
  let rests = 0;
  let startsWith = 1000;
  const spawner = (): PtyProcess & { end(): void } => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    const me = ++pid;
    live.set(me, { pid: me, ppid: 1, pgid: me, started: 1, memBytes: startsWith * MB, cpuMs: 0, endedCpuMs: 0 });
    const end = () => { if (exit) return; live.delete(me); exit = { exitCode: 0 }; for (const cb of exits) cb(exit); };
    return { pid: me, get exit() { return exit; }, write() {}, resize() {}, kill: end, onData: (f) => { queueMicrotask(() => f(BOX)); return () => {}; }, onExit: (cb) => { exits.push(cb); return () => {}; }, end };
  };
  const reader: ResourceReader = {
    processes: async () => new Map(live),
    // Every reading asks this, also one with no session running.
    machine: async () => { asked++; return { memBytes: 0, totalBytes: 1, cpuMs: 0, cores: 1 }; },
    rest() { rests++; },
  };
  /** The claude started last now holds this much. */
  const grow = (memMb: number) => { live.get(pid)!.memBytes = memMb * MB; };
  return { spawner, reader, asked: () => asked, rests: () => rests, live: () => live.size, grow, startWith: (memMb: number) => { startsWith = memMb; } };
}

function fixture(t: TestContext, limit?: string, maxSessions = 8) {
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  /** The clock goes on this much. */
  const later = (ms: number) => { ahead += ms; };
  /** The next regular reading, 10 s on: a daemon that was not started takes none by itself. */
  const read = async (d: Daemon) => { later(10_000); assert.ok(await d.resources.read()); };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-memory-limit-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const accounts = ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null }) as AccountInfo);
  const pc = computer();
  const daemon = (raw = limit, limits = { maxSessions, memoryLimit: memoryLimitOf(raw) }) => new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, version: '0', ...limits }, pc.spawner, pc.reader);
  const spawn = (d: Daemon, name: string, role: SpawnParams['role'] = 'worker') => d.spawn({ accountId: 'acc_1', cwd: work, role, name });
  /** One asked for right after a reading. */
  const start = async (d: Daemon, name: string, role?: SpawnParams['role']) => { await read(d); return spawn(d, name, role); };
  const ready = (d: Daemon) => { d.nodeId = 'node_t'; d.accounts.load(accounts); d.accounts.refresh = async (id) => d.accounts.must(id); return d; };
  return { pc, daemon, ready, spawn, start, read, later, accounts, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('O-12 AC-2: past the limit a new worker is refused with the limit, what is used and who uses most, and nothing of it is left', async (t) => {
  const f = fixture(t, '1500');
  try {
    const d = f.ready(f.daemon());
    const a = await f.start(d, 'build');
    const b = await f.start(d, 'web'); // 1000 of 1500 MB: not past it
    await assert.rejects(f.start(d, 'third'), /^Error: node memory cap reached: its sessions take 2000 MB and may take 1500 MB together \(FLEET_MAX_MEMORY_MB\)\. The most: (build|web) 1000 MB, (build|web) 1000 MB\. Stop one to start another$/);
    assert.deepEqual([...d.sessions.keys()].sort(), [a.id, b.id].sort());
    d.session(a.id).pty!.kill();
    await f.start(d, 'third');
  } finally { f.cleanup(); }
});

test('past the limit Lysica starts, is revived and is handed over; a running worker changes account; an exited one stays so', { timeout: 60_000 }, async (t) => {
  const f = fixture(t, '1');
  try {
    const d = f.ready(f.daemon());
    const w = await f.start(d, 'w');
    const lysica = await f.start(d, 'Lysica', 'supervisor');
    await assert.rejects(f.start(d, 'more'), /memory cap reached/);
    assert.equal((await d.handoff({ sessionId: w.id, toAccountId: 'acc_2' })).accountId, 'acc_2', 'it takes what it took');
    assert.equal((await d.handoff({ sessionId: lysica.id, toAccountId: 'acc_2' })).accountId, 'acc_2');
    d.session(lysica.id).pty!.kill();
    assert.equal((await d.revive({ sessionId: lysica.id })).state, 'spawning');
    d.session(lysica.id).pty!.kill();
    assert.equal((await d.handoff({ sessionId: lysica.id, toAccountId: 'acc_1' })).state, 'spawning', 'her account ran out while she was down');
    // An exited worker started again is new work, whichever way it is asked: refused before anything of it changes.
    d.session(w.id).pty!.kill();
    await assert.rejects(f.start(d, 'more'), /take 1000 MB .* The most: Lysica 1000 MB/);
    await assert.rejects(d.revive({ sessionId: w.id }), /memory cap reached/);
    await assert.rejects(d.handoff({ sessionId: w.id, toAccountId: 'acc_1' }), /memory cap reached/);
    assert.deepEqual([d.session(w.id).info.state, d.session(w.id).info.accountId], ['exited', 'acc_2']);
  } finally { f.cleanup(); }
});

test('a full computer still reads for a plugin, and a worker has room for it only beside what the reader takes', async (t) => {
  const f = fixture(t, '1500', 2);
  try {
    const d = f.ready(f.daemon());
    const read = () => d.spawn({ accountId: 'acc_1', cwd: f.accounts[0].configDir, cwdTrusted: os.tmpdir(), role: 'probe', name: 'reader-acc_1', sealed: true });
    const build = await f.start(d, 'build');
    const reader = await read();
    assert.equal(d.session(reader.id).sealed, true);
    await assert.rejects(f.start(d, 'web'), /cap held: its sessions take 2000 MB and may take 1500 MB together \(FLEET_MAX_MEMORY_MB\)\. A short check of Fleet's own is running, and ends by itself\. Ask again in a few minutes$/, 'what it takes counts, and nobody is told to stop what no list shows, nor build, which fits without it');
    d.session(reader.id).pty!.kill();
    await f.start(d, 'web');
    await f.read(d);
    assert.match(d.resources.refusal('worker') ?? '', /cap reached: its sessions take 2000 MB/);
    assert.equal((await read()).state, 'spawning', 'past the limit, and with as many sessions as the cap allows');
    d.session(build.id).pty!.kill();
    await assert.rejects(f.start(d, 'more'), /memory cap held: its sessions take 2000 MB/, 'the cap has a place (one worker runs), the memory has none');
  } finally { f.cleanup(); }
});

test('O-12 AC-2: a check that outlives its stop, or that never ends, is the owner\'s to act on; while it can still end by itself, or its stop is under way, it is waited for', { timeout: 60_000 }, async (t) => {
  const f = fixture(t, '1500');
  try {
    const d = f.ready(f.daemon());
    const check = async () => { const c = d.session((await d.spawn({ accountId: 'acc_1', cwd: f.accounts[0].configDir, cwdTrusted: os.tmpdir(), role: 'probe', name: 'probe-acc_1' })).id); await f.read(d); return c; };
    const says = () => (d.resources.refusal('worker') ?? '').split(':')[0];
    await f.start(d, 'build');
    const one = await check();
    assert.equal(says(), 'node memory cap held');
    // A stop is asked for, and nothing happens.
    const end = one.pty!.kill.bind(one.pty);
    one.pty!.kill = () => {};
    const stopped = one.stop();
    assert.equal(says(), 'node memory cap held', 'its stop is under way');
    await assert.rejects(stopped, /^Error: the stop failed: its claude is still running/);
    assert.match(d.resources.refusal('worker') ?? '', /^node memory cap reached: with a check of Fleet's own that did not end, its sessions take 2000 MB/);
    end();
    assert.equal(says(), '', 'gone after all');
    await check();
    assert.equal(says(), 'node memory cap held');
    f.later(215_000); // 225 s old: a reader may take some 210
    assert.ok(await d.resources.read());
    assert.equal(says(), 'node memory cap held');
    f.later(15_000);
    assert.ok(await d.resources.read());
    assert.equal(says(), 'node memory cap reached', 'never stopped, and older than a check lasts');
  } finally { f.cleanup(); }
});

test('an exited worker handed over is judged on the last reading, as a start is', async (t) => {
  const f = fixture(t, '1500');
  try {
    const d = f.ready(f.daemon());
    const w = await f.start(d, 'w');
    d.session(w.id).pty!.kill();
    await f.start(d, 'build');
    f.pc.grow(2000);
    await f.read(d);
    await assert.rejects(d.handoff({ sessionId: w.id, toAccountId: 'acc_2' }), /take 2000 MB .* The most: build 2000 MB/);
    f.pc.grow(1200);
    await f.read(d);
    assert.equal((await d.handoff({ sessionId: w.id, toAccountId: 'acc_2' })).accountId, 'acc_2');
  } finally { f.cleanup(); }
});

test('room for one lets one in, however many ask at once: what just started holds a place until it has grown', async (t) => {
  const f = fixture(t, '4000');
  try {
    const d = f.ready(f.daemon());
    await f.start(d, 'build');
    f.pc.grow(3500);
    const web = await f.start(d, 'web');
    f.pc.grow(700);
    f.later(60_000);
    f.pc.startWith(5); // as a real claude: next to nothing at first
    const burst = async () => {
      await f.read(d);
      const answers = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => f.spawn(d, `w${i}`)));
      return { started: answers.filter((a) => a.status === 'fulfilled').length, why: answers.flatMap((a) => (a.status === 'rejected' ? [String(a.reason)] : [])) };
    };
    assert.equal((await burst()).started, 0);
    d.session(web.id).pty!.kill();
    const first = await burst();
    assert.equal(first.started, 1);
    for (const why of first.why) assert.match(why, /^Error: node memory cap held: its sessions take 3500 MB and may take 4000 MB together \(FLEET_MAX_MEMORY_MB\), but 1 just started and will grow, so they count as 7000 MB for now\. Ask again in a minute$/);
    f.later(30_000);
    assert.equal((await burst()).started, 0, 'read since, and still young');
    f.pc.grow(300);
    f.later(15_000);
    assert.equal((await burst()).started, 1, 'it settled at 300 MB: there is room for another');
    f.pc.grow(700);
    f.later(65_000);
    assert.match((await burst()).why[0], /cap reached: its sessions take 4500 MB/);
  } finally { f.cleanup(); }
});

test('room for one brings one exited worker back, however many are asked for at once, by a handoff or a revive', async (t) => {
  const f = fixture(t, '4000');
  try {
    const d = f.ready(f.daemon());
    const gone: string[] = [];
    for (let i = 0; i < 5; i++) { const { id } = await f.start(d, `w${i}`); d.session(id).pty!.kill(); gone.push(id); }
    await f.start(d, 'build');
    f.pc.grow(3000);
    f.later(60_000);
    await f.read(d);
    f.pc.startWith(5);
    const back = () => gone.filter((id) => d.session(id).pty);
    const held = /^Error: node memory cap held: its sessions take 3000 MB and may take 4000 MB together .* but 1 just started/;
    const refused = (answers: PromiseSettledResult<unknown>[]) => answers.flatMap((a) => (a.status === 'rejected' ? [String(a.reason)] : []));
    const handed = refused(await Promise.allSettled(gone.map((sessionId) => d.handoff({ sessionId, toAccountId: 'acc_2' }))));
    assert.equal(back().length, 1);
    assert.equal(handed.length, 4);
    for (const why of handed) assert.match(why, held);
    assert.deepEqual(gone.filter((id) => d.session(id).info.accountId === 'acc_1').length, 4, 'the refused ones are as they were');
    d.session(back()[0]).pty!.kill();
    const revived = refused(await Promise.allSettled(gone.map((sessionId) => d.revive({ sessionId }))));
    assert.equal(back().length, 1);
    assert.equal(revived.length, 4);
    for (const why of revived) assert.match(why, held);
  } finally { f.cleanup(); }
});

test('a running worker that changes account keeps its place while its claude is between two', async (t) => {
  const f = fixture(t, '1500');
  try {
    const d = f.ready(f.daemon());
    const other = await f.start(d, 'other');
    d.session(other.id).pty!.kill();
    const w = await f.start(d, 'w');
    f.pc.grow(1600);
    f.later(60_000);
    await assert.rejects(f.start(d, 'more'), /cap reached: its sessions take 1600 MB/);
    let asked: Promise<string> | undefined;
    d.session(w.id).pty!.onExit(() => { asked = d.revive({ sessionId: other.id }).then(() => 'started', String); });
    await d.handoff({ sessionId: w.id, toAccountId: 'acc_2' });
    assert.match(await asked!, /cap reached: its sessions take 1600 MB/);
    assert.deepEqual([...d.sessions.values()].filter((s) => s.pty).map((s) => s.info.name), ['w']);
  } finally { f.cleanup(); }
});

test('at the session cap a spawn, a revive and the handoff of an exited worker are refused; a worker between its two claudes counts, a usage check does not', async (t) => {
  const f = fixture(t, undefined, 2);
  try {
    const d = f.ready(f.daemon());
    const gone = await f.spawn(d, 'gone');
    d.session(gone.id).pty!.kill();
    await f.spawn(d, 'usage', 'probe');
    const w = await f.spawn(d, 'w');
    const lysica = await f.spawn(d, 'Lysica', 'supervisor');
    const full = /^Error: node session cap reached \(2\)$/;
    const revive = () => d.revive({ sessionId: gone.id }).then(() => 'started', String);
    await assert.rejects(f.spawn(d, 'more'), full);
    assert.match(await revive(), full);
    await assert.rejects(d.handoff({ sessionId: gone.id, toAccountId: 'acc_2' }), full);
    assert.deepEqual([d.session(gone.id).info.state, d.session(gone.id).info.accountId], ['exited', 'acc_1'], 'as it was');
    let between: Promise<string> | undefined;
    d.session(w.id).pty!.onExit(() => { between = revive(); });
    assert.equal((await d.handoff({ sessionId: w.id, toAccountId: 'acc_2' })).accountId, 'acc_2');
    assert.match(await between!, full);
    d.session(lysica.id).pty!.kill();
    await f.spawn(d, 'third');
    assert.equal((await d.handoff({ sessionId: lysica.id, toAccountId: 'acc_2' })).state, 'spawning', 'the owner reaches the fleet through her');
  } finally { f.cleanup(); }
});

test('with a session cap that cannot be read no new work starts and the refusal says why; Lysica starts, and changes account', async (t) => {
  const f = fixture(t);
  try {
    const d = f.ready(f.daemon(undefined, limitsOf({ FLEET_MAX_SESSIONS: '8x' })));
    const unreadable = /^Error: node session cap unreadable: FLEET_MAX_SESSIONS=8x is not a whole number from 0 to 1000\. No new work starts on this node until it is fixed$/;
    await assert.rejects(f.start(d, 'first'), unreadable);
    assert.equal(d.sessions.size, 0);
    const lysica = await f.start(d, 'Lysica', 'supervisor');
    assert.equal((await d.handoff({ sessionId: lysica.id, toAccountId: 'acc_2' })).accountId, 'acc_2');
    for (let i = 2; i <= 8; i++) await f.start(d, `more ${i}`, 'supervisor');
    await assert.rejects(f.start(d, 'ninth', 'supervisor'), /^Error: node session cap reached \(8\)$/, 'the default holds meanwhile');
    await assert.rejects(f.start(d, 'work'), unreadable, 'what is wrong, not the default that is full');
  } finally { f.cleanup(); }
});

test('a node that restarts past the limit resumes every session it had, and still refuses a new one', { timeout: 60_000 }, async (t) => {
  const f = fixture(t, '1');
  const daemons: Daemon[] = [];
  const run = async (limit?: string) => {
    const d = f.daemon(limit);
    daemons.push(d);
    d.accounts.refresh = async (id) => d.accounts.must(id); // no `claude auth status` here
    await d.start();
    return d;
  };
  try {
    const first = await run('');
    first.accounts.load(f.accounts);
    const ids = [(await f.spawn(first, 'w1')).id, (await f.spawn(first, 'w2')).id, (await f.spawn(first, 'Lysica', 'supervisor')).id];
    await first.shutdown();
    const again = await run();
    assert.deepEqual([...again.sessions.values()].filter((s) => s.pty).map((s) => s.id).sort(), ids.sort());
    const says = () => again.resources.refusal('worker') ?? '';
    while (!/sessions take 3000 MB/.test(says())) await new Promise((r) => setTimeout(r, 10)); // the reading its start takes
    await assert.rejects(f.spawn(again, 'new'), /sessions take 3000 MB and may take 1 MB/);
  } finally { for (const d of daemons) await d.shutdown(); f.cleanup(); }
});

test('a daemon that stops lets go of the reader and asks the system nothing more', async (t) => {
  const f = fixture(t);
  const d = f.daemon();
  d.accounts.refresh = async (id) => d.accounts.must(id); // no `claude auth status` here
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** The time of a whole pause between two readings, at its longest, and what follows from it. */
  const pause = async () => { t.mock.timers.tick(100_000); await new Promise((r) => setImmediate(r)); };
  try {
    await d.start();
    d.accounts.load(f.accounts);
    await f.spawn(d, 'build');
    await pause();
    const [asked, rests] = [f.pc.asked(), f.pc.rests()];
    await pause();
    assert.deepEqual([f.pc.asked(), f.pc.rests()], [asked + 1, rests], 'while it runs: one reading a pause, and the reader is kept for the next');
    await d.shutdown();
    assert.equal(f.pc.rests(), rests + 1);
    await pause();
    assert.equal(f.pc.asked(), asked + 1);
  } finally { await d.shutdown(); f.cleanup(); }
});

test('a start asks the system for no reading, with a limit or without; without one none is refused', async (t) => {
  for (const limit of [undefined, '4000']) {
    const f = fixture(t, limit);
    try {
      const d = f.ready(f.daemon());
      for (const name of ['a', 'b', 'c']) await f.spawn(d, name);
      assert.equal(f.pc.asked(), 0);
      assert.equal(d.sessions.size, 3);
    } finally { f.cleanup(); }
  }
});
