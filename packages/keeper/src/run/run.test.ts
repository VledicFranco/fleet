// The keepers' state machines against stand-in hub and node processes: each fake reads what to do from a
// behavior.json beside its bin and counts its starts in a shared dir, so one test scripts a whole release.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { NODE_EXIT_HELD, NODE_EXIT_REFUSED } from '@fleet/protocol';
import { HubKeeper } from './hub-keeper.ts';
import { NodeKeeper } from './node-keeper.ts';
import { A, B, counted, dial, get, PATIENT, sleep, tally, until, world } from './run.testkit.ts';

// Side by side: each test has a keeper, releases and a folder of its own, and spends its time waiting for their processes.
describe('the keepers', { concurrency: 6 }, () => {
test('a look counts all of its gap but what a process of the tests waited for a CPU, and never less than the 10 ms between two', () => {
  assert.deepEqual([counted(8, 0), counted(60, 50), counted(200, 0), counted(450, 0), counted(450, 300), counted(450, 445)], [8, 10, 200, 450, 150, 10]);
});

test('a wait for a CPU told only once it is over is taken off the looks it lasted through, and no look counts below 10 ms', () => {
  const count = tally();
  assert.deepEqual([count(100, []), count(100, []), count(100, [30]), count(10, [250, 60])], [100, 200, 270, 90]);
});

test('hub: the hub that took the port back after a rollback is restarted if it dies; the port keeps answering', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnActive: 2, nodes: [] }, [B]: { healthy: false, slowStopMs: 1500 } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 60_000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, letGoMs: 60_000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A serves again', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 2, 20_000);
    assert.equal(w.started('B'), false);
    assert.deepEqual(w.state.load(), { current: A, previous: B });
  } finally { await k.stop(); w.done(); }
});

test('hub: a new release that refuses the configuration is not switched to', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true }, [B]: { refuses: [1] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  // Time enough for any computer to ask five times; B's end ends the watch.
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 120_000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B to close its channel', () => w.told().includes('B:let-go'));
    await new Promise((r) => setImmediate(r)); // the keeper, which runs in this process, has read that it closed
    const answers: string[] = [];
    for (let i = 0; i < 5; i++) answers.push(await get(k.port));
    assert.ok(!w.logs.some((l) => /failed its canary/.test(l)), 'B is still dying');
    assert.deepEqual(answers, Array(5).fill('HTTP 401'), 'B is dying: A answers, nothing is refused');
    fs.writeFileSync(path.join(w.dir, 'shared', 'die'), '');
    await until('rolled back to A', () => w.logs.some((l) => /failed its canary: the new hub exited/.test(l)));
    assert.equal(await get(k.port), 'HTTP 401');
  } finally { await k.stop(); w.done(); }
});

// Red when Node renames or drops what child.ts closes for it (_pendingMessage): the first connection then stays open.
test('hub: connections given to a new hub that dies before it takes them end with it; those the hub before took go on', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { stuckOnActive: 1 } });
  // Time enough for any computer to connect five times; B's end ends the watch.
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 120_000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    const [taken, cut] = [await dial(k.port), await dial(k.port)];
    const answers = () => taken.got.split('HTTP/1.1 401').length - 1;
    taken.ask();
    await until('A answers on it', () => answers() === 1);
    await until('B has the port', () => w.logs.some((l) => /public port → hub bbbbbbbbbbbb/.test(l)));
    const lost: Awaited<ReturnType<typeof dial>>[] = [];
    for (let i = 0; i < 5; i++) lost.push(await dial(k.port));
    lost[1].ask();
    assert.deepEqual(lost.map((c) => c.ended), Array(5).fill(false), 'B lives, and has taken none');
    fs.writeFileSync(path.join(w.dir, 'shared', 'die'), '');
    await until('B failed its canary', () => w.logs.some((l) => /failed its canary: the new hub exited \(exit code 3\)/.test(l)));
    await until('all five to end', () => lost.every((c) => c.ended), 2000).catch(() => undefined);
    assert.deepEqual(lost.map((c) => c.ended), Array(5).fill(true), 'none is left open for ever');
    taken.ask();
    await until('A answers on it again', () => answers() === 2);
    cut.ask('/cut');
    await until('one A closes to end', () => cut.ended);
    assert.equal(taken.ended, false);
    taken.close();
    assert.equal(await get(k.port), 'HTTP 401');
  } finally { await k.stop(); w.done(); }
});

