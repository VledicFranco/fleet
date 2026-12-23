// Full runs take turns: one at a time, whose it waits for is said, a run that died holds nobody up, and nobody waits
// for ever. Docker is a stand-in here: what it does when a run is killed outright is in docs/standards/local-ci.md.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEAD_MS, lanes, runName, startedAt } from './plan.mjs';
import { ANSWER_MS, LOOK_MS, WAIT_MS, YIELD_SHARES, begin, cpuWeight, decide, dockerTurn, lostTurn, takeTurn } from './turn.mjs';

const at = 1e12;
/** What a red partial run says when a full run had the turn while it worked (`who`). */
const note = (who) => `the ${who} had the turn while this run worked: this run yielded the CPU and was slower, so a red timing test or time limit here may be the load, not the code: run it again once no full run is under way`;
/** What a red partial run says when it saw no full run: its low weight gave way to whatever else was busy. */
const low = `this run had a low CPU weight (--cpu-shares ${YIELD_SHARES}), so it gave way to every busy container, another project's build too, and a red timing test or time limit here may be the load, not the code: docker stats shows what else runs`;

test('what a full run does about the one whose turn it is: it waits, saying whose and for how long, but never for a dead one', () => {
  const held = { what: 'worktree a', at, status: 'running' };
  assert.deepEqual(decide(held, at + 60_000, at + 5 * 60_000), { do: 'wait', say: 'waiting for the full run of worktree a, under way for 5 min (FLEET_CI_NO_WAIT=1 runs beside it)' });
  assert.match(decide(held, at + 10_000, at + 20_000).say, /under way for 20 s /);
  assert.equal(decide(held, at + 60_000, at + DEAD_MS).do, 'give up', 'it asked over two hours ago, and that run may still be alive');
  assert.equal(decide(held, at, at + WAIT_MS).do, 'wait');
  assert.match(decide(held, at, at + WAIT_MS + 1).say, /no turn within 120 min.*nothing was verified/);
  assert.equal(decide(held, at + DEAD_MS, at + DEAD_MS + 1).do, 'remove', 'too old to be alive');
  for (const status of ['exited', 'dead']) assert.equal(decide({ ...held, status }, at, at + 1000).do, 'remove', `${status}: over, whatever its age`);
  // Killed outright between making its container and starting it.
  assert.equal(decide({ ...held, status: 'created' }, at, at + 5_000).do, 'wait', 'just beginning');
  assert.equal(decide({ ...held, status: 'created' }, at, at + 61_000).do, 'remove');
  assert.equal(decide({ ...held, at: NaN }, at, at).do, 'remove', 'a container that does not say since when');
});

/** A computer with one Docker (it answers a look later, as dockerTurn does) and a clock that only the waits move; `look()` is one round of every partial run's looks. */
function computer() {
  const c = { time: at, holder: null, cleared: 0, left: 0, removed: [], onWait: () => {}, looks: new Map() };
  let n = 0;
  c.docker = {
    ask: async (what, when) => { if (c.holder) return null; c.holder = { id: `box${++n}`, what, at: when, status: 'running' }; return c.holder.id; },
    holder: async () => c.holder && { ...c.holder },
    has: (id) => c.holder?.id === id && c.holder.status === 'running',
    remove: (id) => { c.removed.push(id); if (c.holder?.id === id) c.holder = null; },
    clear: () => { c.cleared++; const n = c.left; c.left = 0; return n; },
  };
  c.run = (what, o = {}) => {
    const said = [];
    const done = takeTurn(c.docker, what, { ...o, say: (l) => said.push(l), now: () => c.time, sleep: async (ms) => { c.time += ms; c.onWait(); } });
    return { said, done };
  };
  const repeat = (look, ms) => { const key = Symbol('looks'); c.looks.set(key, { look, ms }); return () => c.looks.delete(key); };
  c.begin = (what, o) => begin(c.docker, what, { nonce: 'abcdef0123', say: () => {}, ...o, now: () => c.time, sleep: async (ms) => { c.time += ms; c.onWait(); }, repeat });
  c.look = () => { for (const { look } of c.looks.values()) look(); };
  return c;
}

test('alone, a full run has its turn at once and says nothing; it ends what a run killed outright left working', async () => {
  const c = computer();
  const { said, done } = c.run('a');
  assert.equal(await done, 'box1');
  assert.deepEqual([said, c.cleared], [[], 1]);
});

