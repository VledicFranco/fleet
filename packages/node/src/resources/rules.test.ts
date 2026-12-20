// The rules of what a session takes: its own processes and no others, its CPU between two readings, the owner's limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProcUse } from './port.ts';
import { cpuPct, memoryLimitOf, memoryOf, overLimit, sessionProcs } from './rules.ts';

const MB = 1024 * 1024;
const proc = (pid: number, ppid: number, over: Partial<ProcUse> = {}): ProcUse => ({ pid, ppid, pgid: pid, started: pid, memBytes: 10 * MB, cpuMs: 0, endedCpuMs: 0, ...over });
const table = (...procs: ProcUse[]) => new Map(procs.map((p) => [p.pid, p]));
const pids = (m: Map<string, ProcUse[]>, id: string) => m.get(id)?.map((p) => p.pid).sort((a, b) => a - b);

test('a session is its claude, all that descends from it and its process group; nothing of the node or of another session', () => {
  const t = table(proc(1, 0), proc(50, 1), proc(100, 50), proc(101, 100), proc(102, 101), proc(103, 1, { pgid: 100 }), proc(200, 50), proc(201, 200), proc(300, 1));
  const got = sessionProcs(t, [{ id: 'a', pid: 100 }, { id: 'b', pid: 200 }, { id: 'gone', pid: 999 }], new Map());
  assert.deepEqual(pids(got, 'a'), [100, 101, 102, 103]);
  assert.deepEqual(pids(got, 'b'), [200, 201]);
  assert.equal(got.has('gone'), false, 'its claude is not running: no reading, not a reading of zero');
  assert.equal(memoryOf(got.get('a')!), 40 * MB);
});

test('what outlives the shell that started it stays its session\'s, with what it starts; a reused pid does not', () => {
  const first = sessionProcs(table(proc(100, 50), proc(101, 100), proc(102, 101), proc(103, 101)), [{ id: 'a', pid: 100 }], new Map());
  // The shell (101) ended: its children hang from init now. 103 ended too, and its pid is another program's.
  const then = table(proc(100, 50), proc(102, 1), proc(104, 102), proc(103, 1, { started: 999 }));
  assert.deepEqual(pids(sessionProcs(then, [{ id: 'a', pid: 100 }], first), 'a'), [100, 102, 104]);
  assert.deepEqual(pids(sessionProcs(then, [{ id: 'a', pid: 100 }], new Map()), 'a'), [100], 'one never seen in the session cannot be told to be its');
});

test('CPU is what the session used since the reading before, in % of one core', () => {
  const before = [proc(100, 1, { cpuMs: 5000 }), proc(101, 100, { cpuMs: 1000 })];
  assert.equal(cpuPct([proc(100, 1, { cpuMs: 6000 }), proc(101, 100, { cpuMs: 1500 })], before, 10_000), 15);
  assert.equal(cpuPct([proc(100, 1, { cpuMs: 5000 }), proc(101, 100, { cpuMs: 1000 }), proc(102, 100, { cpuMs: 25_000 })], before, 10_000), 250, 'one that started since counts whole');
  assert.equal(cpuPct([proc(100, 1, { cpuMs: 5000 }), proc(101, 100, { cpuMs: 40, started: 999 })], before, 10_000), 0, 'the pid is another process by now');
});

test('a command that ended counts where its parent was given its time, without what was already counted', () => {
  const before = [proc(100, 1, { cpuMs: 5000, endedCpuMs: 2000 }), proc(101, 100, { cpuMs: 1000 })];
  // 101 ran on to 3000 ms and ended, and a command no reading saw used 500: its parent has 3500 more.
  assert.equal(cpuPct([proc(100, 1, { cpuMs: 5000, endedCpuMs: 5500 })], before, 10_000), 25);
  // Not given (Windows, macOS, or it left the tree): never below what the running ones used.
  assert.equal(cpuPct([proc(100, 1, { cpuMs: 5100, endedCpuMs: 2000 })], before, 10_000), 1);
});

test('the limit: unset is none, and one that cannot be read starts no new work instead of lifting it', () => {
  assert.deepEqual(memoryLimitOf(undefined), { mb: null, problem: null });
  assert.deepEqual(memoryLimitOf(' '), { mb: null, problem: null });
  assert.deepEqual(memoryLimitOf('6000'), { mb: 6000, problem: null });
  for (const bad of ['6GB', '0', '-1', '1.5', 'none']) {
    const l = memoryLimitOf(bad);
    assert.equal(l.mb, null);
    assert.match(l.problem!, new RegExp(`FLEET_MAX_MEMORY_MB=${bad} is not a whole number of MB`));
  }
});

test('past the limit, the refusal says the limit, what is used and which sessions use most', () => {
  const s = (name: string, mb: number) => ({ name, memBytes: mb * MB });
  const all = [s('docs', 200), s('build', 2100), s('web', 1400), s('api', 900)];
  assert.equal(overLimit(4600, all), null, 'at the limit is not past it');
  assert.equal(overLimit(4000, all), 'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: build 2100 MB, web 1400 MB, api 900 MB. Stop one to start another');
  assert.match(overLimit(1, [s(`a\n${'x'.repeat(5000)}`, 2)])!, /The most: a x{58} 2 MB\. Stop/, 'a name is free text: one line, and not all of it');
});
