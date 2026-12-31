// The watch: what it sends the hub, that one question answers for every session and a start asks none, and that a slow or
// failing one holds nothing up: no reading is invented, and the limit holds on the last one for 2 minutes, then refuses new
// work until it can be measured again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResourceReading } from '@fleet/protocol';
import type { MachineUse, ProcUse, ResourceReader } from './port.ts';
import { memoryLimitOf, type MemoryLimit } from './rules.ts';
import { ResourceWatch, type ResourceHost } from './watch.ts';

const MB = 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits for what a test needs, not for a fixed time: a busy computer takes longer. */
async function until(cond: () => boolean, what: string): Promise<void> {
  for (const end = performance.now() + 10_000; !cond(); await sleep(10)) if (performance.now() > end) assert.fail(`not within 10 s: ${what}`);
}
const proc = (pid: number, ppid: number, memMb: number): ProcUse => ({ pid, ppid, pgid: pid, started: 1, memBytes: memMb * MB, cpuMs: 0, endedCpuMs: 0 });

/** A reader a test drives: `answer` is what the next question gets, and the counts say what was asked. */
function fake(answer: () => Promise<Map<number, ProcUse>>) {
  const asked = { processes: 0, rests: 0 };
  const machine: MachineUse = { memBytes: 9000 * MB, totalBytes: 16_000 * MB, cpuMs: 0, cores: 8 };
  const reader: ResourceReader = {
    processes: () => { asked.processes++; return answer(); },
    machine: async () => ({ ...machine }),
    rest: () => { asked.rests++; },
  };
  return { reader, asked, machine };
}
const two = async () => new Map([proc(100, 1, 300), proc(101, 100, 200), proc(200, 1, 400)].map((p) => [p.pid, p]));
/** Started an hour ago, unless a test says otherwise: what they take is what they count as. */
const grown = () => performance.now() - 3_600_000;
function host(sessions = [{ id: 'a', name: 'build', pid: 100, startedAt: grown() }, { id: 'b', name: 'web', pid: 200, startedAt: grown() }]) {
  const sent: ResourceReading[] = [];
  const h: ResourceHost = { running: () => sessions, send: (r) => { sent.push(r); } };
  return { h, sent, sessions };
}

test('one question answers for every session; with none running nothing is asked, and the node is still told', async () => {
  const f = fake(two);
  const { h, sent, sessions } = host();
  const w = new ResourceWatch(f.reader, h);
  try {
    w.start();
    await sleep(20);
    assert.equal(f.asked.processes, 1);
    assert.equal(sent.length, 1);
    assert.deepEqual(ResourceReading.parse(JSON.parse(JSON.stringify(sent[0]))), sent[0], 'what the protocol says');
    assert.deepEqual(sent[0].sessions, [{ sessionId: 'a', memMb: 500, cpuPct: null, procs: 2 }, { sessionId: 'b', memMb: 400, cpuPct: null, procs: 1 }]);
    assert.deepEqual(sent[0].node, { memMb: 9000, totalMb: 16_000, cpuPct: null, cores: 8, sessionsMb: 900, limitMb: null, refuses: null });
  } finally { w.stop(); }
  sessions.length = 0;
  const idle = new ResourceWatch(f.reader, h);
  const rests = f.asked.rests;
  idle.start();
  await sleep(20);
  idle.stop();
  assert.equal(f.asked.processes, 1, 'no session, no question');
  assert.ok(f.asked.rests > rests, 'and whatever the reader kept for the next one is let go');
  assert.deepEqual(sent[1].sessions, []);
  assert.equal(sent[1].node.memMb, 9000);
});