test('two that ask in the same instant: one runs, the other says whose it waits for, then every minute, and runs when that one ends', async () => {
  const c = computer();
  const [a, b] = [c.run('a (1234567)'), c.run('b')];
  c.onWait = () => { if (c.time - at >= 150_000) c.holder = null; };
  assert.equal(await a.done, 'box1');
  assert.equal(await b.done, 'box2');
  assert.deepEqual(b.said, [
    ...['0 s', '60 s', '2 min'].map((t) => `waiting for the full run of a (1234567), under way for ${t} (FLEET_CI_NO_WAIT=1 runs beside it)`),
    'its turn after 3 min',
  ]);
  assert.equal(c.cleared, 2, 'only a run that has the turn clears: the one waiting never ends the other\'s work');
});

test('a run that died holds nobody up: its container, ended or past its time, is removed by its id, and the turn is taken', async () => {
  for (const dead of [{ status: 'exited', at }, { status: 'running', at: at - DEAD_MS - 1 }, { status: 'created', at: at - 61_000 }]) {
    const c = computer();
    c.holder = { id: 'old', what: 'gone', ...dead };
    const { said, done } = c.run('b');
    assert.equal(await done, 'box1');
    assert.deepEqual([c.removed, said.length, c.time - at], [['old'], 1, 2000], JSON.stringify(dead));
  }
});

test('nobody waits for ever: after two hours it stops, the other run still under way, and says nothing was verified', async () => {
  const c = computer();
  c.holder = { id: 'a', what: 'a', at, status: 'running' };
  await assert.rejects(c.run('b').done, /nothing was verified/);
  assert.ok(c.time - at > WAIT_MS && c.time - at < WAIT_MS + 10_000);
  assert.deepEqual([c.removed, c.cleared], [[], 0], 'the run under way is left alone');
  // A name never free, with no run to see behind it.
  const d = computer();
  d.docker.ask = async () => null;
  await assert.rejects(d.run('b').done, /nothing was verified/);
});

test('told not to wait, it takes the turn if it is free; if not, it runs without one and says whose run it runs beside', async () => {
  const c = computer();
  assert.equal(await c.run('a', { wait: false }).done, 'box1');
  const b = c.run('b', { wait: false });
  assert.equal(await b.done, null);
  // Both are slow: a full run never yields the CPU (cpuWeight), with the turn or without it.
  assert.deepEqual(b.said, ['not waiting for the full run of a: both runs share the CPU and are slower, so a red timing test or time limit in either may be the load, not the code']);
  assert.deepEqual([c.holder.what, c.removed, c.cleared, c.time], ['a', [], 1, at], 'the run whose turn it is keeps it, and its containers');
});

test('a run whose turn is gone while it works says so, whoever has it now; one that never took a turn lost none', async () => {
  const c = computer();
  const mine = await c.run('a').done;
  assert.equal(lostTurn(c.docker, mine), null);
  assert.equal(lostTurn(c.docker, null), null, 'a lane alone, or a run told not to wait');
  c.holder = null;
  assert.match(lostTurn(c.docker, mine), /lost its turn.*nothing was verified/);
  await c.run('b').done;
  assert.match(lostTurn(c.docker, mine), /lost its turn/, 'another run has it');
});

test('a run is named as its checks begin, after its turn: however long it waited, no sweep takes it for dead while they run', async () => {
  const c = computer();
  c.holder = { id: 'a', what: 'a', at, status: 'running' };
  c.onWait = () => { if (c.time - at >= WAIT_MS - 60_000) c.holder = null; };
  const { mine, id } = await c.begin('b', { full: true });
  assert.equal(mine, 'box1');
  assert.equal(startedAt(id), c.time, 'not when it asked, nearly two hours before');
  const longest = Math.max(...[...lanes({ specs: ['packages/e2e/tests/a.spec.ts'], count: 1 }).values()].map((checks) => checks.reduce((s, x) => s + x.limit, 0)));
  assert.ok(longest * 1000 < DEAD_MS, 'and its longest lane ends before a sweep takes it for dead');
  // --quick and --only take no turn: named at once, beside the run under way.
  const d = computer();
  d.holder = { id: 'a', what: 'a', at, status: 'running' };
  const { beside, ...named } = await d.begin('c', { full: false });
  assert.deepEqual(named, { mine: null, id: runName('abcdef0123', at) });
  assert.equal(await beside(), 'the full run of a had the turn while this run worked: this run yielded the CPU and was slower, so a red timing test or time limit here may be the load, not the code: run it again once no full run is under way', 'the run under way as it began, named again next to a red');
});

