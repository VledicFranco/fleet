import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { nodePtySpawner, stopPty, terminateKnown, processTable, descendantsOf, treeOf, treesOf, isAlive, TerminalMirror, type PtyProcess } from './index.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/tree.mjs', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    assert.deepEqual(pids.filter(isAlive), [], 'leader, same-group child (ignores SIGTERM) and detached child are all gone');
  } finally { cleanup(pids); }
});

test('stopPty escalates to SIGKILL when the leader ignores SIGHUP', { skip: process.platform === 'win32' }, async () => {
  const { p, pids } = await spawnTree('stubborn');
  try {
    const t0 = Date.now();
    const exit = await stopPty(p, 500);
    assert.ok(Date.now() - t0 < 5000, 'bounded');
    assert.equal(exit.signal, 9);
    assert.deepEqual(pids.filter(isAlive), []);
  } finally { cleanup(pids); }
});

test('stopPty on a process that already exited returns at once', async () => {
  const p = nodePtySpawner({ file: '/bin/sh', args: ['-c', 'exit 3'], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 40, rows: 5 });
  for (let i = 0; i < 100 && !p.exit; i++) await sleep(20);
  assert.equal(p.exit?.exitCode, 3);
  const t0 = Date.now();
  assert.equal((await stopPty(p)).exitCode, 3);
  assert.ok(Date.now() - t0 < 1500);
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
    await stopPty(p, 1000);
    assert.deepEqual(await mine(), [], 'the detached child spawned after the first look is gone too');
  } finally { cleanup(await mine()); }
});
