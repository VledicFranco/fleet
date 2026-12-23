import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { nodePtySpawner, stopPty, terminateKnown, processTable, descendantsOf, treeOf, treesOf, isAlive, TerminalMirror, type PtyProcess } from './index.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/tree.mjs', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long this process has waited for a CPU so far, in ms: Linux tells it (/proc/self/schedstat), elsewhere 0. */
function cpuWait(): number {
  try { return Number(fs.readFileSync('/proc/self/schedstat', 'utf8').split(' ')[1]) / 1e6; } catch { return 0; }
}
/**
 * What a look counts of the `gap` since the one before, `waited` of it for a CPU. Whole up to 100 ms: a starved
 * computer holds a look that long while a timer runs on. Past that, all but the wait: a stop blocking this process
 * counts, however it slices the block, and a busy computer holding it up does not. A busy-wait (a loop spinning
 * until a deadline) counts only the CPU it got on a starved computer, since no clock tells it from slowed work: a
 * calm run catches it.
 */
const counted = (gap: number, waited: number) => Math.max(Math.min(gap, 100), gap - waited);
/**
 * What `start` gives, and how long it took in looks 10 ms apart, each `counted`. The clock starts before `start` is
 * called: a stop that blocks before its first await counts too. Where nothing tells the wait, the clock counts whole.
 */
async function took<T>(start: () => Promise<T>): Promise<{ got: T; ms: number }> {
  let ms = 0, last = Date.now(), held = cpuWait();
  const look = () => {
    const [now, w] = [Date.now(), cpuWait()];
    ms += counted(now - last, w - held);
    [last, held] = [now, w];
  };
  const t = setInterval(look, 10).unref(); // a stop that never ends fails the test, and does not hold its process
  try { const got = await start(); look(); return { got, ms }; } finally { clearInterval(t); }
}

/**
 * Those of `pids` that still run and are not dying. stopPty promises each is gone or sent SIGKILL, and on a busy computer
 * a killed one takes a while to go: Linux tells (/proc) a zombie, one exiting, or one with SIGKILL pending. Elsewhere
 * alive is running.
 */
function running(pids: number[]): number[] {
  return pids.filter((pid) => {
    let stat: string, status: string;
    try { [stat, status] = ['stat', 'status'].map((f) => fs.readFileSync(`/proc/${pid}/${f}`, 'utf8')); } catch { return !fs.existsSync('/proc/self') && isAlive(pid); }
    const [state, , , , , , flags] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const killed = [...status.matchAll(/^(?:SigPnd|ShdPnd):\s+([0-9a-f]+)$/gm)].some((m) => (parseInt(m[1].slice(-4), 16) & 0x100) !== 0);
    return !/^[ZX]$/.test(state) && (Number(flags) & 0x4) === 0 && !killed; // 0x4: PF_EXITING; 0x100: SIGKILL
  });
}

async function spawnTree(mode: 'normal' | 'stubborn'): Promise<{ p: PtyProcess; pids: number[] }> {
  const p = nodePtySpawner({ file: process.execPath, args: [FIXTURE, mode], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 80, rows: 10 });
  const m = new TerminalMirror(80, 10);
  p.onData((d) => m.write(d));
  let pids: number[] = [];
  for (let i = 0; i < 100 && !pids.length; i++) {
    await sleep(50);
    await m.flush();
    const hit = /PIDS (\d+) (\d+) (\d+)/.exec(m.screenText());
    if (hit) pids = hit.slice(1).map(Number);
  }
  m.dispose();
  assert.equal(pids.length, 3, 'fixture printed its pids');
  return { p, pids };
}

const cleanup = (pids: number[]) => { for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } };

test('process table lists this process and its parent', async () => {
  const t = await processTable();
  if (process.platform === 'win32') return;
  assert.equal(t.get(process.pid)?.ppid, process.ppid);
  assert.ok(descendantsOf(t, process.ppid).some((p) => p.pid === process.pid));
});

test('stopPty ends the claude-like leader and everything it started, across process groups', { skip: process.platform === 'win32' }, async () => {
  const { p, pids } = await spawnTree('normal');
  try {
    assert.ok(pids.every(isAlive), 'tree is up');
    const exit = await stopPty(p, 2000);
    assert.ok(exit);
    assert.deepEqual(running(pids), [], 'leader, same-group child (ignores SIGTERM) and detached child are all gone');
  } finally { cleanup(pids); }
});

test('a look counts its gap whole up to 100 ms, and past that all but what this process waited for a CPU', () => {
  assert.deepEqual([counted(60, 50), counted(200, 0), counted(450, 0), counted(450, 300), counted(450, 440)], [60, 200, 450, 150, 100]);
});

test('the clock counts what blocks this process before the first await of what it times', async () => {
  const { ms } = await took(async () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); });
  // 100 of them at least, whatever the computer does: it can wait for a CPU inside the block too, which is taken off (seen: 99 ms). A clock begun later has none.
  assert.ok(ms >= 100, `a block of 300 ms (${ms} ms)`);
});