test('a run under the turn of whoever started it asks for none, or it would wait for its own starter; it works under that turn, and yields to nobody', async () => {
  const c = computer();
  const theirs = await c.run('a stack').done;
  for (const full of [true, false]) {
    const { mine, id, beside } = await c.begin('b', { full, given: theirs });
    assert.deepEqual([mine, id, await beside()], [theirs, runName('abcdef0123', at), null]);
  }
  assert.deepEqual([c.time, c.holder.id, c.looks.size], [at, theirs, 0], 'no wait, and no look for a run to yield to');
  c.holder = null;
  assert.match(lostTurn(c.docker, theirs), /lost its turn/, 'once that turn is gone, nothing is verified');
});

test('a Docker that cannot answer is an error, not a turn', async () => {
  const c = computer();
  c.docker.ask = async () => { throw new Error('docker: not running'); };
  await assert.rejects(c.run('a').done, /not running/);
});

test('a run that takes the turn says how many checks of a run killed outright it ended, and is silent when none', async () => {
  const c = computer();
  c.left = 3;
  const first = c.run('a');
  assert.equal(await first.done, 'box1');
  assert.deepEqual(first.said, ['ended 3 checks that a full run killed outright left working']);
  c.holder = null;
  const second = c.run('b');
  assert.equal(await second.done, 'box2');
  assert.deepEqual(second.said, []);
});

test('a partial run (--quick, --only) yields the CPU to the full runs and weighs a tenth; a full run keeps the default, never more, with the turn or told not to wait without it', async () => {
  const tenth = ['--cpu-shares', '50'];
  // How runc 1.3.2 and later turn shares into a cgroup v2 weight (opencontainers/cgroups, ConvertCPUSharesToCgroupV2Value).
  const weightOf = (shares) => { const l = Math.log2(shares); return Math.ceil(10 ** ((l * l + 125 * l) / 612 - 7 / 34)); };
  assert.deepEqual([weightOf(1024), weightOf(YIELD_SHARES)], [100, 10], "a tenth of Docker's default weight");
  const c = computer();
  // What run.mjs does: one `full` decides whether the run takes a turn (begin) and what its lanes weigh (cpuWeight).
  const run = async (what, o) => { const { mine } = await c.begin(what, o); return { turn: mine !== null, weight: cpuWeight(o.full) }; };
  assert.deepEqual(await run('a', { full: true }), { turn: true, weight: [] }, "Docker's default: no --cpu-shares at all, so nothing is taken from the owner's live Fleet");
  assert.deepEqual(await run('b', { full: false }), { turn: false, weight: tenth }, '--quick or --only, beside it');
  assert.deepEqual(await run('c', { full: true, wait: false }), { turn: false, weight: [] }, "a full run told not to wait, beside it: the lane's revert of a red main is one, and the most urgent run must not get the least CPU");
  c.holder = null;
  assert.deepEqual(await run('d', { full: true, wait: false }), { turn: true, weight: [] }, 'told not to wait, it found the turn free: it has it');
  c.holder = null;
  assert.deepEqual(await run('e', { full: false }), { turn: false, weight: tenth }, '--quick yields even with nobody to yield to: then the weight changes nothing');
  assert.equal(c.holder, null, 'a partial run never takes a turn, even a free one: the turn adds nothing to its weight');
});

test('--quick or --only beside a full run under way says it yields the CPU to it, so a red there may be the load; alone, or beside a dead turn, it says nothing, and a full run never says it', async () => {
  const c = computer();
  const quick = async () => { const said = []; await c.begin('b', { full: false, say: (l) => said.push(l) }); return said; };
  assert.deepEqual(await quick(), [], 'alone: no full run to name');
  await c.begin('a (1234567)', { full: true });
  assert.deepEqual(await quick(), ['the full run of a (1234567) is under way: this run yields the CPU to it and is slower, so a red timing test or time limit here may be the load, not the code: run it again once that one ends']);
  const under = c.holder;
  // A full run never yields (cpuWeight): told not to wait, beside the one with the turn, it says only that both share the
  // CPU; with the turn, the holder it sees is itself.
  const fullRun = async (o) => { const said = []; const { beside } = await c.begin('c', { full: true, ...o, say: (l) => said.push(l) }); return { said, beside: await beside() }; };
  assert.deepEqual(await fullRun({ wait: false }), { said: ['not waiting for the full run of a (1234567): both runs share the CPU and are slower, so a red timing test or time limit in either may be the load, not the code'], beside: null });
  for (const o of [{}, { wait: false }]) {
    c.holder = null;
    assert.deepEqual(await fullRun(o), { said: [], beside: null }, `with the turn: ${JSON.stringify(o)}`);
    assert.equal(c.holder.what, 'c');
  }
  for (const dead of [{ status: 'exited' }, { at: at - DEAD_MS - 1 }]) {
    c.holder = { ...under, ...dead };
    assert.deepEqual(await quick(), [], `a turn left behind is no run under way: ${JSON.stringify(dead)}`);
  }
  assert.deepEqual(c.removed, [], 'and a run without the turn never removes one');
});

