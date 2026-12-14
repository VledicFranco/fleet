import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processTable } from '@fleet/terminal';
import { DataDirInUse, DataDirLock, lockHolder } from './index.ts';

const ps = (ppid: number, command = 'node fleet-node') => ({ pid: 50, ppid, pgid: 50, command });
const alive = (...pids: number[]) => (pid: number) => pids.includes(pid);

test('a lock held by a live node is live, by a dead or recycled pid stale', () => {
  const held = { pid: 50, command: 'node fleet-node' };
  assert.equal(lockHolder(held, 99, alive(50), ps(1)), 'live', 'no keeper recorded: a second node on the data dir');
  assert.equal(lockHolder(held, 99, alive(), undefined), 'stale', 'dead');
  assert.equal(lockHolder(held, 99, alive(50), ps(1, 'vim notes.txt')), 'stale', 'its pid runs something else now');
  assert.equal(lockHolder(held, 99, alive(50), undefined), 'live', 'without ps, a live pid is taken at its word');
  assert.equal(lockHolder({ pid: 99 }, 99, alive(99), ps(1)), 'stale', 'our own pid');
  assert.equal(lockHolder({}, 99, alive(), undefined), 'stale', 'garbage');
});

test('a lock with no pid is stale, whatever is alive', () => {
  assert.equal(lockHolder({}, 99, () => true, undefined), 'stale');
  assert.equal(lockHolder({ command: 'node fleet-node', keeper: 40 }, 99, () => true, ps(40)), 'stale');
});

test('a lock held by a node whose keeper is gone is orphaned (it is stopping): one still under its keeper is live', () => {
  const held = { pid: 50, command: 'node fleet-node', keeper: 40 };
  assert.equal(lockHolder(held, 99, alive(50, 40), ps(40)), 'live', 'its keeper still runs it: two keepers for one node');
  assert.equal(lockHolder(held, 99, alive(50), ps(1)), 'orphaned', 'its keeper was killed hard: it was handed to init');
  assert.equal(lockHolder(held, 99, alive(50, 40), ps(1)), 'orphaned', 'handed on, even if a process now has that pid');
  assert.equal(lockHolder(held, 99, alive(50, 40), undefined), 'live', 'without ps, a live keeper is taken at its word');
  assert.equal(lockHolder(held, 99, alive(50), undefined), 'orphaned', 'without ps, a dead keeper: it is stopping');
});

test('the lock records its keeper, and tells a node still run by its keeper from one whose keeper is gone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-lock-test-'));
  // The holder: a process this test runs (so its parent is this process), standing in for the node holding the lock.
  const holder = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    await new Promise((r) => holder.once('spawn', r));
    const command = (await processTable()).get(holder.pid!)?.command ?? '';
    assert.ok(command, 'ps shows the holder');
    const write = (keeper: number) => fs.writeFileSync(path.join(dir, 'node.lock'), JSON.stringify({ pid: holder.pid, command, keeper }));
    const refusal = async () => { try { await new DataDirLock(dir, 4242).acquire(); return 'acquired'; } catch (e) { return e instanceof DataDirInUse ? (e.orphaned ? 'orphaned' : 'live') : String(e); } };
    write(process.pid);
    assert.equal(await refusal(), 'live', 'its keeper (this process) still runs it');
    write(999_999);
    assert.equal(await refusal(), 'orphaned', 'the keeper recorded is no longer its parent');
    holder.kill('SIGKILL');
    await new Promise((r) => holder.once('exit', r));
    assert.equal(await refusal(), 'acquired', 'its holder is gone: stale, taken over');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'node.lock'), 'utf8')).keeper, 4242, 'recorded with its keeper');
  } finally {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
