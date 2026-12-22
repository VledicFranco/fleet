// Local CI's plan: every spec runs exactly once, a long one cut only between blocks that stand alone, a test the shards
// dropped or ran twice turns the run red, and a lane that dies, hangs or is cut short is a failure, not silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterShards, blocks, everyTestOnce, laneResults, laneScript, lanes, reportOf, runName, shards, specFiles, STAND_ALONE, startedAt, TALLY, tally, timingsAfter, verdictOf } from './plan.mjs';

const at = (n) => `packages/e2e/tests/${n}.spec.ts`;
/** A spec shaped like mission.spec.ts: one fleet for the file, the line that lets it be cut, a block that only looks, a serial one. */
const SPLIT = [
  "import { test } from '@playwright/test';", //               1
  'test.beforeAll(async () => {});', //                        2
  '// local-ci: its top-level blocks stand alone', //          3
  "test.describe('looks', () => {", //                         4
  '  for (const s of SIZES) {', //                             5
  '    test(`${s}`, async () => {});', //                      6
  '  }', //                                                    7
  '});', //                                                    8
  '', //                                                       9
  "test.describe('uses', () => {", //                          10
  "  test.describe.configure({ mode: 'serial' });", //         11
  "  test('one', async () => {});", //                         12
  "  test('two', async () => {});", //                         13
  '});', //                                                    14
  '',
].join('\n');
const insert = (line, text) => { const l = SPLIT.split('\n'); l.splice(line - 1, 0, text); return l.join('\n'); };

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

test('blocks: a spec is cut only between top-level describe blocks, and is whole when anything at its top level would hold it', () => {
  assert.deepEqual(blocks(SPLIT), [{ line: 4, end: 8 }, { line: 10, end: 14 }]);
  assert.deepEqual(blocks(SPLIT.replaceAll('\n', '\r\n')), [{ line: 4, end: 8 }, { line: 10, end: 14 }], 'CRLF');
  assert.deepEqual(blocks(SPLIT.replace("test.describe('uses'", "test.describe.serial('uses'")), [{ line: 4, end: 8 }, { line: 10, end: 14 }], 'a serial block is one block');
  assert.equal(blocks(insert(3, "test.describe.configure({ mode: 'serial' });")), null, 'serial for the whole file');
  assert.equal(blocks(insert(3, 'test.describe.configure({ retries: 1 });')), null, 'anything configured for the whole file');
  assert.equal(blocks(insert(15, "test('after them', async () => {});")), null, 'a test outside the blocks');
  assert.equal(blocks(insert(3, "test.only('first', async () => {});")), null, 'a test outside the blocks, however it is marked');
  assert.equal(blocks(insert(3, 'for (const x of [1, 2]) {\n  test(`x${x}`, async () => {});\n}')), null, 'tests made in a loop at the top level');
  assert.equal(blocks(SPLIT.split('\n').slice(0, 9).join('\n')), null, 'one block: nothing to cut');
  assert.equal(blocks(SPLIT.split('\n').slice(0, 12).join('\n')), null, 'a block that never ends');
  assert.equal(blocks(null), null, 'no source');
});

test('blocks: only a spec that says its blocks stand alone is cut, and a test outside them keeps it whole however its title is written', () => {
  assert.equal(STAND_ALONE, '// local-ci: its top-level blocks stand alone', 'the line SPLIT and mission.spec.ts carry');
  assert.equal(blocks(SPLIT.replace(STAND_ALONE, '')), null, 'without the line: whole, whatever its shape');
  assert.equal(blocks(SPLIT.replace(STAND_ALONE, `  ${STAND_ALONE}`)), null, 'not at its top level');
  assert.equal(blocks(SPLIT.replace(STAND_ALONE, '// its top-level blocks stand alone')), null, 'in other words');
  assert.equal(blocks(insert(15, 'test(title, async () => {});')), null, 'a title in a variable');
  assert.equal(blocks(insert(15, "test(\n  'its title on the next line',\n  async () => {},\n);")), null, 'a title on the next line');
  assert.equal(blocks(insert(15, 'test.setTimeout(5_000);')), null, 'any other call at the top level');
  for (const hook of ['test.afterAll(async () => {});', 'test.beforeEach(async () => {});', 'test.afterEach(async () => {});', 'test.use({ viewport: null });']) {
    assert.deepEqual(blocks(insert(3, hook)), [{ line: 5, end: 9 }, { line: 11, end: 15 }], `${hook}: a hook, run before or after each block`);
  }
});