test('a red --quick or --only names every full run that had the turn while it worked, since it yielded the CPU to each: the one under way as it began, one that came later, one that began and ended between its looks; not a turn left behind; with none it says its low weight gave way to whatever was busy; a full run says nothing and never looks', async () => {
  const c = computer();
  const full = async (what) => { c.holder = null; await c.begin(what, { full: true }); };
  // Alone throughout: no full run to name, only its low weight, and its looks stop once it has answered.
  const alone = await c.begin('b', { full: false });
  assert.deepEqual([...c.looks.values()].map((l) => l.ms), [LOOK_MS], 'a partial run looks every LOOK_MS while its checks run');
  assert.equal(await alone.beside(), low, 'no full run under way: another project\'s build may still have been');
  assert.equal(c.looks.size, 0, 'and looks no more');
  // The one under way as it began, still under way at the end: named again there, since the reader may see only that.
  await full('a (1234567)');
  const beside = await c.begin('d', { full: false });
  assert.equal(await beside.beside(), note('full run of a (1234567)'));
  // Began and ended between two of its looks, with no full run under way at either end of the partial run.
  c.holder = null;
  const between = await c.begin('h', { full: false });
  await full('x (1111111)');
  c.look();
  c.holder = null;
  assert.equal(await between.beside(), note('full run of x (1111111)'), 'one look while it had the turn is enough');
  // Held the turn only between two looks: unseen, as local-ci.md says; only the low weight is said.
  const blink = await c.begin('i', { full: false });
  await full('y (2222222)');
  c.holder = null;
  assert.equal(await blink.beside(), low);
  // The one named at the start ended and another took the turn: both are named, each once, however often it was seen.
  await full('a (1234567)');
  const two = await c.begin('j', { full: false });
  c.look();
  c.look();
  await full('e (7654321)');
  c.look();
  assert.equal(await two.beside(), note('full runs of a (1234567) and e (7654321)'));
  // Two full runs of the same worktree and commit, one after the other: two runs, by their turns' ids, not one name.
  const again = await c.begin('l', { full: false });
  await full('e (7654321)');
  assert.equal(await again.beside(), note('full runs of e (7654321) and e (7654321)'));
  // A turn left behind is no run under way, at the start, at a look or at the end.
  const a = c.holder;
  for (const dead of [{ status: 'exited' }, { at: at - DEAD_MS - 1 }]) {
    c.holder = { ...a, ...dead };
    const partial = await c.begin('k', { full: false });
    c.look();
    assert.equal(await partial.beside(), low, `a turn left behind is no run under way: ${JSON.stringify(dead)}`);
  }
  // A full run never yields, so it says nothing and never looks: told not to wait it shares the CPU with whichever has
  // the turn (cpuWeight), and with the turn the holder is itself.
  c.holder = a;
  assert.equal(await (await c.begin('f', { full: true, wait: false })).beside(), null);
  c.holder = null;
  assert.equal(await (await c.begin('g', { full: true })).beside(), null);
  assert.equal(c.looks.size, 0, 'no full run ever looked');
  assert.deepEqual(c.removed, [], 'and a run without the turn never removes one');
});