test('hub: connections given to a hub that is killed before it takes them end with it, not once another runs', async () => {
  const w = world('hub', { [A]: { stuckOnActive: 1 } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, restartMs: 3000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    const lost: Awaited<ReturnType<typeof dial>>[] = [];
    for (let i = 0; i < 5; i++) lost.push(await dial(k.port));
    process.kill(Number(fs.readFileSync(path.join(w.dir, 'shared', 'A-pid'), 'utf8')), 'SIGKILL');
    await until('all five to end', () => lost.every((c) => c.ended), 2000).catch(() => undefined);
    assert.deepEqual(lost.map((c) => c.ended), Array(5).fill(true), 'none is left open for ever');
    assert.equal(w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length, 1, 'no other hub runs yet');
  } finally { await k.stop(); w.done(); }
});

test('hub: a node restarting into its own release gets longer than the others to reach the new hub', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: ['n1'] }, [B]: { nodesLater: { ids: ['n1'], ms: 1500 } } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 200, reconnectMs: 300, restartingMs: 60_000, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B is committed', () => w.logs.some((l) => /release bbbbbbbbbbbb committed/.test(l)));
    assert.ok(!w.logs.some((l) => /failed its canary/.test(l)), 'not rolled back after reconnectMs');
  } finally { await k.stop(); w.done(); }
});

test('hub: a committed release hears what it changes; when it keeps dying, the one before runs and hears that it was taken back', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [] }, [B]: { dieOnceCommitted: true, nodes: [] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B is committed, told what it changes against A', () => w.told().includes('B:committed:{"subjects":["a to b"],"total":1,"dropped":0}'));
    await until('A runs again and knows why', () => w.told().includes('A:rolled-back:it kept dying after it went live'), 20_000);
    assert.equal(w.state.load().current, A);
    assert.equal(w.told().filter((l) => l.startsWith('A:rolled-back')).length, 1, 'told once');
    // O-18 AC-3: each hub that got the port heard again how the releases before ended, but not that one given up was committed.
    assert.ok(w.told().includes('B:again:committed'), w.told().join('\n'));
    assert.deepEqual(w.told().filter((l) => /^A:(again|step:rolled)/.test(l)), ['A:step:rolled-back']);
    assert.equal(await get(k.port), 'HTTP 401');
  } finally { await k.stop(); w.done(); }
});

test('O-18 AC-1: the running hub dies while a release is prepared; the next one hears its steps in order and that nothing was switched, and the one after hears the end again', async () => {
  // B is ready only once A is gone, and A's second start only once B is: no hub has the port from A's death until B ended.
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieWhenAsked: true, readyOnceGone: { start: 2, name: 'B' }, nodes: [] }, [B]: { nodes: [] } });
  const die = path.join(w.dir, 'shared', 'die');
  /** Has the hub that runs end, and returns once the keeper has seen it. */
  const end = async (nth: number) => {
    fs.writeFileSync(die, '');
    await until(`A to end (${nth})`, () => w.logs.filter((l) => /^hub aaaaaaaaaaaa .* restarting it$/.test(l)).length === nth);
    fs.rmSync(die);
  };
  w.releases.prepare = async () => { await until('A hears it is prepared', () => w.told().includes('A:step:preparing')); await end(1); return ''; };
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  const steps = () => w.told().filter((l) => /^A:(step|again)/.test(l));
  const heard = ['A:step:preparing', 'A:step:starting', 'A:step:failed:the running hub died meanwhile; nothing was switched'];
  try {
    await k.start();
    await until('the next A hears how it ended', () => steps().length === 3, 20_000);
    assert.deepEqual(steps(), heard);
    assert.equal(w.told().some((l) => l.startsWith('B:')), false, 'B never had the port');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
    await end(2);
    await until('the A after it hears the end again', () => steps().length === 4, 20_000);
    assert.deepEqual(steps(), [...heard, 'A:again:failed']);
  } finally { await k.stop(); w.done(); }
});