test('blocks: any line outside the blocks that names `test` keeps the file whole, but for the import, a hook and a comment', () => {
  // Tests made at the top level on one line, or under an alias of `test` the file makes itself.
  assert.equal(blocks(insert(15, 'for (const s of [1, 2]) test(`t${s}`, async () => {});')), null, 'a loop on one line');
  assert.equal(blocks(insert(15, '[1, 2].forEach((s) => test(`t${s}`, async () => {}));')), null, 'forEach');
  assert.equal(blocks(insert(3, 'const it = test;')), null, 'an alias');
  assert.equal(blocks(SPLIT.replace('import { test }', 'import { test as it }')), null, 'an alias at the import');
  assert.equal(blocks(insert(3, "test.beforeEach(async () => {}); test('after a hook', async () => {});")), null, 'a test on a hook\'s line');
  assert.equal(blocks(insert(15, "/* after them */ test('after a comment', async () => {});")), null, 'a test after a comment');
  // A test after the close of a comment over several lines: the `*` of `*/` began no comment, so the line is read whole
  // (ace6593d took the whole line for a comment, cut the file at 4 and 10, and no shard ran the test).
  assert.equal(blocks(insert(15, "*/ test('x', async () => {});")), null, 'a test after `*/` at column 0');
  assert.equal(blocks(insert(15, "/*\n * after them\n */ test('after a comment', async () => {});")), null, 'a test after the `*/` of a comment over lines');
  assert.equal(blocks(insert(3, 'test.beforeAll(async () => {\n  test.setTimeout(5_000);\n});')), null, 'a hook\'s body that uses it');
  // A block on one line, then a configure and a test at the top level and two blocks: read as still open, the block
  // took the lines up to the next `})` for its own and the configure and the test were cut off (f4b86dcc gave
  // [{ line: 4, end: 11 }, { line: 13, end: 17 }]).
  const oneLine = "test.describe('at once', () => { test('a1', async () => {}); });";
  assert.equal(blocks(insert(4, `${oneLine}\ntest.describe.configure({ mode: 'serial' });\ntest('after it', async () => {});`)), null, 'a block on one line, then a configure and a test');
  assert.equal(blocks(insert(4, oneLine)), null, 'a block on one line, whatever follows');
  assert.equal(blocks(`${SPLIT}${oneLine}\n`), null, 'a block on one line, last');
  // The import (with or without its semicolon), a hook, and comments that say "test" leave the blocks where they are.
  const cut = (shift) => [{ line: 4 + shift, end: 8 + shift }, { line: 10 + shift, end: 14 + shift }];
  assert.deepEqual(blocks(SPLIT.replace("'@playwright/test';", "'@playwright/test'")), cut(0), 'the import without its semicolon');
  assert.deepEqual(blocks(insert(3, '// a test in one block\n/**\n * never counts on a test in another\n */')), cut(4), 'comments');
  assert.deepEqual(blocks(insert(3, 'test.afterAll(async () => { await fleet?.stop(); });')), cut(1), 'a hook on one line, as mission.spec.ts has');
  // Another object's `.test` is not the name: a regular expression's in a helper, as mission.spec.ts's tooSmall has.
  assert.deepEqual(blocks(insert(3, "const marked = (s) => /^\\p{P}/u.test(s ?? '');")), cut(1), 'a regular expression\'s .test');
  assert.deepEqual(blocks(insert(3, 'const odd = (re, s) => re?.test(s);')), cut(1), 'a .test after ?.');
  // The name itself still keeps the file whole, whatever it is given.
  assert.equal(blocks(insert(3, 'const test = base.extend({});')), null, 'a `test` the file makes');
  assert.equal(blocks(insert(3, 'const ok = /x/.test(s) && test.info();')), null, 'the name beside another object\'s .test');
});