test('E-11 AC-4: who goes by the readings too has them from the one question, and it is asked, with names, also with no session while they want it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const asked: string[] = [], heard: Array<[number | null, number]> = [];
  const f = fake(two), { h, sent, sessions } = host();
  const reader: ResourceReader = { ...f.reader, processes: (named) => { asked.push(named ? 'names' : 'plain'); return f.reader.processes(); }, rest: () => { asked.push('rest'); } };
  let wants = false;
  h.beside = { begin: () => wants, read: (table, machine) => { heard.push([table && table.size, machine.memBytes / MB]); } };
  const w = new ResourceWatch(reader, h);
  const read = async () => { asked.length = 0; heard.length = 0; assert.ok(await w.read()); return [asked, heard]; };
  assert.deepEqual(await read(), [['plain'], [[3, 9000]]]);
  wants = true;
  assert.deepEqual(await read(), [['names'], [[3, 9000]]], 'one question for both');
  sessions.length = 0;
  assert.deepEqual(await read(), [['names'], [[3, 9000]]]);
  wants = false;
  assert.deepEqual(await read(), [['rest'], [[null, 9000]]], 'not asked for: that is not an empty computer');
  assert.deepEqual(sent, [], 'only the round of its own sends');
});

test('E-11 AC-4: a fault of who goes by the readings costs neither the reading nor the limit, and a question that failed, came too late or was stopped is no reading for them', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  let answer = two, heard = 0;
  const f = fake(() => answer()), { h } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 800, problem: null });
  h.beside = { begin() { throw new Error('its file'); }, read() { throw new Error('its rules'); } };
  assert.ok(await w.read());
  assert.match(w.refusal('worker')!, /take 900 MB and may take 800 MB/);
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), ['[fleet-node] what goes by the reading failed: Error: its file', '[fleet-node] what goes by the reading failed: Error: its rules']);
  h.beside = { begin: () => true, read() { heard++; } };
  answer = async () => { throw new Error('no answer'); };
  assert.equal(await w.read(), false);
  let late = (_: Map<number, ProcUse>) => {};
  answer = () => new Promise((r) => { late = r; });
  const last = w.read();
  await until(() => f.asked.processes === 3, 'the question');
  w.stop();
  late(await two());
  assert.equal(await last, false);
  assert.equal(heard, 0);
});

test('O-12 AC-2: only a check of Fleet\'s own is ever one that did not end: beside one, a worker that has run for minutes is still a session to stop', async () => {
  const ago = (s: number) => performance.now() - s * 1000;
  const says = async (sessions: ReturnType<ResourceHost['running']>) => {
    const w = new ResourceWatch(fake(async () => new Map([proc(100, 1, 1000), proc(200, 1, 1000)].map((p) => [p.pid, p]))).reader, { running: () => sessions, send() {} }, { mb: 1500, problem: null });
    assert.ok(await w.read());
    return w.refusal('worker') ?? '';
  };
  const build = { id: 'a', name: 'build', pid: 100, startedAt: ago(300) };
  assert.match(await says([build, { id: 'b', name: null, pid: 200, startedAt: ago(70), outlived: true }]), /^node memory cap reached: with a check of Fleet's own that did not end, .* Restart that computer to end the check, or stop a session there$/);
  assert.match(await says([build, { id: 'b', name: null, pid: 200, startedAt: ago(300) }]), /, or stop a session there$/, 'one older than any check lasts');
  assert.match(await says([build, { id: 'b', name: null, pid: 200, startedAt: ago(70) }]), /^node memory cap held: /);
  assert.match(await says([build, { id: 'b', name: 'web', pid: 200, startedAt: ago(300), outlived: true }]), /^node memory cap reached: its sessions .* The most: /, 'two workers, one that outlived its stop');
});

test('the second reading has the CPU since the first, for a session and for the node', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 10_000_000;
  t.mock.method(performance, 'now', () => now);
  const later = async (ms: number) => { now += ms; t.mock.timers.tick(ms); await new Promise((r) => setImmediate(r)); };
  let cpuMs = 1000;
  const f = fake(async () => new Map([[100, { ...proc(100, 1, 300), cpuMs }]]));
  const { h, sent } = host([{ id: 'a', name: 'build', pid: 100, startedAt: grown() }]);
  const w = new ResourceWatch(f.reader, h, undefined, 1000);
  try {
    w.start();
    await later(0);
    cpuMs += 500;
    f.machine.cpuMs += 2000;
    await later(1000);
    assert.deepEqual([sent.length, sent[1]?.sessions[0].cpuPct, sent[1]?.node.cpuPct], [2, 50, 200]);
  } finally { w.stop(); }
});

