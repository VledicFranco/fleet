// The watch: what it sends the hub, that one question answers for every session and for every start asked for meanwhile,
// and that a slow or failing one holds nothing up: no start waits long, no reading is invented, and the limit holds on the
// last one for 2 minutes, then refuses new work until it can be measured again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResourceReading } from '@fleet/protocol';
import type { MachineUse, ProcUse, ResourceReader } from './port.ts';
import { memoryLimitOf, type MemoryLimit } from './rules.ts';
import { ResourceWatch, type ResourceHost } from './watch.ts';

const MB = 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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

test('the second reading has the CPU since the first, for a session and for the node', async () => {
  let cpuMs = 1000;
  const f = fake(async () => new Map([[100, { ...proc(100, 1, 300), cpuMs }]]));
  const { h, sent } = host([{ id: 'a', name: 'build', pid: 100, startedAt: grown() }]);
  const w = new ResourceWatch(f.reader, h, undefined, 1000);
  try {
    w.start();
    await sleep(50);
    cpuMs += 500;
    f.machine.cpuMs += 2000;
    for (let i = 0; i < 60 && sent.length < 2; i++) await sleep(50);
    assert.ok(Math.abs(sent[1].sessions[0].cpuPct! - 50) <= 10, `${sent[1].sessions[0].cpuPct} %`);
    assert.ok(Math.abs(sent[1].node.cpuPct! - 200) <= 40, `${sent[1].node.cpuPct} %`);
  } finally { w.stop(); }
});

test('under a limit, a start is judged on a reading of now, and only new work is refused', async () => {
  const f = fake(two);
  const { h, sessions } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 800, problem: null });
  await w.fresh();
  assert.equal(f.asked.processes, 1);
  assert.match(w.refusal('worker')!, /take 900 MB and may take 800 MB together \(FLEET_MAX_MEMORY_MB\)\. The most: build 500 MB, web 400 MB/);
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

test('without a limit a start asks nothing', async () => {
  const f = fake(two);
  const w = new ResourceWatch(f.reader, host().h);
  await w.fresh();
  assert.equal(f.asked.processes, 0);
  assert.equal(w.refusal('worker'), null);
});

test('a question with no answer holds no start up, is not asked twice at once, and refuses nothing at first', { timeout: 20_000 }, async () => {
  const f = fake(() => new Promise(() => undefined));
  const { h, sent } = host();
  const w = new ResourceWatch(f.reader, h, { mb: 1400, problem: null });
  const from = performance.now();
  await Promise.all([w.fresh(), w.fresh()]);
  assert.ok(performance.now() - from < 5000);
  assert.equal(f.asked.processes, 1);
  assert.equal(w.refusal('worker'), null, 'two that were never read hold a place each, 1400 MB');
  assert.match(new ResourceWatch(f.reader, h, { mb: 1399, problem: null }).refusal('worker')!, /^node memory cap held: /);
  assert.equal(sent.length, 0);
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

test('starts asked for one after another share a reading while it is younger than twenty times what it took, a failed one too', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const real = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => real() + later);
  let broken = false;
  const f = fake(async () => { later += 1000; if (broken) throw new Error('no ps here'); return two(); });
  const w = new ResourceWatch(f.reader, host().h, { mb: 800, problem: null });
  for (let i = 0; i < 8; i++) { await w.fresh(); assert.match(w.refusal('worker')!, /^node memory cap reached: /); }
  assert.equal(f.asked.processes, 1, 'it took a second: one answer for 20 s');
  later += 19_000;
  await w.fresh();
  assert.equal(f.asked.processes, 1);
  later += 2000;
  broken = true;
  for (let i = 0; i < 8; i++) await w.fresh();
  assert.equal(f.asked.processes, 2);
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
  assert.deepEqual(await says(memoryLimitOf('6GB')), [null, 'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB, 1 or more'], 'no limit it can hold, and yet it starts nothing');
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
  await w.fresh();
  assert.equal(w.refusal('worker'), null, '900 of 1000 MB');
  broken = true;
  later = 110_000;
  await w.fresh();
  assert.equal(w.refusal('worker'), null, 'the last reading still holds');
  later = 121_000;
  await w.fresh();
  assert.match(w.refusal('worker')!, /^node memory cap not measurable: its sessions may take 1000 MB together \(FLEET_MAX_MEMORY_MB\), and what they take could not be read for 2 min\. The system said: no ps here\./);
  for (const role of ['supervisor', 'login', 'probe'] as const) assert.equal(w.refusal(role), null, role);
  assert.equal(error.mock.callCount(), 1);
  const kept = sessions.splice(0);
  assert.equal(w.refusal('worker'), null, 'nothing runs: nothing to measure');
  sessions.push(...kept);
  broken = false;
  later = 130_000;
  await w.fresh();
  assert.equal(w.refusal('worker'), null, 'it can be read again');
});

test('a limit on a computer that could never be read refuses new work once 2 minutes have gone', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const real = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => real() + later);
  const w = new ResourceWatch(fake(async () => { throw new Error('Add-Type is blocked here'); }).reader, host().h, { mb: 1000, problem: null });
  await w.fresh();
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
    await sleep(200);
    assert.ok(f.asked.processes > 1);
    assert.equal(sent.length, 0, 'never a reading of zero');
    assert.deepEqual(said, ['[fleet-node] cannot read what the sessions take: no ps here']);
    broken = false;
    await sleep(100);
    assert.ok(sent.length > 0);
  } finally { w.stop(); console.error = error; }
});

test('a limit that cannot be read refuses new work and nothing else', () => {
  const w = new ResourceWatch(fake(two).reader, host().h, { mb: null, problem: 'FLEET_MAX_MEMORY_MB=6GB is not a whole number' });
  assert.match(w.refusal('worker')!, /6GB/);
  assert.equal(w.refusal('supervisor'), null);
});
