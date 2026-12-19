// Local CI's plan: every spec runs exactly once, and a lane that dies, hangs or is cut short is a failure, not silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laneResults, lanes, shards, specFiles, verdictOf } from './plan.mjs';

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
});

test('lanes: the same checks as ci-local.sh runs, and every spec in one shard', () => {
  const l = lanes({ specs: [at('a'), at('b')], count: 8 });
  const names = [...l.values()].flat().map((c) => c.name);
  for (const n of ['gates: self-tests', 'gates', 'typecheck', 'web build', 'unit tests', 'tools tests', 'e2e: a', 'e2e: b']) assert.ok(names.includes(n), n);
  assert.ok(![...lanes({ specs: [at('a')], count: 8, e2e: false }).keys()].some((n) => n.startsWith('e2e')));
});

test('results: a pass, a failure, a time limit, and a check the container never reached', () => {
  const checks = ['one', 'two', 'three', 'four'].map((name) => ({ name, limit: 5 }));
  const r = laneResults(checks, '@@start one\n@@end 0 1500\n@@start two\n@@end 1 10\n@@start three\n@@end 124 5000\n@@start four\n', 137);
  assert.deepEqual(r.map((x) => x.result), ['pass', 'fail', 'fail (time limit 5s)', 'fail (did not finish, container exit 137)']);
  assert.equal(laneResults(checks, '', 125).filter((x) => x.result === 'pass').length, 0, 'no output at all');
});

test('the verdict: green needs everything, the browser suite included', () => {
  const ok = { name: 'a', result: 'pass' };
  assert.equal(verdictOf([ok], { e2e: true }), 'pass');
  assert.equal(verdictOf([ok], { e2e: false }), 'partial');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: true }), 'fail');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: false }), 'fail');
});