test('under a limit, starts are judged on the last reading, however many, and only new work is refused', async () => {
  const f = fake(two);
  const { h, sessions } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 800, problem: null });
  await w.read();
  for (let i = 0; i < 8; i++) assert.match(w.refusal('worker')!, /take 900 MB and may take 800 MB together \(FLEET_MAX_MEMORY_MB\)\. The most: build 500 MB, web 400 MB/);
  assert.equal(f.asked.processes, 1);
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(w.refusal(role), null, role);
  sessions.pop();
  assert.equal(w.refusal('worker'), null, 'one stopped: its memory counts no more, without another reading');
});

test('what is sent and judged is what the sessions\' own processes weigh, and no other process is weighed', async () => {
  const f = fake(async () => new Map([...(await two()), [900, proc(900, 1, 5000)]]));
  const weighed: number[] = [];
  f.reader.weigh = async (own) => { for (const p of own) { weighed.push(p.pid); p.memBytes = 100 * MB; } };
  const { h, sent } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 250, problem: null });
  try {
    w.start();
    await sleep(20);
    assert.deepEqual(weighed.sort(), [100, 101, 200]);
    assert.deepEqual(sent[0].sessions.map((s) => [s.sessionId, s.memMb]), [['a', 200], ['b', 100]]);
    assert.match(w.refusal('worker')!, /take 300 MB and may take 250 MB together .* The most: build 200 MB, web 100 MB/);
  } finally { w.stop(); }
});

test('before the first reading a session holds the place of one that just started; without a limit nothing is refused', () => {
  const says = (limit?: MemoryLimit) => new ResourceWatch(fake(two).reader, host().h, limit).refusal('worker');
  assert.equal(says(), null);
  assert.equal(says({ mb: 1400, problem: null }), null, 'two, 700 MB each');
  assert.match(says({ mb: 1399, problem: null })!, /^node memory cap held: /);
});

test('a reading that stalls anywhere fails after 5 s and is said once; its late answer is dropped, and until it comes no other is asked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const error = t.mock.method(console, 'error', () => undefined);
  const real = performance.now.bind(performance);
  let gone = 0;
  t.mock.method(performance, 'now', () => real() + gone);
  const later = async (ms: number) => { gone += ms; t.mock.timers.tick(ms); await new Promise((r) => setImmediate(r)); };
  const f = fake(two);
  let answer = () => undefined as void;
  f.reader.weigh = () => new Promise((r) => { answer = () => r(); });
  const { h, sent } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 1000, problem: null });
  try {
    w.start();
    await later(4900);
    assert.equal(error.mock.callCount(), 0);
    await later(200);
    assert.deepEqual(error.mock.calls.map((c) => c.arguments[0]), ['[fleet-node] cannot read what the sessions take: no answer in 5 s']);
    for (let i = 0; i < 13; i++) await later(10_000);
    assert.equal(f.asked.processes, 1, 'the one given up still runs');
    assert.match(w.refusal('worker')!, /^node memory cap not measurable: .* The system said: no answer in 5 s\./);
    const late = answer;
    f.reader.weigh = async () => undefined;
    late();
    await later(0);
    assert.match(w.refusal('worker')!, /not measurable/, 'what it says is 2 minutes old');
    assert.equal(sent.length, 0);
    await later(100_000);
    assert.deepEqual([f.asked.processes, sent.length], [2, 1]);
    assert.equal(w.refusal('worker'), null);
    assert.equal(error.mock.callCount(), 1);
  } finally { w.stop(); }
});

test('after a slow reading the next one is asked for later, not at the usual pace', async () => {
  const f = fake(async () => { await sleep(60); return two(); });
  const { h, sent } = host();
  const w = new ResourceWatch(f.reader, h, undefined, 10);
  try {
    w.start();
    await sleep(700); // its pace would be 10 ms, and is 1.2 s
    assert.deepEqual([f.asked.processes, sent.length], [1, 1]);
  } finally { w.stop(); }
});

