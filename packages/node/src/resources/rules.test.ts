// The rules of what a session takes: its own processes and no others, its CPU between two readings, the owner's limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomKind } from '@fleet/protocol';
import type { ProcUse } from './port.ts';
import { cpuPct, firstSentence, isLeftover, isYoung, limitsOf, memoryLimitOf, memoryOf, nextReadingIn, overLimit, sessionProcs, unmeasured } from './rules.ts';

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

test('the computer\'s processes are gone through once, however many were the sessions\' already', () => {
  let passes = 0;
  class Counted extends Map<number, ProcUse> { override values() { passes++; return super.values(); } }
  const sessions = [1000, 2000, 3000].map((pid) => ({ id: `s${pid}`, pid }));
  // Each session is a chain of 200: a shell in a shell in a shell.
  const t = new Counted(sessions.flatMap((s) => Array.from({ length: 200 }, (_, i) => proc(s.pid + i, i ? s.pid + i - 1 : 1))).map((p) => [p.pid, p]));
  const first = sessionProcs(t, sessions, new Map());
  passes = 0;
  const second = sessionProcs(t, sessions, first);
  assert.equal(passes, 1);
  assert.deepEqual([...second.values()].map((own) => own.length), [200, 200, 200]);
});

test('the next reading comes sooner than the hub forgets this one, though the computer slept through one for hours', () => {
  assert.equal(nextReadingIn(20, 10_000), 10_000);
  assert.equal(nextReadingIn(1000, 10_000), 20_000, 'a slow one moves the next away');
  assert.equal(nextReadingIn(5000, 10_000), 100_000);
  assert.equal(nextReadingIn(8 * 3_600_000, 10_000), 100_000);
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
  for (const bad of ['6GB', '0', '-1', '1.5', 'none', '1000001', '1e300']) {
    const l = memoryLimitOf(bad);
    assert.equal(l.mb, null);
    assert.match(l.problem!, new RegExp(`^node memory cap unreadable: FLEET_MAX_MEMORY_MB=${bad} is not a whole number of MB from 1 to 1000000\\.`), 'the hub knows it by its start');
  }
});

test('both limits as the owner wrote them: 8 sessions where none is set, and a session cap that cannot be read starts no new work either', () => {
  assert.deepEqual(limitsOf({}), { maxSessions: 8, memoryLimit: { mb: null, problem: null }, problems: [] });
  assert.deepEqual(limitsOf({ FLEET_MAX_SESSIONS: '0', FLEET_MAX_MEMORY_MB: '6000' }), { maxSessions: 0, memoryLimit: { mb: 6000, problem: null }, problems: [] });
  for (const bad of ['8x', '-1', '2.5', '1001', 'none']) {
    const cap = `node session cap unreadable: FLEET_MAX_SESSIONS=${bad} is not a whole number from 0 to 1000. No new work starts on this node until it is fixed`;
    assert.deepEqual(limitsOf({ FLEET_MAX_SESSIONS: bad, FLEET_MAX_MEMORY_MB: '6000' }), { maxSessions: 8, memoryLimit: { mb: null, problem: cap }, problems: [cap] });
    assert.deepEqual(limitsOf({ FLEET_MAX_SESSIONS: bad, FLEET_MAX_MEMORY_MB: '6GB' }).problems, [cap, memoryLimitOf('6GB').problem], 'both are said');
  }
});

test('past the limit, the refusal says the limit, what is used and which sessions use most', () => {
  const s = (name: string, mb: number) => ({ name, memBytes: mb * MB, young: false });
  const all = [s('docs', 200), s('build', 2100), s('web', 1400), s('api', 900)];
  assert.equal(overLimit(4600, all), null, 'at the limit is not past it');
  assert.equal(overLimit(4000, all), 'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: build 2100 MB, web 1400 MB, api 900 MB. Stop one to start another');
  assert.match(overLimit(1, [s(`a\n${'x'.repeat(5000)}`, 2)])!, /The most: a x{58} 2 MB\. Stop/, 'a name is free text: one line, and not all of it');
});

