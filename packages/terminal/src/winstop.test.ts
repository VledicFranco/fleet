// N-14: a stop on Windows. Against real terminals and child processes of this test's own there; everywhere, against node-pty's own Windows
// code with the system's part played (what it calls, and what it tells), so that an upgrade of node-pty that changes it fails here on Linux too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isAlive, nodePtySpawner, stopPty, type PtyExit, type PtyProcess } from './index.ts';
import { windowsEnd, type WindowsPty } from './winstop.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/tree.mjs', import.meta.url));
const require = createRequire(import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const windows = { skip: process.platform !== 'win32' && 'Windows only', timeout: 60_000 };

/** A terminal of this test's own with a process that starts two: one that shares its console, one that left it. */
async function start(mode: 'normal' | 'stubborn' | 'deaf' | 'hook') {
  const p = nodePtySpawner({ file: process.execPath, args: [FIXTURE, mode], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 80, rows: 10 });
  let out = '';
  p.onData((d) => { out += d; });
  const pids = () => /PIDS (\d+) (\d+) (\d+)/.exec(out)?.slice(1).map(Number);
  for (let i = 0; i < 200 && !pids(); i++) await sleep(50);
  const [leader, shares, left] = pids() ?? assert.fail(`the fixture printed its pids: ${out}`);
  assert.equal(leader, p.pid);
  const cleanup = async () => { await stopPty(p, 0); process.kill(left, 'SIGKILL'); }; // `left` is alive: nothing here but this ends it
  return { p, leader, shares, left, cleanup };
}

/** What Windows says is attached to that process's console, but the one that asks. */
const inConsole = (pid: number) => new Promise<number[]>((resolve, reject) => {
  const asks = fork(fileURLToPath(import.meta.resolve('node-pty/lib/conpty_console_list_agent.js')), [String(pid)], { silent: true });
  asks.on('message', (m: { consoleProcessList: number[] }) => resolve(m.consoleProcessList.filter((x) => x !== asks.pid)));
  asks.on('exit', (code) => { if (code) reject(new Error('no console to ask')); });
});

test('N-14 AC-1: on Windows a stop ends the process and what shares its console, also where they ignore the hang-up, and nothing else: a terminal beside it runs on', windows, async () => {
  const stopped = await start('stubborn'), beside = await start('normal');
  try {
    assert.deepEqual((await inConsole(stopped.leader)).sort(), [stopped.leader, stopped.shares].sort(), 'its console holds these two: not this process, nor the terminal beside it');
    const t0 = Date.now(), exit = await stopPty(stopped.p), ms = Date.now() - t0;
    assert.equal(isAlive(stopped.leader), false, `the process has ended (the stop answered ${JSON.stringify(exit)} after ${ms} ms)`);
    assert.ok(exit && ms < 10_000, `${JSON.stringify(exit)} after ${ms} ms`);
    for (let i = 0; i < 120 && isAlive(stopped.shares); i++) await sleep(50); // Windows gives one that ignores it 5 s
    assert.equal(isAlive(stopped.shares), false, 'and what shares its console');
    assert.deepEqual([beside.leader, beside.shares, beside.left, stopped.left].map(isAlive), [true, true, true, true], 'and nothing else');
  } finally { await stopped.cleanup(); await beside.cleanup(); }
});

test('N-14 AC-1: on Windows it is the closed console that ends what shares it, while the process itself still ignores the hang-up; nothing typed reaches that one any more', windows, async (t) => {
  const s = await start('deaf');
  const { WindowsTerminal } = require('node-pty/lib/windowsTerminal.js') as { WindowsTerminal: { prototype: { _write(): void; resize(): void } } };
  try {
    s.p.write('a'); s.p.resize(81, 10);
    const reached = [t.mock.method(WindowsTerminal.prototype, '_write'), t.mock.method(WindowsTerminal.prototype, 'resize')];
    s.p.write('a'); s.p.resize(82, 10);
    assert.deepEqual(reached.map((m) => m.mock.callCount()), [1, 1], 'before the stop both reach node-pty');
    const stopping = stopPty(s.p);
    for (let i = 0; i < 60 && isAlive(s.shares); i++) await sleep(50); // 3 s: the process itself is ended after 4
    assert.deepEqual([s.shares, s.leader].map(isAlive), [false, true], 'a child ends with its parent on Windows, so only while that one runs does this say anything');
    s.p.write('late'); s.p.resize(83, 10);
    assert.deepEqual(reached.map((m) => m.mock.callCount()), [1, 1], 'what they would use is freed');
    assert.ok(await stopping);
    assert.equal(isAlive(s.leader), false);
  } finally { await s.cleanup(); }
});

test('N-14 AC-1: on Windows a process that needs a moment to end by itself gets it, as a SessionEnd hook does', windows, async () => {
  const s = await start('hook');
  try {
    assert.deepEqual(await stopPty(s.p), { exitCode: 7 }, 'its own code, 300 ms after the hang-up');
    assert.equal(isAlive(s.leader), false);
  } finally { await s.cleanup(); }
});

test('N-14 AC-1: on Windows eight stopped at once, one of them in the middle of a long paste and one before it drew anything, all end, and this process goes on', windows, async () => {
  const uncaught: unknown[] = [], heard = (e: unknown) => { uncaught.push(e); };
  process.on('uncaughtException', heard);
  const many = await Promise.all(Array.from({ length: 7 }, () => start('normal')));
  const early = nodePtySpawner({ file: process.execPath, args: [FIXTURE, 'normal'], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 80, rows: 10 });
  try {
    early.resize(100, 20);
    many[0].p.write('x'.repeat(1_000_000));
    many[0].p.kill();
    const exits = await Promise.all([...many.map((s) => s.p), early].map((p) => stopPty(p)));
    for (const s of many) { s.p.write('late'); s.p.resize(90, 12); }
    assert.ok(exits.every(Boolean), JSON.stringify(exits));
    assert.deepEqual([...many.map((s) => s.leader), early.pid].filter(isAlive), []);
    await sleep(1500);
    assert.deepEqual(uncaught, []);
  } finally { process.off('uncaughtException', heard); for (const s of many) await s.cleanup(); await stopPty(early, 0); }
});

/** node-pty's own Windows terminal over a system that is played: `native` is what was asked of it, `ends` is the process ending, `closed` node-pty saying that the terminal is. */
function played(release = '10.0.26100') {
  const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent.js') as { WindowsPtyAgent: { prototype: object } };
  const native: string[] = [];
  const input = new EventEmitter();
  let told = (_: { exitCode: number }) => {};
  const agent = Object.assign(Object.create(WindowsPtyAgent.prototype), {
    _useConpty: true, _useConptyDll: false, _innerPid: 4242, _pty: 1, _inSocket: input, _outSocket: {}, _getConsoleProcessList: () => Promise.resolve([4242, 4243]),
    _conoutSocketWorker: { dispose() { native.push('stop reading'); } }, _ptyNative: { kill: () => { native.push('close the console'); } },
  }) as WindowsPty['_agent'] & { kill(): void; _exitCode?: number };
  // windowsTerminal.js, kill(): the terminal's own part closes nothing of the system's.
  const p: WindowsPty = { pid: 4242, _agent: agent, kill: () => { agent.kill(); }, onExit: (cb) => { told = cb; } };
  const end = windowsEnd(p, { release, terminate: (pid) => { native.push(`end ${pid}`); } });
  return { end, native, input, ends: (code: number) => { agent._exitCode = code; }, closed: () => told({ exitCode: agent.exitCode as number }) };
}

test('N-14 AC-1: closing its console is all a stop does on Windows at first: node-pty\'s own code then ends nobody by a pid, which is another\'s soon after its process ended', async (t) => {
  const killed: number[] = [];
  t.mock.method(process, 'kill', (pid: number) => { killed.push(pid); return true; });
  const w = played();
  w.end.kill('SIGHUP');
  w.end.kill('SIGHUP');
  await sleep(50);
  assert.deepEqual([w.native, killed], [['close the console', 'stop reading'], []], 'once, however often it is asked');
  w.input.emit('error', new Error('write EOF')); // a paste that was on its way: thrown here, it would end the node
  w.end.kill('SIGKILL');
  await sleep(50);
  assert.deepEqual(w.native.slice(2), ['end 4242'], 'only its own process, and only when told to');
});

test('N-14 AC-1: a process is ended by its pid only while node-pty holds it: one that ended a moment before is not, nor one node-pty has not told of yet', async () => {
  const w = played();
  w.end.kill('SIGKILL');
  w.ends(0); // it ended in the same step: that pid can be another's from here on
  await sleep(50);
  assert.deepEqual(w.native, ['close the console', 'stop reading']);
  const quiet = played(), told: PtyExit[] = [];
  quiet.end.onExit((e) => { told.push(e); });
  quiet.ends(3);
  quiet.end.kill('SIGHUP');
  await sleep(50);
  assert.deepEqual([quiet.native, told], [[], [{ exitCode: 3 }]], 'nothing left to end, and its exit is told now');
});

test('N-14 AC-1: before Windows 11 24H2 closing a console waits for all in it, and this process with it: there the process is ended at once and its console left alone', async () => {
  for (const release of ['10.0.22631', '10.0.19045']) {
    const w = played(release);
    w.end.kill('SIGHUP');
    await sleep(50);
    assert.deepEqual(w.native, ['end 4242'], release);
  }
});

test('N-14 AC-2: the exit is told once the process has ended, once, and not when node-pty says that its terminal closed', async () => {
  const w = played(), told: PtyExit[] = [];
  w.end.onExit((e) => { told.push(e); });
  const off = w.end.onExit(() => { throw new Error('taken back'); });
  off();
  w.end.kill('SIGHUP');
  w.closed(); // a second after the console, whether or not the process has ended
  await sleep(250);
  assert.deepEqual([w.end.exit, told], [null, []], 'it runs on');
  w.ends(9);
  await sleep(250);
  assert.deepEqual([w.end.exit, told], [{ exitCode: 9 }, [{ exitCode: 9 }]]);
  w.closed();
  await sleep(150);
  assert.equal(told.length, 1);
});

test('N-14 AC-3: a stop answers that the process still runs when it does, on every system', async () => {
  const asked: Array<string | undefined> = [];
  const p: PtyProcess = { pid: 2 ** 26, exit: null, write() {}, resize() {}, kill: (s) => { asked.push(s); }, onData: () => () => {}, onExit: () => () => {} };
  assert.equal(await stopPty(p, 100), null);
  assert.deepEqual(asked, ['SIGHUP', 'SIGKILL'], 'asked, given time, then ended');
});
