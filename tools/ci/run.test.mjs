// The runner from its command to its record (run.mjs), on a made-up repository with a stand-in for Docker: what a red run
// leaves for whoever fixes it, that a quick run never hides it, and that every run is counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockerRepo, NO_STAND_IN } from './docker.testkit.mjs';

test('a red run names its red files, in what it prints as they come, in its record and in its line of runs.jsonl', { skip: NO_STAND_IN }, async () => {
  const r = dockerRepo(['tests/b.spec.ts', 'tools/y.test.mjs']);
  try {
    const { code, out } = await r.run('run.mjs', [r.first, '--shards', '1']);
    assert.equal(code, 1, out);
    assert.match(out, /^ {2}e2e-1: ✘ tests\/b\.spec\.ts: is red$/m, 'said with its lane');
    const red = [['tools tests', ['tools/y.test.mjs']], ['e2e: a, b', ['packages/e2e/tests/b.spec.ts']]];
    assert.equal(r.record(r.first).verdict, 'fail');
    assert.deepEqual(r.record(r.first).steps.filter((s) => s.result !== 'pass').map((s) => [s.name, s.files]), red);
    const [line] = r.runs();
    assert.deepEqual(line.red.map((s) => [s.name, s.files]), red);
    assert.deepEqual([line.kind, line.verdict, line.commit, Object.keys(line.lanes)], ['full', 'fail', r.first, ['static', 'unit', 'tools', 'list', 'e2e-1']]);
    assert.deepEqual([line.lanes.unit.cpu, line.lanes.tools.cpu], [{ seconds: 2, held: 1 }, { seconds: 2, held: null }]);
    assert.match(out, /^local-ci: other work took [\d.]+ of this computer's \d+ cores while this run worked; something outside this run held its containers to fewer cores \(docker update\): unit to 1\nlocal-ci: fail for /m, 'next to the verdict');
    assert.deepEqual([Object.keys(line.load), r.record(r.first).load], [['cores', 'before', 'others'], line.load], 'and kept');
    assert.ok(line.waited >= 0 && line.lanes.unit.peakMB === 5 && line.logs.startsWith(line.tree.slice(0, 12)));
  } finally { r.done(); }
});

test('a quick run since does not hide the red of a full run, and says so; every run is counted, --only too', { skip: NO_STAND_IN }, async () => {
  const r = dockerRepo(['tests/b.spec.ts']);
  try {
    await r.run('run.mjs', [r.first]);
    const quick = await r.run('run.mjs', [r.first, '--quick']);
    assert.match(quick.out, /^local-ci: partial for /m);
    assert.match(quick.out, /^local-ci: this tree keeps the fail of its full run /m);
    assert.equal(r.record(r.first).verdict, 'fail');
    assert.equal((await r.run('run.mjs', [r.first, '--only', 'unit'])).code, 0);
    const fixed = r.commit({ 'red/first': '' });
    const green = await r.run('run.mjs', [fixed]);
    assert.equal(green.code, 0);
    assert.doesNotMatch(green.out, /other work took/, 'a green run has nothing to explain');
    assert.equal(r.record(fixed).verdict, 'pass');
    assert.deepEqual(r.runs().map((x) => [x.kind, x.verdict]), [['full', 'fail'], ['quick', 'partial'], ['only unit', 'pass'], ['full', 'pass']]);
    assert.equal(new Set(r.runs().map((x) => x.logs)).size, 4, 'each with logs of its own');
  } finally { r.done(); }
});