test('a partial run looks by a timer of its own every LOOK_MS until beside() answers, and that timer never keeps the run alive', async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ['setInterval'] });
  let looks = 0;
  const docker = { holder: async () => { looks++; return null; } };
  const { beside } = await begin(docker, 'b', { full: false, nonce: 'abcdef0123', say: () => {} });
  assert.equal(looks, 1, 'once as it begins');
  mock.timers.tick(LOOK_MS - 1);
  assert.equal(looks, 1);
  mock.timers.tick(1);
  mock.timers.tick(LOOK_MS);
  assert.equal(looks, 3, 'then every LOOK_MS');
  assert.equal(await beside(), low);
  assert.equal(looks, 4, 'and once more as it answers');
  mock.timers.tick(10 * LOOK_MS);
  assert.equal(looks, 4, 'then never again');
  mock.timers.reset();
  // A run that is green never asks beside(): its looks must not hold the process open after its last line.
  const left = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { begin } = await import(${JSON.stringify(new URL('./turn.mjs', import.meta.url).href)});
    await begin({ holder: async () => null }, 'b', { full: false, nonce: 'abcdef0123', say: () => {} });
    console.log('begun');`], { encoding: 'utf8', timeout: 60_000 });
  assert.deepEqual([left.signal, left.status, left.stdout.trim()], [null, 0, 'begun'], left.stderr);
});

test('a look never holds a partial run up: Docker answers it later, and beside() waits for every look begun, also one asked before it and answered after its own', async () => {
  const asked = [];
  const docker = { holder: () => new Promise((answer) => asked.push(answer)) };
  const looks = new Set();
  const repeat = (look) => { looks.add(look); return () => looks.delete(look); };
  const settled = (p) => Promise.race([p.then(() => true), new Promise((r) => setImmediate(() => r(false)))]);
  const begun = begin(docker, 'b', { full: false, nonce: 'abcdef0123', say: () => {}, now: () => at, repeat });
  assert.equal(await settled(begun), false, 'the first look is answered before the run says what is under way');
  asked.shift()(null);
  const { beside } = await begun;
  for (const look of looks) look();
  assert.equal(asked.length, 1, 'a look asks at once and does not wait for the answer');
  const red = beside();
  assert.deepEqual([asked.length, looks.size], [2, 0], 'beside() asks once more, and the looks stop');
  asked.pop()(null);
  assert.equal(await settled(red), false, 'its own look answered, the earlier one not yet');
  asked.pop()({ id: 'box1', what: 'a (1234567)', at, status: 'running' });
  assert.equal(await red, note('full run of a (1234567)'), 'what the late answer saw is named');
});

test('a look that fails is no holder: a Docker that throws or rejects as it is asked neither ends the run, at its start or on its timer, nor keeps what another look saw from being named', async () => {
  const fails = { throws: () => { throw new Error('spawn EINVAL'); }, rejects: async () => { throw new Error('docker: gone'); } };
  for (const [how, fail] of Object.entries(fails)) {
    const answers = [fail, fail, async () => ({ id: 'box1', what: 'a (1234567)', at, status: 'running' }), fail];
    const docker = { holder: () => answers.shift()() };
    const looks = new Set();
    const repeat = (look) => { looks.add(look); return () => looks.delete(look); };
    const { beside } = await begin(docker, 'b', { full: false, nonce: 'abcdef0123', say: () => {}, now: () => at, repeat });
    // As setInterval calls it: whatever look() returns there, nobody awaits, so it must never reject.
    const [timer] = looks;
    await assert.doesNotReject(timer(), `${how}: a failed look on the timer`);
    await assert.doesNotReject(timer(), `${how}: a look that sees a full run`);
    assert.equal(await beside(), note('full run of a (1234567)'), `${how}: the failed looks, beside()'s own too, count as no holder`);
    assert.equal(answers.length, 0);
    // Every look fails: no full run seen, only the low weight.
    const none = await begin({ holder: fail }, 'c', { full: false, nonce: 'abcdef0123', say: () => {}, now: () => at, repeat });
    assert.equal(await none.beside(), low, how);
  }
});

test('the turn as Docker keeps it never rejects a look: a docker inspect that cannot be started at all is no holder', async () => {
  // execFile throws, instead of calling back, for an errno that Node does not give as an 'error' event (ENOMEM, EINVAL):
  // a NUL in an argument takes the same path on every platform, before any child is started.
  assert.equal(await dockerTurn('fleet-ci-turn-\0', 'tag').holder(), null);
});

