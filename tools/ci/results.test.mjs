// What local CI makes of its lanes' output: a test the shards dropped or ran twice turns the run red, and a lane that
// dies, hangs or is cut short is a failure, not silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lanes } from './plan.mjs';
import { afterShards, everyTestOnce, laneResults, laneScript, peakOf, redFiles, redLines, reportOf, TALLY, tally, timingsAfter, toPrint, verdictOf } from './results.mjs';
import { at, SPLIT } from './split-spec.testkit.mjs';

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

test('the verdict: green needs everything, the browser suite included', () => {
  const ok = { name: 'a', result: 'pass' };
  assert.equal(verdictOf([ok], { e2e: true }), 'pass');
  assert.equal(verdictOf([ok], { e2e: false }), 'partial');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: true }), 'fail');
  assert.equal(verdictOf([ok, { name: 'b', result: 'fail' }], { e2e: false }), 'fail');
});

/**
 * A Playwright JSON report of SPLIT's file run whole: the loop's two tests passed, `one` failed, so `two` did not run
 * (Playwright keeps the `expectedStatus` it listed for a test a failure stopped: only one that skips itself changes it).
 */
const serial = { type: 'serial', location: { file: '/repo/packages/e2e/tests/m.spec.ts', line: 10, column: 0 } };
const REPORT = { suites: [{ title: 'm.spec.ts', file: 'm.spec.ts', line: 0, specs: [], suites: [
  { title: 'looks', file: 'm.spec.ts', line: 4, specs: [
    { id: 'm-1', file: 'm.spec.ts', line: 6, tests: [{ annotations: [], expectedStatus: 'passed', status: 'expected', results: [{ duration: 1500 }] }] },
    { id: 'm-2', file: 'm.spec.ts', line: 6, tests: [{ annotations: [], expectedStatus: 'passed', status: 'expected', results: [{ duration: 500 }] }] },
  ] },
  { title: 'uses', file: 'm.spec.ts', line: 10, specs: [
    { id: 'm-3', file: 'm.spec.ts', line: 12, tests: [{ annotations: [serial], expectedStatus: 'passed', status: 'unexpected', results: [{ duration: 2250 }] }] },
    { id: 'm-4', file: 'm.spec.ts', line: 13, tests: [{ annotations: [serial], expectedStatus: 'passed', status: 'skipped', results: [] }] },
  ] },
] }] };

test('tally: every test of the report counts, run or not, by which test it is, with its line\'s seconds and its serial group', () => {
  assert.deepEqual(tally(REPORT, 'packages/e2e/tests/'), {
    tests: { [at('m')]: ['6:m-1', '6:m-2', '12:m-3', '13:m-4'] }, seconds: { [`${at('m')}:6`]: 2, [`${at('m')}:12`]: 2.25, [`${at('m')}:13`]: 0 }, serial: [`${at('m')}:10`], skipped: {}, red: [at('m')],
  });
  assert.deepEqual(tally({}, 'x/'), { tests: {}, seconds: {}, serial: [], skipped: {}, red: [] });
  // One spec, two projects: the JSON reporter puts both projects' tests under the first one's id; the project tells them apart.
  const two = { suites: [{ file: 'p.spec.ts', specs: [{ id: 'p-1', file: 'p.spec.ts', line: 3, tests: [{ projectId: 'chromium', results: [] }, { projectId: 'firefox', results: [] }] }] }] };
  assert.deepEqual(tally(two, 'packages/e2e/tests/').tests, { [at('p')]: ['3:p-1@chromium', '3:p-1@firefox'] });
});