test('blocks: a block is read in one shape, `{` at the end of its first line and `})` at column 0 for its last; any other keeps the file whole', () => {
  // Its arguments over several lines: read as open from its first line, it took the next block for its own and the
  // target `<file>:<line>` would have run only the first (f4b86dcc gave [{ line: 4, end: 15 }, { line: 17, end: 21 }]).
  const over = "test.describe(\n  'over lines',\n  () => {\n    test('a1', async () => {});\n  },\n);\n";
  assert.equal(blocks(insert(4, over)), null, 'its arguments over several lines');
  assert.equal(blocks(SPLIT.replace("test.describe('uses', () => {", "test.describe('uses', () => { // the fleet")), null, 'anything after its `{`');
  // A line at column 0 inside a block: the reader no longer knows where the block ends.
  assert.equal(blocks(SPLIT.replace("  test('one', async () => {});", "test('one', async () => {});")), null, 'a line at column 0 inside it');
  assert.equal(blocks(SPLIT.replace('  }\n});\n\ntest', '  }\n}\n);\n\ntest')), null, 'closed other than by `})`');
  assert.equal(blocks(SPLIT.replace("  test('two', async () => {});\n});", "  test('two', async () => {});\n}); test('three', async () => {});")), null, 'a test on its last line');
  // What it reads: `})` with or without its semicolon, empty lines inside, spaces after the `{`.
  const cut = [{ line: 4, end: 8 }, { line: 10, end: 14 }];
  assert.deepEqual(blocks(SPLIT.replace("test.describe('looks', () => {", "test.describe('looks', () => {  ")), cut, 'spaces after the `{`');
  assert.deepEqual(blocks(SPLIT.replace('  }\n});', '  }\n})')), cut, 'without its semicolon');
  assert.deepEqual(blocks(SPLIT.replace("  test.describe.configure({ mode: 'serial' });", '')), cut, 'an empty line inside');
});

test('blocks: a test made under a name from another module is not seen, and the guard turns the run red for it', () => {
  // Read line by line, the planner cannot know that `it` is a test: it cuts, and no shard runs the test at line 16.
  const elsewhere = `${insert(2, "import { it } from '../src/fixtures';")}it('made under another name', async () => {});\n`;
  assert.deepEqual(blocks(elsewhere), [{ line: 5, end: 9 }, { line: 11, end: 15 }]);
  const listed = { tests: { [at('m')]: ['7:m-1', '7:m-2', '13:m-3', '14:m-4', '16:m-5'] }, seconds: {}, serial: [], skipped: {} };
  const shard = (tests) => ({ tests: { [at('m')]: tests }, seconds: {}, serial: [], skipped: {} });
  assert.equal(everyTestOnce({ listed, reports: [shard(['7:m-1', '7:m-2']), shard(['13:m-3', '14:m-4'])], files: [at('m')] }).result, 'fail (m.spec.ts ran 4 of 5: missing :16)');
});

test('mission.spec.ts says its two blocks stand alone, so a long run of it can be cut between them', () => {
  const src = fs.readFileSync(new URL('../../packages/e2e/tests/mission.spec.ts', import.meta.url), 'utf8');
  assert.equal(blocks(src)?.length, 2);
});