test('the turn as Docker keeps it: a look reads Docker\'s answer in a child process the run does not wait on, and a Docker that gives none within ANSWER_MS is no holder', { skip: process.platform === 'win32' && 'the docker stand-in is an sh script' }, async (t) => {
  assert.ok(ANSWER_MS < LOOK_MS, 'a Docker that does not answer never has two looks of one run waiting at once');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ci-docker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Stands in for docker inspect <name>: it answers, knows no such container, or never answers.
  fs.writeFileSync(path.join(dir, 'docker'), [
    '#!/bin/sh',
    '[ "$1 $4" = "inspect fleet-ci-turn-test" ] || exit 9',
    'case "$FLEET_CI_TEST_DOCKER" in',
    "  answers) printf 'box1\\nrunning\\n1000000000000\\na (1234567)\\n' ;;",
    '  none) echo "Error: No such object: $4" >&2; exit 1 ;;',
    '  *) exec sleep 60 ;;',
    'esac', ''].join('\n'), { mode: 0o755 });
  const holder = (docker) => {
    const env = { PATH: process.env.PATH, FLEET_CI_TEST_DOCKER: process.env.FLEET_CI_TEST_DOCKER };
    Object.assign(process.env, { PATH: `${dir}${path.delimiter}${env.PATH}`, FLEET_CI_TEST_DOCKER: docker });
    try { return dockerTurn('fleet-ci-turn-test', 'tag').holder(); } finally {
      for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
  assert.deepEqual(await holder('answers'), { id: 'box1', status: 'running', at, what: 'a (1234567)' });
  assert.equal(await holder('none'), null, 'no turn container');
  // The longest the run's loop went without a turn, from asking to the answer: a look that holds it (spawnSync) holds it
  // the whole ANSWER_MS. Not how many turns it had, which also counts how often a loaded CPU wakes the process, as at a
  // partial run's low weight beside a full run.
  let turns = 0;
  let last = Date.now();
  let longest = 0;
  const turn = () => { const t = Date.now(); longest = Math.max(longest, t - last); last = t; };
  const tick = setInterval(() => { turns++; turn(); }, 50);
  const t0 = last;
  const silent = await holder('silent');
  turn();
  const waited = last - t0;
  clearInterval(tick);
  assert.equal(silent, null, 'a Docker that does not answer: no holder');
  assert.ok(waited >= ANSWER_MS - 100 && waited < ANSWER_MS + 5000, `it waited ANSWER_MS, no longer: ${waited} ms`);
  assert.ok(longest < ANSWER_MS / 4, `and the run went on meanwhile (its lanes' output is read): at most ${longest} ms without a turn, ${turns} turns of 50 ms`);
});

test('run.mjs puts what begin() says of the full runs beside a partial one next to a red verdict, of one spec or of the whole run, and asks it nowhere else; what other work had stands there too', () => {
  const src = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  const red = src.indexOf("\n  const bad = steps.some((s) => s.result !== 'pass');\n");
  const load = src.indexOf('\n  const gaveWay = bad && await beside();\n  if (gaveWay) console.log(`local-ci: ${gaveWay}`);\n  if (bad) console.log(`local-ci: ${cpu.words(load, done)}`);\n');
  const spec = src.indexOf('console.log(`local-ci: ${part}: ${bad ? ');
  const verdict = src.indexOf('console.log(`local-ci: ${verdict} for ');
  assert.ok(src.indexOf('steps.push(guard);') < red && red < load && load < spec && load < verdict, 'with the guard among the steps, and before either verdict line');
  assert.equal(src.split('beside(').length, 2, 'asked once: begin() kept every full run it saw while the checks ran');
});

test('run.mjs weighs every lane container through cpuWeight by whether the run is partial, the same `full` that begin() takes turns by, and sets a CPU weight nowhere else', () => {
  const src = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  const runs = src.match(/spawn\('docker', \['run',[^\]]*\]/g) ?? [];
  assert.equal(runs.length, 1, 'the one docker run that starts every lane');
  assert.match(runs[0], /\.\.\.cpuWeight\(full \|\| Boolean\(given\)\),/, 'a lane is weighed by whether its run is full, never by a turn of its own: a full run without one keeps the default; and what works under a turn it was given is part of that turn');
  assert.deepEqual(src.match(/\bfull = [^\n]*/g), ['full = !o.quick && !o.only && !o.again;'], 'partial: --quick (ci-local.sh --no-e2e too), --only or --again, decided once');
  assert.match(src, /= await begin\(turn, [^\n]*\{ full, given, /, 'the same full decides the turn');
  assert.doesNotMatch(src, /--cpu|cpu-shares|cpu\.weight/, 'no weight of its own beside cpuWeight');
});

test('run.mjs names its run only through begin, after the turn: never by itself before it', () => {
  const src = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /runName\s*\(/, 'run.mjs must not name a run itself: begin() names it after the turn');
  assert.match(src, /\(\{ mine, id, beside \} = await begin\(/, 'the run name comes from begin()');
  assert.deepEqual(src.match(/\bid =[^=]/g), ['id = '], 'and nowhere else: only its declaration, empty');
});