test('tally: the tests to be skipped are those the source marks, and in a shard\'s report any that skipped itself as it ran', () => {
  const marked = { id: 'q-1', file: 'q.spec.ts', line: 3, tests: [{ expectedStatus: 'skipped', status: 'skipped', results: [] }] };
  const itself = { id: 'q-2', file: 'q.spec.ts', line: 4, tests: [{ expectedStatus: 'skipped', status: 'skipped', results: [{ duration: 300 }] }] };
  const stopped = { id: 'q-3', file: 'q.spec.ts', line: 5, tests: [{ expectedStatus: 'passed', status: 'skipped', results: [] }] };
  const ran = tally({ suites: [{ file: 'q.spec.ts', specs: [marked, itself, stopped] }] }, 'packages/e2e/tests/');
  assert.deepEqual(ran.tests, { [at('q')]: ['3:q-1', '4:q-2', '5:q-3'] }, 'all three count as run');
  assert.deepEqual(ran.skipped, { [at('q')]: ['3:q-1', '4:q-2'] }, 'not the one a failure stopped');
  // The list has no results, and its status says skipped for every test: only what the source marks is to be skipped.
  const listed = tally({ suites: [{ file: 'q.spec.ts', specs: [marked, { ...itself, tests: [{ expectedStatus: 'passed', status: 'skipped', results: [] }] }] }] }, 'packages/e2e/tests/');
  assert.deepEqual(listed.skipped, { [at('q')]: ['3:q-1'] });
});