test('shards: a file longer than its share is cut into whole blocks, never inside one; the rest stay whole', () => {
  const files = [at('m'), at('a'), at('b'), at('c')];
  const sourceOf = (f) => (f === at('m') ? SPLIT : null);
  // m takes 200 s: 120 in its first block (the loop's tests share line 6), 80 in its serial one; the share is 380/3.
  const seconds = { [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 40, [`${at('m')}:13`]: 40, [at('a')]: 100, [at('b')]: 60, [at('c')]: 20 };
  const s = shards(files, 3, seconds, sourceOf);
  assert.deepEqual(s, [[`${at('m')}:4`], [at('a'), at('c')], [`${at('m')}:10`, at('b')]]);
  assert.ok(!s.flat().includes(at('m')), 'never the whole file and a block of it');
  // Without blocks it may cut (a file serial at the top), the file stays whole.
  assert.deepEqual(shards(files, 3, seconds, (f) => (f === at('m') ? insert(3, "test.describe.configure({ mode: 'serial' });") : null))[0], [at('m')]);
  // So it does when it does not say its blocks stand alone.
  assert.deepEqual(shards(files, 3, seconds, (f) => (f === at('m') ? SPLIT.replace(STAND_ALONE, '') : null))[0], [at('m')]);
  // No file is longer than one shard's share of one: nothing is cut.
  assert.deepEqual(shards(files, 1, seconds, sourceOf), [[at('m'), at('a'), at('b'), at('c')]]);
  // A file within its share keeps its blocks together.
  assert.ok(shards(files, 2, { ...seconds, [at('a')]: 300 }, sourceOf).flat().includes(at('m')));
  // Timed only by file (before tests were timed one by one): each block counts as its share of the file.
  assert.deepEqual(shards(files, 3, { [at('m')]: 200, [at('a')]: 100, [at('b')]: 60, [at('c')]: 20 }, sourceOf).flat().filter((t) => t.startsWith(at('m'))).sort(), [`${at('m')}:10`, `${at('m')}:4`]);
  // Blocks small enough to share a piece do: the file pays its beforeAll once more, not once per block.
  const three = `${SPLIT}${["test.describe('more', () => {", "  test('three', async () => {});", '});', ''].join('\n')}`;
  const pieces = shards([at('m'), at('a')], 2, { [`${at('m')}:6`]: 100, [`${at('m')}:12`]: 10, [`${at('m')}:16`]: 10, [at('a')]: 20 }, () => three);
  assert.deepEqual(pieces, [[`${at('m')}:4`], [at('a'), `${at('m')}:10`, `${at('m')}:15`]]);
});

test('shards: a file weighs its own total, and its lines only share it among its blocks: a runner on older code writes the total alone', () => {
  const files = [at('m'), at('a'), at('b'), at('c')];
  const sourceOf = (f) => (f === at('m') ? SPLIT : null);
  const rest = { [at('a')]: 100, [at('b')]: 60, [at('c')]: 20 };
  // m's lines are from an earlier run and add up to 100 s; a runner on older code ran m since and wrote 300 s, its total
  // alone. m:4 weighs 180 s and m:10 120 s against a share of 160 s: m:4 has a shard to itself (f4b86dcc weighed m by
  // its old lines, and put c with m:4: [[a], [b, m:10], [m:4, c]]).
  const stale = { [`${at('m')}:6`]: 60, [`${at('m')}:12`]: 20, [`${at('m')}:13`]: 20, [at('m')]: 300, ...rest };
  assert.deepEqual(shards(files, 3, stale, sourceOf), [[`${at('m')}:4`], [`${at('m')}:10`, at('c')], [at('a'), at('b')]]);
  // Its total and its lines agree, as this runner writes them: the same plan as by its lines alone.
  const lines = { [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 40, [`${at('m')}:13`]: 40, ...rest };
  assert.deepEqual(shards(files, 3, { ...lines, [at('m')]: 200 }, sourceOf), shards(files, 3, lines, sourceOf));
  assert.deepEqual(shards(files, 3, lines, sourceOf), [[`${at('m')}:4`], [at('a'), at('c')], [`${at('m')}:10`, at('b')]]);
  // Lines that add up to nothing (every test skipped): its total, shared evenly between its blocks.
  const none = { [`${at('m')}:6`]: 0, [`${at('m')}:12`]: 0, [at('m')]: 200, ...rest };
  assert.deepEqual(shards(files, 3, none, sourceOf).flat().filter((t) => t.startsWith(at('m'))).sort(), [`${at('m')}:10`, `${at('m')}:4`]);
});

test('shards: lines another version of the file wrote (its tests moved since, or another worktree\'s copy) are not read: its total is shared evenly, never one block at UNTIMED', () => {
  const files = [at('m'), at('a'), at('b'), at('c')];
  const sourceOf = (f) => (f === at('m') ? SPLIT : null);
  const rest = { [at('a')]: 100, [at('b')]: 60, [at('c')]: 20 };
  // The plan for m timed in all, 200 s: its two blocks at 100 s each against a share of about 127 s, so it is cut.
  const byTotal = shards(files, 3, { [at('m')]: 200, ...rest }, sourceOf);
  assert.deepEqual(byTotal.flat().filter((t) => t.startsWith(at('m'))).sort(), [`${at('m')}:10`, `${at('m')}:4`]);
  // SPLIT's lines (6: 120 s; 12, 13: 40 s each) saved n lines away from where its tests are now. With -3 they are 3, 9
  // and 10: the first block holds none, and read as they were it weighed UNTIMED, the second 40 s, and the two fit one
  // shard, so m was not cut. With -4 (mission.spec.ts's case: 84 and 151 against blocks at 86 and 152) and +2, a line
  // falls in no block.
  for (const n of [-4, -3, 2, 3]) {
    const moved = { [`${at('m')}:${6 + n}`]: 120, [`${at('m')}:${12 + n}`]: 40, [`${at('m')}:${13 + n}`]: 40 };
    assert.deepEqual(shards(files, 3, { ...moved, [at('m')]: 200, ...rest }, sourceOf), byTotal, `${n} lines away, with its total`);
    assert.deepEqual(shards(files, 3, { ...moved, ...rest }, sourceOf), byTotal, `${n} lines away, its lines alone`);
  }
  // Every block holds a line, but one line is in no block: another version's too.
  const extra = { [`${at('m')}:6`]: 100, [`${at('m')}:12`]: 40, [`${at('m')}:13`]: 40, [`${at('m')}:9`]: 20 };
  assert.deepEqual(shards(files, 3, { ...extra, [at('m')]: 200, ...rest }, sourceOf), byTotal, 'a line between the blocks');
  // Every line in a block, but one block holds none (it is new since): another version's as well.
  const added = { [`${at('m')}:12`]: 40, [`${at('m')}:13`]: 40, [at('m')]: 200, ...rest };
  assert.deepEqual(shards(files, 3, added, sourceOf), byTotal, 'a block with no line of its own');
  // Lines that fit (each in a block, every block with one) are still read: 120 s against 80 s.
  const fit = { [`${at('m')}:6`]: 120, [`${at('m')}:12`]: 40, [`${at('m')}:13`]: 40, [at('m')]: 200, ...rest };
  assert.deepEqual(shards(files, 3, fit, sourceOf), [[`${at('m')}:4`], [at('a'), at('c')], [`${at('m')}:10`, at('b')]]);
  assert.notDeepEqual(shards(files, 3, fit, sourceOf), byTotal, 'and they change the plan');
});

test('lanes: the browser suite brings the list of its tests, and each shard its report and its spec files', () => {
  const l = lanes({ specs: [at('m'), at('a'), at('b'), at('c')], count: 3, seconds: { [`${at('m')}:6`]: 120, [`${at('m')}:13`]: 80, [at('a')]: 100, [at('b')]: 60, [at('c')]: 20 }, sourceOf: (f) => (f === at('m') ? SPLIT : null) });
  assert.deepEqual(l.get('list').map((c) => [c.list, c.report]), [[true, '/tmp/list.json']]);
  assert.match(l.get('list')[0].run, /playwright test --list --reporter=json$/);
  const browser = [...l].filter(([n]) => n.startsWith('e2e-')).map(([, c]) => c.find((x) => x.report));
  assert.deepEqual(browser.map((c) => c.files), [[at('m')], [at('a'), at('c')], [at('m'), at('b')]]);
  assert.match(browser[0].run, / tests\/m\.spec\.ts:4$/);
  assert.match(browser[2].run, / tests\/m\.spec\.ts:10 tests\/b\.spec\.ts$/);
  assert.deepEqual(browser.map((c) => c.name), ['e2e: m:4', 'e2e: a, c', 'e2e: m:10, b']);
  assert.deepEqual(browser.map((c) => c.cut), [[at('m')], [], [at('m')]], 'which files each shard runs blocks of');
  assert.ok(!lanes({ specs: [at('a')], count: 8, e2e: false }).has('list'), 'no browser suite, no list');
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
    tests: { [at('m')]: ['6:m-1', '6:m-2', '12:m-3', '13:m-4'] }, seconds: { [`${at('m')}:6`]: 2, [`${at('m')}:12`]: 2.25, [`${at('m')}:13`]: 0 }, serial: [`${at('m')}:10`], skipped: {},
  });
  assert.deepEqual(tally({}, 'x/'), { tests: {}, seconds: {}, serial: [], skipped: {} });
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
  assert.match(script, /@@n1 report 1 %s\\n' "\$\(node -e '.*' '\/tmp\/e2e\.json' <\/dev\/null 2>\/dev\/null\)"$/s);
  const t = tally(REPORT, 'packages/e2e/tests/');
  assert.deepEqual(reportOf(`@@n1 end 1 0 9\n@@n1 report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), t);
  assert.equal(reportOf(`@@n1 report 1 ${JSON.stringify(t)}\n@@n1 report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), null, 'printed twice');
  assert.equal(reportOf(`@@other report 1 ${JSON.stringify(t)}\n`, 1, 'n1'), null, 'not under this nonce');
  assert.equal(reportOf('@@n1 report 1 {"tests":\n', 1, 'n1'), null, 'cut short');
  assert.equal(reportOf('@@n1 report 1 null\n', 1, 'n1'), null, 'no report');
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