test('O-18 AC-2: a release\'s end no hub lived to write down is told also to the hub that runs once the current release is given up', async () => {
  const P = 'none'; // the source checkout, which runs once A is given up
  // B is ready once A is gone, and A's second start once B is. From then on A dies as it gets the port, before it hears more.
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnActive: 1, dieAtActives: [2, 3, 4], readyOnceGone: { start: 2, name: 'B' } }, [B]: { readyOnceGone: { start: 1, name: 'A' } }, [P]: { name: 'P', nodes: [] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  const ends = () => w.told().filter((l) => l.startsWith('P:'));
  try {
    await k.start();
    await until('P runs and heard both', () => ends().length >= 3, 30_000);
    assert.deepEqual(ends(), ['P:again:failed', 'P:step:rolled-back', 'P:rolled-back:it kept dying after it went live'], 'B failed first, then A was given up');
  } finally { await k.stop(); w.done(); }
});

test('O-18: two releases given up in a row are both told, and the first, tried again, hears in its canary nothing of its old commit', async () => {
  // B dies three times and is given up; its fourth start is the source checkout's canary of it.
  const w = world('hub', { [A]: { releaseOnFirstActive: true, nodes: [], failStarts: [2, 3, 4] }, [B]: { dieOnceCommitted: true, dieAsked: 4, nodes: [] }, none: { name: 'P', releaseOnFirstActive: true, nodes: [] } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, restartMs: 50, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  // The keeper goes back once, to the release before, and then to the source checkout.
  try {
    await k.start();
    await until('the source checkout runs, and B fails its second canary', () => w.logs.some((l) => /release bbbbbbbbbbbb failed its canary/.test(l)), 30_000);
    await until('the source checkout hears it', () => w.told().filter((l) => l === 'P:step:rolled-back').length === 3);
    const since = w.told().slice(w.told().findIndex((l) => l.startsWith('P:')));
    assert.deepEqual(since.slice(0, 4), ['P:step:rolled-back', 'P:rolled-back:it kept dying after it went live', 'P:step:rolled-back', 'P:rolled-back:it kept dying after it went live']);
    assert.ok(since.includes('B:step:switched'), 'B had the port again');
    assert.deepEqual(since.filter((l) => l.startsWith('B:') && l.includes('committed')), []);
  } finally { await k.stop(); w.done(); }
});

test('hub: when the committed release does not start, the one before runs and hears why, and the committed one stays the one to try', async () => {
  const w = world('hub', { [A]: { nodes: [] }, [B]: { failStart: true } });
  w.state.save({ current: B, previous: A });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('A hears B could not be started', () => w.told().some((l) => /^A:rolled-back:fleet-keeper could not start it this time/.test(l)));
    assert.equal(w.state.load().current, B);
  } finally { await k.stop(); w.done(); }
});

test('hub: the one before, run in place of a release that would not start, hears why also when it first refuses its configuration', async () => {
  const w = world('hub', { [A]: { nodes: [], refuses: [1] }, [B]: { failStart: true } });
  w.state.save({ current: B, previous: A });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('B hears it is committed, without changes', () => w.told().includes('B:committed:undefined'));
    await until('A stopped', () => w.logs.some((l) => /committed .*; stopping/.test(l)));
    assert.equal(w.state.load().current, B);
  } finally { await k.stop(); w.done(); }
});

test('hub: a running hub that dies during the check before a switch is restarted; nothing is switched', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnHealth: true }, [B]: {} });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 400, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 400, releaseBranch: 'main', ...PATIENT, env: process.env, log: w.log }, w.releases, w.state);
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
    await until('the keeper says yes', () => w.told().includes('A:switched:true'));
    await sleep(500); // the keeper runs in this process: by its clock too, later than the 400 ms after its yes
    fs.writeFileSync(path.join(w.dir, 'shared', 'die'), '');
    await until('A crashed and was started again', () => w.logs.some((l) => /exited .*; restarting it/.test(l)) && w.logs.filter((l) => /started node aaaaaaaaaaaa/.test(l)).length >= 2);
    assert.equal(w.started('B'), false, 'no canary of the release it was told yes for');
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});
});

