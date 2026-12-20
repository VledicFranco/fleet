// The owner's limit on the memory of all sessions together (O-12, AC-2) through the real Daemon, with a stub PTY and a
// stub operating system: past it a new worker is refused with the figures; Lysica (the supervisor) is started, revived
// and handed over all the same, a running worker changes account, and a restarted node resumes every session it had. A
// burst of starts does not pass it together, and one the node's stop overtook starts nothing.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, SpawnParams } from '@fleet/protocol';
import type { PtyExit, PtyProcess } from '@fleet/terminal';
import { memoryLimitOf, type ProcUse, type ResourceReader } from '../resources/index.ts';
import { Daemon } from './daemon.ts';

const MB = 1024 * 1024;

/** A computer whose every claude holds 1000 MB, unless told otherwise. Pids past any real one: a stop looks its pid up on the real computer. */
function computer() {
  const live = new Map<number, ProcUse>();
  let pid = 2 ** 24;
  let asked = 0;
  let startsWith = 1000;
  let held: Promise<void> | null = null;
  const spawner = (): PtyProcess & { end(): void } => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    const me = ++pid;
    live.set(me, { pid: me, ppid: 1, pgid: me, started: 1, memBytes: startsWith * MB, cpuMs: 0, endedCpuMs: 0 });
    const end = () => { if (exit) return; live.delete(me); exit = { exitCode: 0 }; for (const cb of exits) cb(exit); };
    return { pid: me, get exit() { return exit; }, write() {}, resize() {}, kill: end, onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; }, end };
  };
  const reader: ResourceReader = {
    processes: async () => { asked++; return new Map(live); },
    machine: async () => { await held; return { memBytes: 0, totalBytes: 1, cpuMs: 0, cores: 1 }; },
    rest() {},
  };
  /** The claude started last now holds this much. */
  const grow = (memMb: number) => { live.get(pid)!.memBytes = memMb * MB; };
  /** Every question from now on gets its answer only once the returned function is called. */
  const hold = () => { let release!: () => void; held = new Promise((r) => { release = r; }); return release; };
  return { spawner, reader, asked: () => asked, live: () => live.size, grow, hold, startWith: (memMb: number) => { startsWith = memMb; } };
}

function fixture(t: TestContext, limit?: string) {
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  /** The clock goes on this much. A reading answers for the starts asked for right after it, so each one here comes 5 s later. */
  const later = (ms: number) => { ahead += ms; };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-memory-limit-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const accounts = ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null }) as AccountInfo);
  const pc = computer();
  const daemon = (raw = limit) => new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0', memoryLimit: memoryLimitOf(raw) }, pc.spawner, pc.reader);
  const spawn = (d: Daemon, name: string, role: SpawnParams['role'] = 'worker') => d.spawn({ accountId: 'acc_1', cwd: work, role, name });
  const start = (d: Daemon, name: string, role?: SpawnParams['role']) => { later(5000); return spawn(d, name, role); };
  const ready = (d: Daemon) => { d.nodeId = 'node_t'; d.accounts.load(accounts); return d; };
  return { pc, daemon, ready, spawn, start, later, accounts, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('past the limit a new worker is refused with the limit, what is used and who uses most, and nothing of it is left', async (t) => {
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
    assert.equal(d.revive({ sessionId: lysica.id }).state, 'spawning');
    d.session(lysica.id).pty!.kill();
    assert.equal((await d.handoff({ sessionId: lysica.id, toAccountId: 'acc_1' })).state, 'spawning', 'her account ran out while she was down');
    // An exited worker started again is new work, whichever way it is asked: refused before anything of it changes.
    d.session(w.id).pty!.kill();
    await assert.rejects(f.start(d, 'more'), /take 1000 MB .* The most: Lysica 1000 MB/);
    assert.throws(() => d.revive({ sessionId: w.id }), /memory cap reached/);
    await assert.rejects(d.handoff({ sessionId: w.id, toAccountId: 'acc_1' }), /memory cap reached/);
    assert.deepEqual([d.session(w.id).info.state, d.session(w.id).info.accountId], ['exited', 'acc_2']);
  } finally { f.cleanup(); }
});

test('an exited worker handed over is judged on what the sessions take now, not at the last reading', async (t) => {
  const f = fixture(t, '1500');
  try {
    const d = f.ready(f.daemon());
    const w = await f.start(d, 'w');
    d.session(w.id).pty!.kill();
    await f.start(d, 'build');
    f.pc.grow(2000);
    f.later(5000);
    await assert.rejects(d.handoff({ sessionId: w.id, toAccountId: 'acc_2' }), /take 2000 MB .* The most: build 2000 MB/);
    f.pc.grow(1200);
    f.later(5000);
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
      const answers = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => f.spawn(d, `w${i}`)));
      return { started: answers.filter((a) => a.status === 'fulfilled').length, why: answers.flatMap((a) => (a.status === 'rejected' ? [String(a.reason)] : [])) };
    };
    assert.equal((await burst()).started, 0);
    d.session(web.id).pty!.kill();
    const first = await burst();
    assert.equal(first.started, 1);
    for (const why of first.why) assert.match(why, /^Error: node memory cap held: its sessions take 3500 MB and may take 4000 MB together \(FLEET_MAX_MEMORY_MB\), but 1 just started and will grow, so they count as 7000 MB for now\. Ask again in a minute$/);
    f.later(40_000);
    assert.equal((await burst()).started, 0, 'read since, and still young');
    f.pc.grow(300);
    f.later(25_000);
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
    const revived = refused(await Promise.allSettled(gone.map(async (sessionId) => d.revive({ sessionId }))));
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
    let asked = '';
    d.session(w.id).pty!.onExit(() => { try { d.revive({ sessionId: other.id }); asked = 'started'; } catch (e) { asked = String(e); } });
    await d.handoff({ sessionId: w.id, toAccountId: 'acc_2' });
    assert.match(asked, /cap reached: its sessions take 1600 MB/);
    assert.deepEqual([...d.sessions.values()].filter((s) => s.pty).map((s) => s.info.name), ['w']);
  } finally { f.cleanup(); }
});

test('a start that waited for its reading when the node began to stop starts nothing', async (t) => {
  const f = fixture(t, '4000');
  try {
    const d = f.ready(f.daemon());
    const release = f.pc.hold();
    const refused = assert.rejects(f.start(d, 'late'), /^Error: node is shutting down$/);
    await d.shutdown();
    release();
    await refused;
    assert.equal(f.pc.live(), 0, 'no claude is left running');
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
    const ids = [(await f.start(first, 'w1')).id, (await f.start(first, 'w2')).id, (await f.start(first, 'Lysica', 'supervisor')).id];
    await first.shutdown();
    const again = await run();
    assert.deepEqual([...again.sessions.values()].filter((s) => s.pty).map((s) => s.id).sort(), ids.sort());
    await assert.rejects(f.start(again, 'new'), /sessions take 3000 MB and may take 1 MB/);
  } finally { for (const d of daemons) await d.shutdown(); f.cleanup(); }
});

test('without a limit nothing is asked before a start, and none is refused', async (t) => {
  const f = fixture(t);
  try {
    const d = f.ready(f.daemon());
    for (const name of ['a', 'b', 'c']) await f.start(d, name);
    assert.equal(f.pc.asked(), 0);
    assert.equal(d.sessions.size, 3);
  } finally { f.cleanup(); }
});