test('stopPty escalates to SIGKILL when the leader ignores SIGHUP', { skip: process.platform === 'win32' }, async () => {
  const { p, pids } = await spawnTree('stubborn');
  try {
    const { got: exit, ms } = await took(() => stopPty(p, 500));
    assert.ok(ms < 5000, `bounded: 5 s at most, its grace being 0.5 s (${ms} ms)`);
    assert.equal(exit?.signal, 9);
    assert.deepEqual(running(pids), []);
  } finally { cleanup(pids); }
});

test('stopPty on a process that already exited returns at once', async () => {
  const p = nodePtySpawner({ file: '/bin/sh', args: ['-c', 'exit 3'], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 40, rows: 5 });
  for (let i = 0; i < 100 && !p.exit; i++) await sleep(20);
  assert.equal(p.exit?.exitCode, 3);
  const { got, ms } = await took(() => stopPty(p));
  assert.equal(got?.exitCode, 3);
  assert.ok(ms < 3000, `at once, not after its grace of 4 s (${ms} ms)`); // it asks `ps`, whose own wait for a CPU no clock here takes off
});

test('terminateKnown only hits a remembered process if the same pid still runs the same command', { skip: process.platform === 'win32' }, async () => {
  // An unrelated live process we "remember" from before a crash. Detached: we never touch our own process group.
  const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)', 'fleet-recycled-pid-check'], { stdio: 'ignore', detached: true });
  try {
    await sleep(200);
    const real = (await processTable()).get(other.pid!)!;
    assert.ok(real, 'unrelated process is listed');
    assert.deepEqual(await terminateKnown([{ ...real, command: 'what-it-ran-before-the-pid-was-recycled' }], { graceMs: 200 }), []);
    assert.ok(isAlive(other.pid!), 'a recycled pid is left alone');
    assert.deepEqual(await terminateKnown([real], { graceMs: 500 }), [other.pid]);
    for (let i = 0; i < 40 && isAlive(other.pid!); i++) await sleep(25);
    assert.equal(isAlive(other.pid!), false);
  } finally { other.kill('SIGKILL'); }
});

test('treesOf gives each owner its roots, what they started and the groups these lead; a process once, to the first that reaches it', () => {
  const p = (pid: number, ppid: number, pgid = 0) => ({ pid, ppid, pgid });
  const t = new Map([
    p(1, 0, 1), p(100, 1, 100), p(101, 100, 101), p(102, 101, 101), p(103, 1, 101), p(104, 103, 104), p(105, 1, 100), // 103 and 105 left their parent, not its group
    p(200, 100, 200), p(201, 200, 200), p(300, 1, 300),
  ].map((x) => [x.pid, x]));
  const pids = (owners: Array<{ id: string; roots: number[] }>) => [...treesOf(t, owners)].map(([id, own]) => [id, own.map((x) => x.pid).sort((a, b) => a - b)]);
  assert.deepEqual(pids([{ id: 'a', roots: [101] }, { id: 'b', roots: [200, 300, 999] }]), [['a', [101, 102, 103, 104]], ['b', [200, 201, 300]]]);
  assert.deepEqual(pids([{ id: 'a', roots: [100, 101] }, { id: 'b', roots: [200] }]), [['a', [100, 101, 102, 103, 104, 105, 200, 201]], ['b', []]]);
  const flat = new Map([p(0, 0), p(4, 0), p(50, 4), p(51, 50), p(60, 4)].map((x) => [x.pid, x])); // Windows: pid 0 is its own parent, and no groups
  assert.deepEqual([...treesOf(flat, [{ id: 'a', roots: [50] }, { id: 'all', roots: [0] }])].map(([, own]) => own.map((x) => x.pid)), [[50, 51], [0, 4, 60]]);
});

test('treeOf lists descendants and process-group members, not the root', { skip: process.platform === 'win32' }, async () => {
  const { p, pids } = await spawnTree('normal');
  try {
    const tree = treeOf(await processTable(), p.pid).map((x) => x.pid);
    assert.ok(tree.includes(pids[1]) && tree.includes(pids[2]));
    assert.ok(!tree.includes(p.pid));
    await stopPty(p, 1000);
  } finally { cleanup(pids); }
});

test('stopPty right after a start still catches children spawned during the grace period', { skip: process.platform === 'win32' }, async () => {
  const marker = `fleet-late-${process.pid}-${Date.now()}`;
  const p = nodePtySpawner({ file: process.execPath, args: [FIXTURE, 'late', marker], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 80, rows: 10 });
  const m = new TerminalMirror(80, 10);
  p.onData((d) => m.write(d));
  for (let i = 0; i < 100; i++) { await sleep(20); await m.flush(); if (m.screenText().includes('READY')) break; }
  m.dispose();
  const mine = async () => [...(await processTable()).values()].filter((x) => x.pid !== p.pid && x.command.includes(`${marker}-`)).map((x) => x.pid);
  try {
    assert.deepEqual(await mine(), [], 'children not started yet');
    await stopPty(p, 3000);
    assert.deepEqual(await mine(), [], 'the detached child spawned after the first look is gone too');
  } finally { cleanup(await mine()); }
});
