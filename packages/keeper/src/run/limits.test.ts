// The limits the keeper has for a hub's start and answers, at their real length, on a clock the test holds: the tests
// of a whole release (run.test.ts) hand it longer ones, which no busy computer reaches.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Child } from './child.ts';
import { HubKeeper } from './hub-keeper.ts';
import { A, world } from './run.testkit.ts';

const real = setTimeout; // the clock the test does not hold
/** Waits for `fn`; the minute only ends a hang. */
const once = async (what: string, fn: () => boolean) => {
  for (const t0 = performance.now(); !fn(); await new Promise((r) => real(r, 10))) assert.ok(performance.now() - t0 < 60_000, `timed out: ${what}`);
};
/** What is due now has run: a promise's steps, and what they set off. */
const settled = () => new Promise((r) => setImmediate(r));
const keeper = (w: ReturnType<typeof world>) => new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 300, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
const hold = (t: TestContext) => t.mock.timers.enable({ apis: ['setTimeout'] });

test('a new hub has 30 s to say it is ready', async (t) => {
  const w = world('hub', { [A]: { loadMs: 600_000 } });
  const k = keeper(w);
  const given = () => w.logs.filter((l) => /did not say 'ready' within 30s/.test(l)).length;
  hold(t);
  try {
    const start = assert.rejects(k.start(), /no release of the hub would start/);
    await once('A starts', () => w.started('A'));
    t.mock.timers.tick(29_999);
    await settled();
    assert.deepEqual([given(), w.logs.length], [0, 1], w.logs.join('\n'));
    t.mock.timers.tick(1);
    await once('A is given up', () => given() === 1);
    await start;
  } finally { await k.stop(); w.done(); }
});

test('its private port has 5 s for each answer', async (t) => {
  const w = world('hub', { [A]: { nodes: [] } });
  const k = keeper(w);
  const get = t.mock.method(http, 'get');
  try {
    await k.start();
    assert.deepEqual(get.mock.calls.map((c) => { const o = c.arguments[0] as unknown as http.RequestOptions; return [o.path, o.timeout]; }), [['/api/me', 5000], ['/', 5000]]);
  } finally { await k.stop(); w.done(); }
});

test('a hub asked for its health has 5 s to answer, and one that ends meanwhile is not waited for', async (t) => {
  const w = world('hub', { [A]: { sickOnceGone: 'A' } }); // it never answers: it waits for its own end
  const child = new Child('hub', A, w.releases.root(A), process.env, w.log);
  hold(t);
  try {
    let answer: unknown = null;
    void child.health().then((h) => { answer = h; });
    t.mock.timers.tick(4999);
    await settled();
    assert.equal(answer, null);
    t.mock.timers.tick(1);
    await settled();
    assert.deepEqual(answer, { ok: false, detail: 'no answer within 5s' });
    answer = null;
    void child.health().then((h) => { answer = h; });
    child.signal('SIGKILL');
    await once('the end of the hub to be its answer', () => answer !== null);
    assert.deepEqual(answer, { ok: false, detail: 'it ended before it answered' }, 'its 5 s are not waited for');
  } finally { child.signal('SIGKILL'); await child.exited; w.done(); }
});
