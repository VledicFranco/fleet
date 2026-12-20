// The keepers' state machines against stand-in hub and node processes: each fake reads what to do from a
// behavior.json beside its bin and counts its starts in a shared dir, so one test scripts a whole release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { HUB_EXIT_REFUSED, NODE_EXIT_HELD, NODE_EXIT_REFUSED } from '@fleet/protocol';
import type { Releases } from '../releases/index.ts';
import { StateFile } from '../releases/index.ts';
import { HubKeeper } from './hub-keeper.ts';
import { NodeKeeper } from './node-keeper.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const COMMON = `import fs from 'node:fs';
import path from 'node:path';
const b = JSON.parse(fs.readFileSync(new URL('./behavior.json', import.meta.url), 'utf8'));
const count = (name) => { const f = path.join(b.shared, name); const n = (fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1; fs.writeFileSync(f, String(n)); return n; };
const told = (what) => fs.appendFileSync(path.join(b.shared, 'told'), b.name + ':' + what + '\\n');
process.on('disconnect', () => process.exit(0));
`;

const FAKE_HUB = `${COMMON}import http from 'node:http';
// refuses: the starts at which it refuses its configuration, as the real hub does a domains file with a mistake in it.
const nth = count(b.name + '-starts');
if (b.refuses?.includes(nth)) process.exit(${HUB_EXIT_REFUSED});
fs.writeFileSync(path.join(b.shared, b.name + '-pid'), String(process.pid));
const gone = (name) => { try { process.kill(Number(fs.readFileSync(path.join(b.shared, name + '-pid'), 'utf8')), 0); return false; } catch { return true; } };
if (b.failStart) process.exit(4);
const t0 = Date.now();
const server = http.createServer((req, res) => { if (req.url === '/api/me') { res.writeHead(401); res.end('{}'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>'); });
setTimeout(() => server.listen(0, '127.0.0.1', () => process.send({ t: 'ready', port: server.address().port })), b.loadMs ?? 0);
process.on('message', (m, h) => {
  if (m.t === 'conn' && h) server.emit('connection', h);
  if (m.t === 'committed') {
    told('committed:' + JSON.stringify(m.changes));
    if (b.dieOnceCommitted) { count(b.name + '-committed'); setTimeout(() => process.exit(6), 100); }
  }
  // Committed, it dies at every start from then on: a crash loop.
  if (m.t === 'active' && b.dieOnceCommitted && fs.existsSync(path.join(b.shared, b.name + '-committed'))) setTimeout(() => process.exit(6), 100);
  if (m.t === 'release.event' && m.kind === 'rolled-back') {
    told('rolled-back:' + m.data.reason);
    if (b.releaseOnRollback && count(b.name + '-rollbacks') === 1) process.send({ t: 'release', id: 2, ref: 'main', actor: 'human' });
  }
  if (m.t === 'release.answer') told('answer:' + m.id + ':' + (m.ok ? 'ok' : m.error));
  if (m.t === 'health?' && b.dieOnHealth) process.exit(5);
  if (m.t === 'standby' && b.dieOnStandby) setTimeout(() => process.exit(4), 100);
  // nodesLater: these nodes link only that long after the start, and say meanwhile they are restarting.
  const late = b.nodesLater && Date.now() - t0 < b.nodesLater.ms;
  const health = () => process.send({ t: 'health', id: m.id, ok: b.healthy !== false, detail: b.healthy === false ? 'sick' : '', nodes: late ? [] : (b.nodes ?? b.nodesLater?.ids ?? []), restarting: late ? b.nodesLater.ids : [] });
  // sickOnceGone: it answers only once that hub has died, however long that takes.
  if (m.t === 'health?') { if (!b.sickOnceGone) health(); else { const t = setInterval(() => { if (gone(b.sickOnceGone)) { clearInterval(t); health(); } }, 10); } }
  if (m.t === 'active') {
    const n = count(b.name + '-actives');
    if (b.releaseOnFirstActive && n === 1) setTimeout(() => process.send({ t: 'release', id: 1, ref: 'main', actor: 'human' }), 100);
    if (b.dieOnActive === n) setTimeout(() => process.exit(7), 200);
    if (b.dieWhenAsked) setInterval(() => { if (fs.existsSync(path.join(b.shared, 'die'))) process.exit(9); }, 10);
    // Dying slowly: its channel closes first, the process ends a second later (the moment before a rollback).
    if (b.dyingOnActive && n === 1) setTimeout(() => { process.removeAllListeners('disconnect'); process.disconnect(); setTimeout(() => process.exit(3), 1000); }, 200);
  }
});
// A hub takes a moment to close its sockets when stopped: that moment is when the race of a rollback lived.
process.on('SIGTERM', () => setTimeout(() => process.exit(0), b.slowStopMs ?? 0));
`;

const FAKE_NODE = `${COMMON}const n = count(b.name + '-starts');
const act = (b.starts ?? [])[n - 1] ?? 'up';
let terms = 0;
process.on('SIGTERM', () => { terms++; told('sigterm' + terms); if (act !== 'slow-stop' || terms > 1) process.exit(0); });
if (act === 'slow-stop') told('running');
process.on('message', (m) => {
  if (m.t === 'health?') process.send({ t: 'health', id: m.id, ok: true, detail: 'fine' });
  if (m.t === 'committed' || m.t === 'rolled-back') told(m.t);
  if (m.t === 'switched') { told('switched:' + m.ok + (m.retry ? ':retry' : '')); if (m.ok && act !== 'switch-late') process.exit(1); }
});
// refused / held: the node's exit codes its keeper reads (@fleet/protocol), as the real node exits with them.
if (act === 'exit1' || act === 'refused' || act === 'held') setTimeout(() => process.exit(act === 'refused' ? ${NODE_EXIT_REFUSED} : act === 'held' ? ${NODE_EXIT_HELD} : 1), 100);
else setTimeout(() => process.send({ t: 'up' }), 50);
// Asks to switch; on yes exits 1 (a stop watchdog), as a daemon may.
if (act === 'switch-exit1' || act === 'switch-in-canary') setTimeout(() => process.send({ t: 'switch', id: 1, release: b.to }), act === 'switch-exit1' ? 200 : 120);
// The yes comes after the daemon stopped waiting for it: it runs on, and crashes much later.
if (act === 'switch-late') { setTimeout(() => process.send({ t: 'switch', id: 1, release: b.to }), 100); setTimeout(() => process.exit(1), 900); }
setInterval(() => {}, 1000);
`;

/** A temp world: a release dir per id with the fake bin and its behavior, a shared dir, and a stub of Releases. */
function world(role: 'hub' | 'node', behaviors: Record<string, Record<string, unknown>>) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-run-')));
  const shared = path.join(dir, 'shared');
  fs.mkdirSync(shared);
  for (const [release, b] of Object.entries(behaviors)) {
    const bin = path.join(dir, release, 'packages', role, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, `fleet-${role}.mjs`), role === 'hub' ? FAKE_HUB : FAKE_NODE);
    fs.writeFileSync(path.join(bin, 'behavior.json'), JSON.stringify({ name: release === A ? 'A' : 'B', shared, ...b }));
  }
  const releases = {
    root: (r: string | null) => path.join(dir, r ?? 'none'),
    ready: (r: string) => r in behaviors,
    resolve: async () => B,
    tip: async () => B,
    prepare: async (r: string) => path.join(dir, r),
    changes: async (from: string | null, to: string) => ({ subjects: [`${from?.[0]} to ${to[0]}`], total: 1, dropped: 0 }),
    gc: async () => undefined,
    stop: () => undefined,
  } as unknown as Releases;
  const state = new StateFile(path.join(dir, 'state'), role === 'hub' ? 'hub' : 'node-x');
  const started = (name: string) => fs.existsSync(path.join(shared, `${name}-starts`));
  state.save({ current: A, previous: null });
  const logs: string[] = [];
  const told = () => { try { return fs.readFileSync(path.join(shared, 'told'), 'utf8').trim().split('\n'); } catch { return []; } };
  return { dir, releases, state, logs, log: (l: string) => logs.push(l), told, started, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** How long this process has waited for a CPU so far, in ms: Linux tells it (/proc/self/schedstat), elsewhere 0. */
function cpuWait(): number {
  try { return Number(fs.readFileSync('/proc/self/schedstat', 'utf8').split(' ')[1]) / 1e6; } catch { return 0; }
}
/**
 * What a look counts of the `gap` since the one before, `waited` of it for a CPU. Whole up to 100 ms: a starved
 * computer holds a look that long while the keeper's timers run on. Past that, all but the wait: the keeper blocking
 * this process counts, however it slices the block, and a busy computer holding it up does not. A busy-wait (a loop
 * spinning until a deadline) counts only the CPU it got on a starved computer, since no clock tells it from slowed
 * work: a calm run catches it.
 */
const counted = (gap: number, waited: number) => Math.max(Math.min(gap, 100), gap - waited);
/** Waits for `fn` up to `ms`, in looks 10 ms apart, each `counted`. Where nothing tells the wait, the clock counts whole. */
const until = async (what: string, fn: () => boolean, ms = 8000) => {
  for (let waited = 0, last = Date.now(), held = cpuWait(); waited < ms;) {
    if (fn()) return;
    await sleep(10);
    const [now, w] = [Date.now(), cpuWait()];
    waited += counted(now - last, w - held);
    [last, held] = [now, w];
  }
  assert.fail(`timed out: ${what}`);
};

test('a look counts its gap whole up to 100 ms, and past that all but what this process waited for a CPU', () => {
  assert.deepEqual([counted(60, 50), counted(200, 0), counted(450, 0), counted(450, 300), counted(450, 440)], [60, 200, 450, 150, 100]);
});

const get =(port: number) => new Promise<string>((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/me', agent: false, timeout: 2000 }, (res) => { res.resume(); resolve(`HTTP ${res.statusCode}`); });
  req.on('error', (e) => resolve(`error: ${e.message}`));
  req.on('timeout', () => req.destroy(new Error('timeout')));
});

test('hub: the hub that took the port back after a rollback is restarted if it dies; the port keeps answering', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnActive: 2, nodes: [] }, [B]: { healthy: false, slowStopMs: 1500 } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('the canary fails and A is back', () => w.logs.some((l) => /failed its canary: the new hub is not healthy: sick/.test(l)));
    await until('A, dead again, is restarted', () => w.logs.some((l) => /restarting it/.test(l)));
    await until('the restarted A serves the port', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 3);
    assert.equal(await get(k.port), 'HTTP 401');
    assert.deepEqual(w.state.load(), { current: A, previous: null }, 'nothing committed');
  } finally { await k.stop(); w.done(); }
});

test('hub: a hub whose release is rolled back answers a request on its way to it before it is stopped', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { healthy: false } });
  // Time enough for any computer to ask B again; the test's own stop ends it.
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 60_000, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  let got = '';
  let closed = false;
  try {
    await k.start();
    await until('B has the port', () => w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    const client = net.connect(k.port, '127.0.0.1');
    client.on('data', (d) => { got += d; });
    client.on('error', () => undefined);
    client.on('close', () => { closed = true; });
    const ask = () => client.write('GET /api/me HTTP/1.1\r\nhost: x\r\n\r\n');
    const answers = () => got.split('HTTP/1.1 401').length - 1;
    ask();
    await until('B answered', () => answers() === 1);
    await until('A has the port back', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length === 2);
    for (let n = 2; n <= 6 && !closed; n++) { ask(); await until('B answered again, or cut the connection', () => answers() === n || closed); }
    assert.equal(answers(), 6, 'all answered by B, whose connection it is');
    client.destroy();
  } finally { await k.stop(); w.done(); }
});

test('hub: a hub whose release is rolled back is stopped once it had its time to let go', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { healthy: false } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B has the port', () => w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    const pid = Number(/public port → hub bbbbbbbbbbbb \(pid (\d+)\)/.exec(w.logs.join('\n'))?.[1]);
    await until('B has ended', () => { try { process.kill(pid, 0); return false; } catch { return true; } });
    assert.ok(w.logs.some((l) => /failed its canary/.test(l)));
    assert.equal(await get(k.port), 'HTTP 401', 'A serves the port');
  } finally { await k.stop(); w.done(); }
});

test('hub: a release asked for as soon as one is rolled back is taken, while the hub taken back still stands by', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, releaseOnRollback: true, nodes: [] }, [B]: { healthy: false } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 60_000, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('the second release to be answered', () => w.told().some((t) => t.startsWith('A:answer:2:')));
    assert.ok(w.told().includes('A:answer:2:ok'), w.told().join('\n'));
  } finally { await k.stop(); w.done(); }
});

test('node: after switch, a daemon that exits non-zero still hands over to the new release', async () => {
  const w = world('node', { [A]: { starts: ['switch-exit1'], to: B }, [B]: {} });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => assert.fail('not fatal') }, w.releases, w.state);
  try {
    k.start();
    await until('B committed', () => w.told().includes('B:committed'));
    assert.deepEqual(w.state.load(), { current: B, previous: A });
    assert.ok(!w.logs.some((l) => /restarting it/.test(l)), 'the exit was the switch, not a crash');
  } finally { await k.stop(); w.done(); }
});

test('node: a rolled-back daemon hears why even when it needs more than one start to come up', async () => {
  const w = world('node', { [A]: { starts: ['switch-exit1', 'exit1', 'up'], to: B }, [B]: { starts: ['exit1'] } });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => assert.fail('not fatal') }, w.releases, w.state);
  try {
    k.start();
    await until('A is told it was rolled back', () => w.told().includes('A:rolled-back'));
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('node: a daemon that finds its data dir still held (a node a killed keeper left, stopping) is started again', async () => {
  // Three exits: as many as a crash loop takes to send the release back, which these must never count as.
  const w = world('node', { [A]: { starts: ['held', 'held', 'held', 'up'] } });
  const fatal: number[] = [];
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: (c) => fatal.push(c) }, w.releases, w.state);
  try {
    k.start();
    await until('A runs at its fourth start', () => fs.existsSync(path.join(w.dir, 'shared', 'A-starts')) && fs.readFileSync(path.join(w.dir, 'shared', 'A-starts'), 'utf8').trim() === '4', 15_000);
    await sleep(500);
    assert.deepEqual(fatal, [], 'not given up on');
    assert.ok(!w.logs.some((l) => /keeps dying/.test(l)), 'not a crash loop: the release is not taken back');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('node: a daemon whose data dir stays held longer than the retry window is not restarted', async () => {
  const w = world('node', { [A]: { starts: ['held', 'held', 'held', 'held'] } });
  const fatal: number[] = [];
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: (c) => fatal.push(c), refusedRetryMs: 1000 }, w.releases, w.state);
  try {
    k.start();
    await until('given up on', () => fatal.length > 0, 10_000);
    assert.deepEqual(fatal, [NODE_EXIT_HELD]);
    await sleep(2500);
    assert.equal(fs.readFileSync(path.join(w.dir, 'shared', 'A-starts'), 'utf8').trim(), '2', 'started again once, then left stopped');
  } finally { await k.stop(); w.done(); }
});

test('node: a daemon that refuses its configuration (a second keeper for its node) is never started again', async () => {
  const w = world('node', { [A]: { starts: ['refused', 'up'] } });
  const fatal: number[] = [];
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: (c) => fatal.push(c) }, w.releases, w.state);
  try {
    k.start();
    await until('given up on', () => fatal.length > 0, 5000);
    assert.deepEqual(fatal, [NODE_EXIT_REFUSED]);
    await sleep(2500);
    assert.equal(fs.readFileSync(path.join(w.dir, 'shared', 'A-starts'), 'utf8').trim(), '1', 'not started again: the other keeper\'s node keeps its data dir');
  } finally { await k.stop(); w.done(); }
});

test('node: a forced stop tells the daemon twice (it kills its sessions), never only SIGKILLs its group', async () => {
  const w = world('node', { [A]: { starts: ['slow-stop'] } });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => undefined }, w.releases, w.state);
  try {
    k.start();
    await until('A runs', () => w.told().includes('A:running'));
    const stopping = k.stop();
    await until('A is told once', () => w.told().includes('A:sigterm1'));
    await k.kill();
    await stopping;
    assert.deepEqual(w.told(), ['A:running', 'A:sigterm1', 'A:sigterm2']);
  } finally { w.done(); }
});

test('hub: a keeper stopped while its first hub loads starts no other one after it (none outlives the keeper)', async () => {
  // A loads slowly; stopped, it never says ready, and the start chain would go on to the checkout ("none" here).
  const w = world('hub', { [A]: { loadMs: 1500 }, none: { name: 'S' } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    const starting = k.start().then(() => 'returned', (e: Error) => e.message);
    await until('A is loading', () => w.started('A'));
    await k.stop();
    assert.equal(await starting, 'returned');
    await sleep(500);
    assert.equal(w.started('S'), false, 'nothing started after the stop');
  } finally { await k.stop(); w.done(); }
});

test('hub: a hub that refuses its configuration is started again until it takes it; no other release runs meanwhile', async () => {
  // Three refusals at the start, as many as a crash loop takes to send a release back.
  const w = world('hub', { [A]: { refuses: [1, 2, 3] }, [B]: {}, none: { name: 'S' } });
  w.state.save({ current: A, previous: B });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    assert.equal(await get(k.port), 'HTTP 401');
    assert.deepEqual([w.started('B'), w.started('S')], [false, false], 'neither the release before nor the checkout');
    assert.deepEqual(w.state.load(), { current: A, previous: B });
    assert.equal(w.logs.filter((l) => /did not start: it refuses its configuration/.test(l)).length, 3);
  } finally { await k.stop(); w.done(); }
});

test('hub: one that crashed and then refuses its configuration is not a release that keeps dying', async () => {
  const w = world('hub', { [A]: { dieOnActive: 1, refuses: [2, 3] }, [B]: {} });
  w.state.save({ current: A, previous: B });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A serves again', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 2, 20_000);
    assert.equal(w.started('B'), false);
    assert.deepEqual(w.state.load(), { current: A, previous: B });
  } finally { await k.stop(); w.done(); }
});

test('hub: a new release that refuses the configuration is not switched to', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true }, [B]: { refuses: [1] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B refused it', () => w.logs.some((l) => /release bbbbbbbbbbbb did not start: it refuses its configuration/.test(l)));
    assert.equal(await get(k.port), 'HTTP 401');
    assert.ok(!w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('node: a release in its canary that asks to switch hears "not yet", and is committed, not rolled back', async () => {
  const w = world('node', { [A]: { starts: ['switch-exit1'], to: B }, [B]: { starts: ['switch-in-canary'], to: A } });
  const k = new NodeKeeper({ watchMs: 600, env: process.env, log: w.log, fatal: () => assert.fail('not fatal') }, w.releases, w.state);
  try {
    k.start();
    await until('B is committed', () => w.told().includes('B:committed'));
    assert.ok(w.told().includes('B:switched:false:retry'), 'asked during its watch: not yet');
    assert.ok(w.told().includes('A:switched:true'));
    assert.deepEqual(w.state.load(), { current: B, previous: A });
    assert.ok(!w.logs.some((l) => /failed its canary/.test(l)));
  } finally { await k.stop(); w.done(); }
});

test('hub: while a new hub that died in its watch is rolled back, the hub it replaced serves every connection', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { dyingOnActive: true } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 3000, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B has the port', () => w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    await sleep(400);
    const answers: string[] = [];
    for (let i = 0; i < 5; i++) { answers.push(await get(k.port)); await sleep(100); }
    assert.deepEqual(answers, Array(5).fill('HTTP 401'), 'B is dying: A answers, nothing is refused');
    await until('rolled back to A', () => w.logs.some((l) => /failed its canary: the new hub exited/.test(l)));
    assert.equal(await get(k.port), 'HTTP 401');
  } finally { await k.stop(); w.done(); }
});

test('hub: a node restarting into its own release gets longer than the others to reach the new hub', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: ['n1'] }, [B]: { nodesLater: { ids: ['n1'], ms: 1500 } } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 200, reconnectMs: 300, restartingMs: 5000, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B is committed', () => w.logs.some((l) => /release bbbbbbbbbbbb committed/.test(l)));
    assert.ok(!w.logs.some((l) => /failed its canary/.test(l)), 'not rolled back after reconnectMs');
  } finally { await k.stop(); w.done(); }
});

test('hub: a committed release hears what it changes; when it keeps dying, the one before runs and hears that it was taken back', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { dieOnceCommitted: true, nodes: [] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B is committed, told what it changes against A', () => w.told().includes('B:committed:{"subjects":["a to b"],"total":1,"dropped":0}'));
    await until('A runs again and knows why', () => w.told().includes('A:rolled-back:it kept dying after it went live'), 20_000);
    assert.equal(w.state.load().current, A);
    assert.equal(w.told().filter((l) => l.startsWith('A:rolled-back')).length, 1, 'told once');
    assert.equal(await get(k.port), 'HTTP 401');
  } finally { await k.stop(); w.done(); }
});

test('hub: when the committed release does not start, the one before runs and hears why, and the committed one stays the one to try', async () => {
  const w = world('hub', { [A]: { nodes: [] }, [B]: { failStart: true } });
  w.state.save({ current: B, previous: A });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A hears B could not be started', () => w.told().some((l) => /^A:rolled-back:fleet-keeper could not start it this time/.test(l)));
    assert.equal(w.state.load().current, B);
  } finally { await k.stop(); w.done(); }
});

test('hub: the one before, run in place of a release that would not start, hears why also when it first refuses its configuration', async () => {
  const w = world('hub', { [A]: { nodes: [], refuses: [1] }, [B]: { failStart: true } });
  w.state.save({ current: B, previous: A });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A hears B could not be started', () => w.told().some((l) => /^A:rolled-back:fleet-keeper could not start it this time/.test(l)));
    assert.ok(w.logs.some((l) => /hub aaaaaaaaaaaa did not start: it refuses its configuration/.test(l)), 'A refused it first');
    assert.equal(w.state.load().current, B);
  } finally { await k.stop(); w.done(); }
});

test('hub: a release whose changes cannot even be asked for is committed all the same, and the old hub stops', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { nodes: [] } });
  (w.releases as unknown as { changes: () => Promise<never> }).changes = () => Promise.reject(new Error('spawn ENOMEM'));
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B hears it is committed, without changes', () => w.told().includes('B:committed:undefined'));
    await until('A stopped', () => w.logs.some((l) => /committed .*; stopping/.test(l)));
    assert.equal(w.state.load().current, B);
  } finally { await k.stop(); w.done(); }
});

test('hub: a running hub that dies during the check before a switch is restarted; nothing is switched', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnHealth: true }, [B]: {} });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A is restarted', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 2);
    assert.equal(await get(k.port), 'HTTP 401');
    assert.ok(!w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)), 'no switch');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('hub: a rollback whose old hub died meanwhile keeps the new one serving until the old release is back', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnStandby: true, nodes: [] }, [B]: { healthy: false, sickOnceGone: 'A' } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 400, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B has the port', () => w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    const answers: string[] = [];
    const back = () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 2;
    const away = () => w.logs.some((l) => /is gone as well; starting aaaaaaaaaaaa again/.test(l));
    let whileAway = 0;
    for (let i = 0; i < 80 && !back(); i++) { answers.push(await get(k.port)); if (away()) whileAway++; await sleep(50); }
    assert.ok(back(), 'A was started again and has the port');
    assert.ok(whileAway > 0, 'asked while A was away');
    assert.deepEqual([...new Set(answers)], ['HTTP 401'], 'no connection refused while A restarted');
    assert.equal(await get(k.port), 'HTTP 401');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('hub: a failed new hub standing in for a dead old one is never restarted if it dies too; the old release ends active', async () => {
  // A dies on standby; then B fails its canary, and dies while A's restart waits its 1 s.
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnStandby: true, nodes: [] }, [B]: { healthy: false, sickOnceGone: 'A', dieWhenAsked: true } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 400, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  const starts = (name: string) => Number(fs.readFileSync(path.join(w.dir, 'shared', `${name}-starts`), 'utf8'));
  try {
    await k.start();
    await until('B stands in for A', () => w.logs.some((l) => /is gone as well; starting aaaaaaaaaaaa again while hub bbbbbbbbbbbb/.test(l)));
    fs.writeFileSync(path.join(w.dir, 'shared', 'die'), '');
    await until('A was started again and has the port', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 2);
    await sleep(2500); // a second restart loop, had there been one, would have started B by now
    assert.equal(starts('B'), 1, 'the release that failed its canary is not started again');
    assert.equal(starts('A'), 2);
    assert.ok(!w.logs.some((l) => /hub bbbbbbbbbbbb .*; restarting it/.test(l)), 'not a crash to restart');
    assert.match(w.logs.filter((l) => /public port → /.test(l)).at(-1) ?? '', /public port → hub aaaaaaaaaaaa/, 'the port ends on A');
    assert.equal(await get(k.port), 'HTTP 401');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
    assert.ok(w.logs.some((l) => /hub bbbbbbbbbbbb \(pid \d+\) exited .* while it stood in/.test(l)), 'B died while it stood in');
  } finally { await k.stop(); w.done(); }
});

test('node: a daemon that crashes long after a yes it did not act on is restarted as it was, not taken for the switch', async () => {
  const w = world('node', { [A]: { starts: ['switch-late', 'up'], to: B }, [B]: {} });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => assert.fail('not fatal'), switchExitMs: 400 }, w.releases, w.state);
  try {
    k.start();
    await until('A crashed and was started again', () => w.logs.some((l) => /exited .*; restarting it/.test(l)) && w.logs.filter((l) => /started node aaaaaaaaaaaa/.test(l)).length >= 2);
    assert.equal(w.started('B'), false, 'no canary of the release it was told yes for');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