test('a hidden session counts and is not named, however much it takes; where the others fit without it, the refusal says to wait and names none to stop', () => {
  const s = (name: string | null, mb: number) => ({ name, memBytes: mb * MB, young: false });
  const all = [s(null, 3000), s('a', 400), s('b', 300), s(null, 2000), s('c', 200), s('d', 100)]; // 1000 MB without the hidden ones
  assert.match(overLimit(999, all)!, /take 6000 MB .* The most: a 400 MB, b 300 MB, c 200 MB\. Stop one to start another$/);
  assert.equal(overLimit(1000, all), "node memory cap held: its sessions take 6000 MB and may take 1000 MB together (FLEET_MAX_MEMORY_MB). A short check of Fleet's own is running, and ends by itself. Ask again in a few minutes");
  assert.match(overLimit(400, [s(null, 500)])!, /take 500 MB .*\. A short check of Fleet's own is running, and ends by itself\. Ask again in a few minutes$/, 'nothing else runs');
});

test('O-12 AC-2: a check of Fleet\'s own that did not end is waited for by nobody: the refusal is the owner\'s to act on, and says so; one that can still end is waited for, also beside one that did not', () => {
  const s = (name: string | null, mb: number, leftover = false) => ({ name, memBytes: mb * MB, young: false, leftover });
  const reached = (used: number, then: string) => `node memory cap reached: with a check of Fleet's own that did not end, its sessions take ${used} MB and may take 1000 MB together (FLEET_MAX_MEMORY_MB). ${then}`;
  assert.equal(overLimit(1000, [s('a', 600), s(null, 500, true)]), reached(1100, 'Restart that computer to end the check, or stop a session there'));
  assert.equal(overLimit(1000, [s(null, 600, true), s(null, 500, true)]), reached(1100, 'Restart that computer to end the check'), 'nothing else runs');
  assert.equal(overLimit(1000, [s('a', 100), s(null, 600, true), s(null, 500, true)]), reached(1200, 'Restart that computer to end the check'), 'stopping a session would make no room');
  assert.match(overLimit(1000, [s('a', 300), s(null, 500, true), s(null, 500)])!, /^node memory cap held: /, 'once the fresh one ends there is room');
  assert.equal(overLimit(1000, [s('a', 600), s(null, 500, true), s(null, 500)]), reached(1600, 'Restart that computer to end the check, or stop a session there'), 'its end alone makes no room');
  assert.match(overLimit(1000, [s('a', 1100), s(null, 500, true)])!, /^node memory cap reached: its sessions .* The most: a 1100 MB\. Stop one/, 'the named ones alone pass it');
  assert.equal(overLimit(1000, [s('a', 400), s(null, 500, true)]), null);
  assert.deepEqual([isLeftover(1000, 240_999, false), isLeftover(1000, 241_000, false), isLeftover(1000, 1001, true)], [false, true, true], 'older than any check lasts, or its stop is over and it runs on');
});

test('a session that just started holds a place: what the others take on average, 700 MB at least, or what it takes where that is more', () => {
  const s = (memMb: number, young = false) => ({ name: 'build', memBytes: memMb * MB, young });
  assert.equal(overLimit(4000, [s(3500), s(5)]), null, 'at 3505 MB, and neither is young');
  assert.equal(overLimit(4000, [s(3500), s(5, true)]), 'node memory cap held: its sessions take 3505 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 1 just started and will grow, so they count as 7000 MB for now. Ask again in a minute');
  assert.equal(overLimit(2000, [s(300), s(300), s(5, true), s(0, true)]), null, '300 + 300 + 700 + 700');
  assert.match(overLimit(1999, [s(300), s(300), s(5, true), s(0, true)])!, /^node memory cap held: .* but 2 just started .* count as 2000 MB/);
  assert.match(overLimit(1300, [s(5, true), s(5, true)])!, /count as 1400 MB/, 'none to go by: 700 MB each');
  assert.equal(overLimit(1200, [s(1100, true)]), null, 'one that has grown already counts as what it takes');
  assert.match(overLimit(1000, [s(1100, true)])!, /^node memory cap reached: /);
  assert.equal(isYoung(1000, 60_999), true);
  assert.equal(isYoung(1000, 61_000), false);
  assert.equal(isYoung(1000, 500), true, 'it started after the reading');
});

test('the first sentence of every refusal has the figures and no session\'s name', () => {
  const build = { name: 'secret plan', memBytes: 900 * MB, young: false };
  for (const refusal of [overLimit(800, [build])!, overLimit(1000, [build, { ...build, young: true, memBytes: 0 }])!, unmeasured(800, 150_000, 'secret plan'), memoryLimitOf('6GB').problem!]) {
    assert.match(firstSentence(refusal), /^node memory cap .*\d/);
    assert.doesNotMatch(firstSentence(refusal), /secret plan|\. /);
  }
});

test('a limit that cannot be measured: the refusal says so, since when, and what the system said, after its first sentence', () => {
  assert.equal(unmeasured(4000, 150_000, 'PowerShell ended (1):\n no Add-Type'), 'node memory cap not measurable: its sessions may take 4000 MB together (FLEET_MAX_MEMORY_MB), and what they take could not be read for 2 min. The system said: PowerShell ended (1): no Add-Type. No new work starts on this node until it can be read, or the limit is unset');
  assert.doesNotMatch(unmeasured(4000, 150_000, null), /The system said/);
});

test('O-12 AC-2: every refusal has its kind, in full and as its first sentence, whatever a session is called', () => {
  const s = (memMb: number, young = false) => ({ name: 'node memory cap held: x', memBytes: memMb * 1024 * 1024, young });
  const all: Array<[string, string]> = [
    [overLimit(1000, [s(1100)])!, 'reached'], [overLimit(1000, [s(600), { ...s(600), name: null }])!, 'held'], [overLimit(1000, [s(1100), { ...s(600), name: null }])!, 'reached'], [overLimit(1000, [s(600), s(5, true)])!, 'held'],
    [memoryLimitOf('4gb').problem!, 'unreadable'], [unmeasured(1000, 150_000, null), 'unmeasured'], [unmeasured(1000, 150_000, 'it broke'), 'unmeasured'],
  ];
  for (const [refusal, kind] of all) assert.deepEqual([roomKind(refusal), roomKind(firstSentence(refusal))], [kind, kind], refusal);
});