test('tally: what the lane runs is the same function, and says null when the report is missing or broken', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ci-plan-test-'));
  try {
    const run = (file) => JSON.parse(spawnSync(process.execPath, ['-e', TALLY, file], { encoding: 'utf8' }).stdout);
    fs.writeFileSync(path.join(dir, 'e2e.json'), JSON.stringify(REPORT));
    assert.deepEqual(run(path.join(dir, 'e2e.json')), tally(REPORT, 'packages/e2e/tests/'));
    fs.writeFileSync(path.join(dir, 'cut.json'), JSON.stringify(REPORT).slice(0, 50));
    assert.equal(run(path.join(dir, 'cut.json')), null);
    assert.equal(run(path.join(dir, 'none.json')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reports: the lane prints a report check\'s tally under its nonce, and only exactly one is read back', () => {
  const script = laneScript('s', [{ name: 'build', limit: 5, run: 'x' }, { name: 'e2e', limit: 5, run: 'y', report: '/tmp/e2e.json' }], 'n1');
  assert.ok(!script.includes('@@n1 report 0'), 'a check without a report prints none');
  assert.match(script, /@@n1 report 1 %s\\n' "\$\(node -e '.*' '\/tmp\/e2e\.json' <\/dev\/null 2>\/dev\/null\)"\n/s);
  const t = tally(REPORT, 'packages/e2e/tests/');
  assert.deepEqual(reportOf(`@@n1 end 1 0 9\n@@n1 report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), t);
  assert.equal(reportOf(`@@n1 report 1 ${JSON.stringify(t)}\n@@n1 report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), null, 'printed twice');
  assert.equal(reportOf(`@@other report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), null, 'not under this nonce');
  assert.equal(reportOf('@@n1 report 1 {"tests":\n', 1, 'n1'), null, 'cut short');
  assert.equal(reportOf('@@n1 report 1 null\n', 1, 'n1'), null, 'no report');
});

test('the unit and tools tests: their runner is told where to report, and what it reports goes out as it is', () => {
  const plain = [...lanes({ specs: [at('a')], count: 1, e2e: false }).values()].flat().filter((c) => c.report);
  assert.deepEqual(plain.map((c) => [c.name, c.plain]), [['unit tests', true], ['tools tests', true]]);
  const script = laneScript('s', [plain[0]], 'n1');
  assert.match(script, /; FLEET_TESTS_REPORT=\/tmp\/tests-report\.json timeout -k 10 900 bash -c 'npm test' </);
  assert.match(script, /@@n1 report 0 %s\\n' "\$\(cat '\/tmp\/tests-report\.json' <\/dev\/null 2>\/dev\/null\)"$/m);
  assert.doesNotMatch(laneScript('s', [{ name: 'e2e', limit: 5, run: 'y', report: '/tmp/e2e.json' }], 'n1'), /FLEET_TESTS/, 'nobody else');
});

test('a red step names its red files: those its report names, every file it had when there is no word from it, none when it passed', () => {
  const shard = { files: [at('a'), at('m')] };
  assert.deepEqual(redFiles(shard, 'fail', { red: [at('m')] }), [at('m')]);
  assert.deepEqual(redFiles(shard, 'fail (time limit 1800s)', null), [at('a'), at('m')]);
  assert.deepEqual(redFiles(shard, 'fail', { red: [] }), [at('a'), at('m')], 'red, and no test failed: a file that did not load');
  assert.equal(redFiles(shard, 'pass', { red: [] }), undefined);
  assert.deepEqual(redFiles({ plain: true }, 'fail', { red: ['tools/x.test.mjs'] }), ['tools/x.test.mjs']);
  assert.equal(redFiles({ plain: true }, 'fail', null), undefined, 'the unit tests hung: nobody knows where');
});

test('a run prints the end of what a red check said, and of one that tells something its lines, green or red', () => {
  const text = [...Array.from({ length: 50 }, (_, i) => `line ${i}`), '|  1 «a»: 3 s', '@@x report', '| 12 «b»: 4 s'].join('\n'), tells = { tells: '| ' };
  assert.deepEqual(toPrint({}, 'pass', text), []);
  assert.deepEqual([toPrint({}, 'fail', text).length, toPrint({}, 'fail', text).at(-1)], [40, '| 12 «b»: 4 s']);
  assert.deepEqual(toPrint(tells, 'pass', text), [' 1 «a»: 3 s', '12 «b»: 4 s']);
  assert.deepEqual(toPrint(tells, 'fail', text), [...Array.from({ length: 40 }, (_, i) => `line ${i + 10}`), ' 1 «a»: 3 s', '12 «b»: 4 s']);
});

test('a red test is said as it comes, whole, however the output is cut into pieces', () => {
  const said = [];
  const live = redLines((l) => said.push(l));
  const bytes = Buffer.from('  ✓  1 tests/a.spec.ts:3:1 › fine\n  ✘  2 tests/a.spec.ts:9:1 › is red (2.0s)\nsaying ✘ in passing\n✘ packages/hub/src/x.test.ts: is red\n✘ not ended');
  for (let i = 0; i < bytes.length; i += 3) live(bytes.subarray(i, i + 3));
  assert.deepEqual(said, ['✘  2 tests/a.spec.ts:9:1 › is red (2.0s)', '✘ packages/hub/src/x.test.ts: is red']);
});

test('a lane says the most memory it held and the CPU it had, last, and nothing when it did not get there', () => {
  const last = laneScript('s', [{ name: 'one', limit: 5, run: 'x' }], 'n1').split('\n').slice(-2);
  assert.match(last[0], /@@n1 peak %s.*memory\.peak/);
  assert.match(last[1], /@@n1 cpu %s %s.*cpu\.max/);
  assert.equal(peakOf('@@n1 end 0 0 5\n\n@@n1 peak 2147483648\n', 'n1'), 2147);
  assert.equal(peakOf('@@n1 peak \n', 'n1'), null);
  assert.equal(peakOf('@@other peak 5\n', 'n1'), null);
});

/** What Playwright lists for the commit: m's four tests (its first block's two share line 6, a loop) and a's two. */
const LOOKS = ['6:m-1', '6:m-2'];
const USES = ['12:m-3', '13:m-4'];
const M = [...LOOKS, ...USES];
const A = ['3:a-1', '4:a-2'];
const LISTED = { tests: { [at('m')]: M, [at('a')]: A }, seconds: {}, serial: [`${at('m')}:10`] };
const ran = (tests, serial = []) => ({ tests, seconds: {}, serial });

test('every test once: the shards ran what Playwright lists, each test once and each serial group in one shard', () => {
  const ok = everyTestOnce({ listed: LISTED, reports: [ran({ [at('m')]: LOOKS }), ran({ [at('m')]: USES, [at('a')]: A }, [`${at('m')}:10`])], files: [at('m'), at('a')] });
  assert.deepEqual(ok, { name: 'e2e: every test ran, once', result: 'pass', seconds: 0, flagged: [] });
  const fails = (args, why) => assert.match(everyTestOnce({ listed: LISTED, files: [at('m'), at('a')], ...args }).result, why);
  fails({ reports: [ran({ [at('m')]: M, [at('a')]: A }), ran({ [at('a')]: A })] }, /^fail \(a\.spec\.ts ran 4 of 2: repeated :3 :4\)$/);
  fails({ reports: [ran({ [at('m')]: M }, [`${at('m')}:10`]), ran({ [at('a')]: A }, [`${at('m')}:10`])] }, /^fail \(the serial group at m\.spec\.ts:10 ran in 2 shards\)$/);
  fails({ reports: [ran({ [at('m')]: M }), null] }, /^fail \(a\.spec\.ts ran 0 of 2: missing :3 :4\)$/);
  fails({ listed: null, reports: [ran({ [at('m')]: M, [at('a')]: A })] }, /^fail \(Playwright did not list the tests/);
  // A whole run answers for every file Playwright lists, also one the plan never had; one spec (--only), for its own.
  fails({ files: [at('m')], reports: [ran({ [at('m')]: M })] }, /^fail \(a\.spec\.ts ran 0 of 2: missing :3 :4\)$/);
  assert.equal(everyTestOnce({ listed: LISTED, files: [at('m')], whole: false, reports: [ran({ [at('m')]: M })] }).result, 'pass');
  // What it flags keeps last time's seconds (timingsAfter): the files it found wrong, and every file when it has no list.
  assert.deepEqual(everyTestOnce({ listed: LISTED, files: [at('m'), at('a')], reports: [ran({ [at('m')]: M }, [`${at('m')}:10`]), ran({ [at('a')]: A }, [`${at('m')}:10`])] }).flagged, [at('m')]);
  assert.deepEqual(everyTestOnce({ listed: null, files: [at('m'), at('a'), at('m')], reports: [ran({ [at('m')]: M, [at('a')]: A })] }).flagged, [at('a'), at('m')]);
});

test('every test once: which tests ran, not how many: a block run twice and another never is red, though the totals match', () => {
  // m's first block in both shards, its serial block in none: 4 of m's 4, and no serial group in two shards.
  assert.deepEqual(everyTestOnce({ listed: LISTED, reports: [ran({ [at('m')]: LOOKS }), ran({ [at('m')]: LOOKS, [at('a')]: A })], files: [at('m'), at('a')] }),
    { name: 'e2e: every test ran, once', result: 'fail (m.spec.ts ran 4 of 4: missing :12 :13, repeated :6)', seconds: 0, flagged: [at('m')] });
  // A test Playwright does not list in place of one it does (a test another commit has, or a cut read wrong).
  assert.equal(everyTestOnce({ listed: LISTED, reports: [ran({ [at('m')]: [...LOOKS, '12:m-3', '13:m-5'], [at('a')]: A })], files: [at('m'), at('a')] }).result, 'fail (m.spec.ts ran 4 of 4: missing :13, not listed :13)');
  // A test listed twice (once per project, or repeated) runs twice, and that is right.
  const twice = { ...LISTED, tests: { [at('a')]: [...A, ...A] } };
  assert.equal(everyTestOnce({ listed: twice, reports: [ran({ [at('a')]: A }), ran({ [at('a')]: A })], files: [at('a')] }).result, 'pass');
  assert.equal(everyTestOnce({ listed: twice, reports: [ran({ [at('a')]: [...A, '3:a-1'] }), ran({ [at('a')]: ['3:a-1'] })], files: [at('a')] }).result, 'fail (a.spec.ts ran 4 of 4: missing :4, repeated :3)');
});

test('every test once: a test the shards left out turns the whole run red, though every check passed', () => {
  // The serial block's two tests are cut off: Playwright ran 2 of m's 4 and reported no failure.
  const l = lanes({ specs: [at('m'), at('a')], count: 2, seconds: { [`${at('m')}:6`]: 120, [`${at('m')}:13`]: 80, [at('a')]: 20 }, sourceOf: () => SPLIT });
  const browser = [...l.values()].flat().filter((c) => c.files);
  assert.equal(browser.length, 2);
  const left = { ...tally(REPORT, 'packages/e2e/tests/'), tests: { [at('m')]: LOOKS }, serial: [] };
  const steps = [...l.values()].flat().map((c) => ({ name: c.name, result: 'pass', seconds: 1 }));
  const guard = everyTestOnce({ listed: LISTED, reports: [left, ran({ [at('a')]: A })], files: [at('m'), at('a')] });
  assert.equal(guard.result, 'fail (m.spec.ts ran 2 of 4: missing :12 :13)');
  assert.equal(verdictOf([...steps, guard], { e2e: true }), 'fail');
  assert.equal(verdictOf(steps, { e2e: true }), 'pass', 'without the guard the same run would have been green');
});

test('every test once: in a file the plan cut, a test that skipped itself as it ran is red; whole, or marked skip in the source, it is not', () => {
  const plan = (count) => {
    const l = lanes({ specs: [at('m'), at('a')], count, seconds: { [`${at('m')}:6`]: 120, [`${at('m')}:13`]: 80, [at('a')]: 20 }, sourceOf: (f) => (f === at('m') ? SPLIT : null) });
    return { list: l.get('list')[0], browser: [...l.values()].flat().filter((c) => c.files) };
  };
  const old = { [at('m')]: 200, [`${at('m')}:6`]: 120, [`${at('m')}:13`]: 80, [at('a')]: 20 };
  // m cut in two: `two` (line 13) found what it needed missing and skipped itself; its shard passed.
  const cut = plan(2);
  assert.deepEqual(cut.browser.map((c) => c.cut), [[at('m')], [at('m')]]);
  const looks = { check: cut.browser[0], result: 'pass', tally: ran({ [at('m')]: LOOKS }) };
  const uses = (skipped, listed = LISTED) => afterShards({ whole: true, turn: true, old, reports: [
    { check: cut.list, result: 'pass', tally: listed }, looks,
    { check: cut.browser[1], result: 'pass', tally: { ...ran({ [at('m')]: USES, [at('a')]: A }, [`${at('m')}:10`]), skipped } },
  ] });
  const red = uses({ [at('m')]: ['13:m-4'] });
  assert.equal(red.guard.result, 'fail (m.spec.ts ran 4 of 4: skipped as it ran :13)');
  assert.equal(red.next[at('m')], 200, 'm keeps last time\'s seconds');
  assert.equal(verdictOf([{ name: 'e2e', result: 'pass', seconds: 1 }, red.guard], { e2e: true }), 'fail');
  // Marked skip in the source (the list says so), or a skip in a file that was not cut: as Playwright reports it.
  assert.equal(uses({ [at('m')]: ['13:m-4'] }, { ...LISTED, skipped: { [at('m')]: ['13:m-4'] } }).guard.result, 'pass');
  assert.equal(uses({ [at('a')]: ['3:a-1'] }).guard.result, 'pass');
  // m whole in one shard: its blocks ran after one another, so a skip is the test's own.
  const whole = plan(1);
  assert.deepEqual(whole.browser.map((c) => c.cut), [[]]);
  assert.equal(afterShards({ whole: true, old, reports: [{ check: whole.list, result: 'pass', tally: LISTED },
    { check: whole.browser[0], result: 'pass', tally: { ...ran({ [at('m')]: M, [at('a')]: A }, [`${at('m')}:10`]), skipped: { [at('m')]: ['13:m-4'] } } }] }).guard.result, 'pass');
});

test('timings: a file that ran replaces its old seconds, by test line and in all; one a failed shard ran keeps last time\'s', () => {
  const old = { [at('m')]: 200, [`${at('m')}:6`]: 50, [`${at('m')}:99`]: 7, [at('a')]: 30, [`${at('a')}:3`]: 30, [at('z')]: 9 };
  const runs = [
    { check: { files: [at('m')] }, result: 'pass', tally: { seconds: { [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 40.5 } } },
    { check: { files: [at('m')] }, result: 'pass', tally: { seconds: { [`${at('m')}:13`]: 39.5 } } },
    { check: { files: [at('a')] }, result: 'fail', tally: { seconds: { [`${at('a')}:3`]: 1 } } },
  ];
  assert.deepEqual(timingsAfter(old, runs), { [at('m')]: 200, [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 40.5, [`${at('m')}:13`]: 39.5, [at('a')]: 30, [`${at('a')}:3`]: 30, [at('z')]: 9 });
  // m cut in two, one half failed (or gave no report): neither half's seconds are taken.
  assert.deepEqual(timingsAfter(old, [runs[0], { check: { files: [at('m')] }, result: 'pass', tally: null }]), old);
  assert.deepEqual(timingsAfter(old, [runs[0], { ...runs[1], result: 'fail' }]), old);
  // Both halves passed, but the guard flagged m (a block in both shards would count twice): m keeps last time's.
  assert.deepEqual(timingsAfter(old, runs.slice(0, 2), [at('m')]), old);
  assert.deepEqual(timingsAfter(old, runs.slice(0, 2), [at('a')]), timingsAfter(old, runs.slice(0, 2)), 'only the file it flagged');
});

test('after the shards: the guard is judged against the list lane first, and a file it flagged keeps last time\'s seconds', () => {
  const name = 'e2e: every test ran, once';
  const list = { check: { list: true }, result: 'pass', tally: LISTED };
  const shard = (tests, seconds) => ({ check: { files: Object.keys(tests) }, result: 'pass', tally: { tests, seconds, serial: [] } });
  const old = { [at('m')]: 200, [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 80, [at('a')]: 30, [`${at('a')}:3`]: 30 };
  const looks = shard({ [at('m')]: LOOKS }, { [`${at('m')}:6`]: 100 });
  const rest = shard({ [at('m')]: USES, [at('a')]: A }, { [`${at('m')}:12`]: 70, [`${at('a')}:3`]: 5 });
  // Clean: the step (as recorded, nothing else in it) passes, and every file's seconds are this run's. The list may come last.
  assert.deepEqual(afterShards({ reports: [looks, rest, list], old, whole: true, turn: true }), {
    guard: { name, result: 'pass', seconds: 0 }, next: { [at('m')]: 170, [`${at('m')}:6`]: 100, [`${at('m')}:12`]: 70, [at('a')]: 5, [`${at('a')}:3`]: 5 } });
  // m's first block in both shards and its second in none: both shards pass, the guard does not, and m's seconds stay.
  const both = shard({ [at('m')]: LOOKS, [at('a')]: A }, { [`${at('m')}:6`]: 100, [`${at('a')}:3`]: 5 });
  assert.deepEqual(afterShards({ reports: [list, looks, both], old, whole: true, turn: true }), {
    guard: { name, result: 'fail (m.spec.ts ran 4 of 4: missing :12 :13, repeated :6)', seconds: 0 }, next: { ...old, [at('a')]: 5, [`${at('a')}:3`]: 5 } });
  // The list lane gave nothing: the run is red, and no file's seconds are taken.
  assert.deepEqual(afterShards({ reports: [{ ...list, result: 'fail', tally: null }, looks, rest], old, whole: true, turn: true }).next, old);
  // One spec (--only): only what the plan ran counts; a full run answers for every file listed.
  const m = shard({ [at('m')]: M }, {});
  assert.equal(afterShards({ reports: [list, m], old, whole: false }).guard.result, 'pass');
  assert.equal(afterShards({ reports: [list, m], old, whole: true }).guard.result, 'fail (a.spec.ts ran 0 of 2: missing :3 :4)');
  // No shard ran (--quick, --only static): no step, and no seconds to write, not even the old ones back (a copy read while
  // the run with the turn wrote would undo its seconds), and so even with the turn.
  assert.deepEqual(afterShards({ reports: [list], old, whole: true, turn: true }), { guard: null, next: null });
});

test('after the shards: a run without the turn shared the CPU with the full run that has it, or yielded it, so its seconds say how busy the computer was and it writes none, not even last time\'s back; its guard is judged all the same', () => {
  const list = { check: { list: true }, result: 'pass', tally: LISTED };
  const shard = (tests, seconds) => ({ check: { files: Object.keys(tests) }, result: 'pass', tally: { tests, seconds, serial: [] } });
  const old = { [at('m')]: 200, [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 80, [at('a')]: 30, [`${at('a')}:3`]: 30 };
  const looks = shard({ [at('m')]: LOOKS }, { [`${at('m')}:6`]: 1000 });
  const rest = shard({ [at('m')]: USES, [at('a')]: A }, { [`${at('m')}:12`]: 700, [`${at('a')}:3`]: 50 });
  const beside = afterShards({ reports: [looks, rest, list], old, whole: true, turn: false });
  assert.deepEqual(beside, { guard: { name: 'e2e: every test ran, once', result: 'pass', seconds: 0 }, next: null }, 'a full run told not to wait, beside the one with the turn');
  assert.deepEqual(afterShards({ reports: [looks, rest, list], old, whole: true }), beside, 'without a word of its turn, a run writes nothing: the safe side');
  const mine = afterShards({ reports: [looks, rest, list], old, whole: true, turn: true }).next;
  assert.deepEqual(mine, timingsAfter(old, [looks, rest]), 'with the turn, the same reports are its seconds');
  assert.notDeepEqual(mine, old);
  // One spec (--only sessions) passing beside a full run: its slow seconds would make the next full run cut it, or give it a shard alone.
  assert.equal(afterShards({ reports: [list, shard({ [at('m')]: M }, { [`${at('m')}:6`]: 1000 })], old, whole: false, turn: false }).next, null);
});

test('run.mjs: the guard is a step of every run with a browser suite, judged before the seconds are written and before the verdict', () => {
  const src = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  assert.match(src, /\n  const reports = done\.flatMap\(\(d\) => d\.reports\);\n/, 'every lane\'s reports, the list lane\'s too');
  const call = src.indexOf('= afterShards({ reports, old: read() ?? seconds, whole: !o.only, turn: Boolean(mine) });');
  assert.ok(call > 0, 'the whole suite answers unless --only; a run without the turn (beside a full run, or partial and weighed low by cpuWeight) writes no seconds');
  assert.doesNotMatch(src, /everyTestOnce|timingsAfter/, 'only through afterShards');
  const write = src.indexOf('\n  if (next) fs.writeFileSync(timings, JSON.stringify(next, null, 1));\n');
  assert.equal(src.split('writeFileSync(timings').length, 2, 'the seconds are written there alone, and only when afterShards gives some: never last time\'s back');
  const push = src.indexOf('steps.push(guard);');
  assert.ok(call < write && call < push, 'the seconds written are those the guard has judged');
  assert.equal(src.split('steps.push(').length, 2, 'pushed once');
  const only = src.indexOf('const bad = steps.some(');
  const verdict = src.indexOf('verdictOf(steps, ');
  assert.ok(only > 0 && verdict > 0 && push < only && push < verdict, 'before one spec\'s answer and before the verdict');
});