test('each reading says why a new worker would be refused now, without naming a session', async () => {
  const says = async (limit: MemoryLimit, sessions = host().sessions) => {
    const { h, sent } = host(sessions);
    const w = new ResourceWatch(fake(two).reader, h, limit);
    w.start();
    await sleep(20);
    w.stop();
    return [sent[0].node.limitMb, sent[0].node.refuses];
  };
  assert.deepEqual(await says({ mb: 1000, problem: null }), [1000, null]);
  assert.deepEqual(await says({ mb: 800, problem: null }), [800, 'node memory cap reached: its sessions take 900 MB and may take 800 MB together (FLEET_MAX_MEMORY_MB)']);
  const young = host().sessions.map((s) => ({ ...s, startedAt: performance.now() }));
  assert.deepEqual(await says({ mb: 1000, problem: null }, young), [1000, 'node memory cap held: its sessions take 900 MB and may take 1000 MB together (FLEET_MAX_MEMORY_MB), but 2 just started and will grow, so they count as 1400 MB for now']);
  assert.deepEqual(await says(memoryLimitOf('6GB')), [null, 'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB from 1 to 1000000'], 'no limit it can hold, and yet it starts nothing');
});

test('a limit is not lifted by readings that fail: the last one holds for 2 minutes, then new work is refused until there is another', async (t) => {
  let broken = false;
  const f = fake(async () => { if (broken) throw new Error('no ps here'); return two(); });
  const { h, sessions } = host();
  const error = t.mock.method(console, 'error', () => undefined);
  const real = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => real() + later);
  const w = new ResourceWatch(f.reader, h, { mb: 1000, problem: null });
  await w.read();
  assert.equal(w.refusal('worker'), null, '900 of 1000 MB');
  broken = true;
  later = 110_000;
  await w.read();
  assert.equal(w.refusal('worker'), null, 'the last reading still holds');
  later = 121_000;
  await w.read();
  assert.match(w.refusal('worker')!, /^node memory cap not measurable: its sessions may take 1000 MB together \(FLEET_MAX_MEMORY_MB\), and what they take could not be read for 2 min\. The system said: no ps here\./);
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(w.refusal(role), null, role);
  assert.equal(error.mock.callCount(), 1);
  const kept = sessions.splice(0);
  assert.equal(w.refusal('worker'), null, 'nothing runs: nothing to measure');
  sessions.push(...kept);
  broken = false;
  later = 130_000;
  await w.read();
  assert.equal(w.refusal('worker'), null, 'it can be read again');
});

test('a limit on a computer that could never be read refuses new work once 2 minutes have gone', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const real = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => real() + later);
  const w = new ResourceWatch(fake(async () => { throw new Error('Add-Type is blocked here'); }).reader, host().h, { mb: 1000, problem: null });
  await w.read();
  later = 121_000;
  assert.match(w.refusal('worker')!, /not measurable: .* Add-Type is blocked here/);
});

test('a question that fails is said once, sends nothing, and the next one is asked all the same', async () => {
  let broken = true;
  const f = fake(async () => { if (broken) throw new Error('no ps here'); return two(); });
  const { h, sent } = host();
  const said: string[] = [];
  const error = console.error;
  console.error = (m: string) => { said.push(m); };
  const w = new ResourceWatch(f.reader, h, undefined, 30);
  try {
    w.start();
    await until(() => f.asked.processes > 1, 'it asks again after a failure');
    assert.equal(sent.length, 0, 'never a reading of zero');
    assert.deepEqual(said, ['[fleet-node] cannot read what the sessions take: no ps here']);
    broken = false;
    await until(() => sent.length > 0, 'the next question is asked and its answer sent');
  } finally { w.stop(); console.error = error; }
});

test('a limit that cannot be read refuses new work and nothing else', () => {
  const w = new ResourceWatch(fake(two).reader, host().h, { mb: null, problem: 'FLEET_MAX_MEMORY_MB=6GB is not a whole number' });
  assert.match(w.refusal('worker')!, /6GB/);
  assert.equal(w.refusal('supervisor'), null);
});
