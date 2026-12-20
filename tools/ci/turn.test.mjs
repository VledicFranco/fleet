// Full runs take turns: one at a time, whose it waits for is said, a run that died holds nobody up, and nobody waits
// for ever. Docker is a stand-in here: what it does when a run is killed outright is in docs/standards/local-ci.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEAD_MS, lanes, runName, startedAt } from './plan.mjs';
import { WAIT_MS, begin, decide, lostTurn, takeTurn } from './turn.mjs';

const at = 1e12;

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

/** A computer with one Docker and a clock that only the waits move. */
function computer() {
  const c = { time: at, holder: null, cleared: 0, left: 0, removed: [], onWait: () => {} };
  let n = 0;
  c.docker = {
    ask: async (what, when) => { if (c.holder) return null; c.holder = { id: `box${++n}`, what, at: when, status: 'running' }; return c.holder.id; },
    holder: () => c.holder && { ...c.holder },
    has: (id) => c.holder?.id === id && c.holder.status === 'running',
    remove: (id) => { c.removed.push(id); if (c.holder?.id === id) c.holder = null; },
    clear: () => { c.cleared++; const n = c.left; c.left = 0; return n; },
  };
  c.run = (what, o = {}) => {
    const said = [];
    const done = takeTurn(c.docker, what, { ...o, say: (l) => said.push(l), now: () => c.time, sleep: async (ms) => { c.time += ms; c.onWait(); } });
    return { said, done };
  };
  c.begin = (what, o) => begin(c.docker, what, { nonce: 'abcdef0123', ...o, say: () => {}, now: () => c.time, sleep: async (ms) => { c.time += ms; c.onWait(); } });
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
  assert.match(b.said.join(), /^not waiting for the full run of a: /);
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
  assert.deepEqual(await d.begin('c', { full: false }), { mine: null, id: runName('abcdef0123', at) });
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

test('run.mjs names its run only through begin, after the turn: never by itself before it', () => {
  const src = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /runName\s*\(/, 'run.mjs must not name a run itself: begin() names it after the turn');
  assert.match(src, /\(\{ mine, id \} = await begin\(/, 'the run name comes from begin()');
  assert.deepEqual(src.match(/\bid =[^=]/g), ['id = '], 'and nowhere else: only its declaration, empty');
});
