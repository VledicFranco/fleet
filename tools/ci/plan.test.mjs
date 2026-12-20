// Local CI's plan: every spec runs exactly once, and a lane that dies, hangs or is cut short is a failure, not silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneResults, laneScript, lanes, runName, shards, specFiles, startedAt, verdictOf } from './plan.mjs';

const at = (n) => `packages/e2e/tests/${n}.spec.ts`;

test('shards: every file once, whatever the count; the longest is not joined to another while a shard is empty', () => {
  const files = ['a', 'b', 'c', 'd', 'e'].map(at);
  const seconds = { [at('a')]: 100, [at('b')]: 10, [at('c')]: 10, [at('d')]: 10, [at('e')]: 10 };
  for (const n of [1, 2, 3, 5, 9]) {
    const s = shards(files, n, seconds);
    assert.deepEqual(s.flat().sort(), files, `${n} shards`);
    assert.ok(s.every((x) => x.length));
  }
  assert.deepEqual(shards(files, 2, seconds)[0], [at('a')]);
  assert.deepEqual(shards([], 4), []);
});

test('the suite is every spec in the commit but the live one', () => {
  assert.deepEqual(specFiles([at('a'), at('deep/b'), at('live'), 'packages/e2e/src/x.ts', 'packages/web/a.spec.ts']), [at('a'), at('deep/b')]);
  for (const odd of ['new.test.ts', 'new.spec.tsx', 'new.spec.mjs']) assert.throws(() => specFiles([at('a'), `packages/e2e/tests/${odd}`]), /does not run it/, odd);
  assert.throws(() => specFiles([at('live')]), /no browser tests/);
});

test('lanes: the same checks as ci-local.sh runs, and every spec in one shard', () => {
  const l = lanes({ specs: [at('a'), at('b')], count: 8 });
  const names = [...l.values()].flat().map((c) => c.name);
  for (const n of ['gates: self-tests', 'gates', 'typecheck', 'web build', 'unit tests', 'tools tests', 'e2e: a', 'e2e: b']) assert.ok(names.includes(n), n);
  assert.ok(![...lanes({ specs: [at('a')], count: 8, e2e: false }).keys()].some((n) => n.startsWith('e2e')));
});

test('results: a pass, a failure, a time limit, and a check the container never reached', () => {
  const checks = ['one', 'two', 'three', 'four'].map((name) => ({ name, limit: 5 }));
  const r = laneResults(checks, '@@n1 start 0\n@@n1 end 0 0 1500\n@@n1 start 1\n@@n1 end 1 1 10\n@@n1 start 2\n@@n1 end 2 124 5000\n@@n1 start 3\n', 137, 'n1');
  assert.deepEqual(r.map((x) => x.result), ['pass', 'fail', 'fail (time limit 5s)', 'fail (did not finish, container exit 137)']);
  assert.equal(laneResults(checks, '', 125, 'n1').filter((x) => x.result === 'pass').length, 0, 'no output at all');
});

test('results: a test cannot print its way to green, and never reads the script as its input', () => {
  const checks = [{ name: 'one', limit: 5, run: 'x' }];
  assert.match(laneResults(checks, '@@end 0 5\n@@other end 0 0 5\n@@n1 end 0 1 900\n', 0, 'n1')[0].result, /^fail/);
  assert.match(laneResults(checks, '@@n1 end 0 0 5\n@@n1 end 0 1 900\n', 0, 'n1')[0].result, /^fail/, 'two results for one check');
  assert.match(laneScript('s', checks, 'n1'), /bash -c 'x' <\/dev\/null/);
});

test('a run\'s name says when it began its checks; another tool\'s container is never taken for one', () => {
  assert.equal(startedAt(`${runName('abcdef0123', 1e12)}-e2e-1`), 1e12);
  assert.equal(startedAt(`refs/fleet-ci/${runName('abcdef0123', 1e12)}`), 1e12);
  assert.match(runName('abcdef0123', 1e12), /-abcdef$/, 'its own by the nonce');
  assert.equal(startedAt('fleet-ci-north-star-2'), null);
});

test('the verdict: green needs everything, the browser suite included', () => {
  const ok = { name: 'a', result: 'pass' };
  assert.equal(verdictOf([ok], { e2e: true }), 'pass');
  assert.equal(verdictOf([ok], { e2e: false }), 'partial');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: true }), 'fail');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: false }), 'fail');
});
