// Local CI's plan: every spec runs exactly once, a long one cut only between blocks that stand alone, and a run is known
// by its name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { frontMatter } from '../gates/agent-tooling.mjs';
import { again, ASKED, blocks, canRunAgain, lanes, runName, shards, specFiles, STAND_ALONE, startedAt } from './plan.mjs';
import { everyTestOnce } from './results.mjs';
import { at, SPLIT } from './split-spec.testkit.mjs';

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

test('U-11 AC-10: a whole run starts no journey, nor does --quick; --only journeys starts them, and nothing else', () => {
  const tracked = [at('a'), 'packages/e2e/src/journeys/journeys.spec.ts', 'packages/e2e/journeys.config.ts'], specs = specFiles(tracked);
  assert.deepEqual(specs, [at('a')]);
  for (const o of [{}, { e2e: false }, { only: 'a' }, { only: 'unit' }]) {
    const checks = [...lanes({ specs, count: 8, ...o }).values()].flat();
    assert.ok(checks.length && checks.every((c) => !/journeys/.test(`${c.lane} ${c.name} ${c.run} ${c.files}`)), JSON.stringify(o));
  }
  const { lane } = ASKED[0], asked = lanes({ specs, count: 8, only: lane });
  assert.deepEqual([lane, [...asked.keys()], asked.get(lane)], ['journeys', [lane], ASKED.filter((c) => c.lane === lane)]);
  // What the browser suite's command and ci-local.sh run instead reads one folder, and no journey is in it.
  const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  assert.match(read('packages/e2e/playwright.config.ts'), /^ {2}testDir: '\.\/tests',$/m);
  assert.doesNotMatch(read('tools/ci-local.sh'), /journeys/);
});

test('A-9 AC-1: only --only experiment plays the scripted scenarios five times, and nothing beside them; a whole run plays their spec once, as --only scenarios does', () => {
  const specs = specFiles([at('a'), at('scenarios'), 'packages/e2e/experiment.config.ts']);
  const checks = (o) => [...lanes({ specs, count: 8, ...o }).values()].flat();
  assert.deepEqual(checks({ only: 'experiment' }).map((c) => [c.lane, c.run, c.tells]), [['experiment', 'npm run experiment', '| ']]);
  for (const o of [{}, { e2e: false }, { only: 'scenarios' }, { only: 'journeys' }]) assert.ok(checks(o).length && checks(o).every((c) => !/experiment/.test(`${c.lane} ${c.run}`)), JSON.stringify(o));
  assert.equal(checks({}).filter((c) => c.files?.includes(at('scenarios'))).length, 1);
});

test('A-9: whoever opens a file that holds one of Lysica\'s rules or tools is told to run the experiment, by the rules that load for that file', () => {
  const root = new URL('../../', import.meta.url), rules = new URL('.claude/rules/', root);
  const told = fs.readdirSync(rules).map((f) => fs.readFileSync(new URL(f, rules), 'utf8')).filter((text) => text.includes('--only experiment'))
    .flatMap((text) => [...frontMatter(text).paths.matchAll(/"(.+)"/g)].map(([, glob]) => glob));
  // The rules that the six scenarios hold, her node's second look at what she types, and her tools.
  for (const f of ['hub/src/rules/arbitration.ts', 'hub/src/rules/asked.ts', 'hub/src/tasks/folders.ts', 'hub/src/api/sessions.ts', 'protocol/src/hers.ts', 'node/src/session/hers.ts', 'mcp/src/tools.ts']) {
    assert.ok(fs.existsSync(new URL(`packages/${f}`, root)), `${f} moved: name the file that holds the rule now`);
    assert.ok(told.some((glob) => path.matchesGlob(`packages/${f}`, glob)), `${f}: no file of .claude/rules that loads for it names --only experiment`);
  }
});

test('a run\'s name says when it began its checks; another tool\'s container is never taken for one', () => {
  assert.equal(startedAt(`${runName('abcdef0123', 1e12)}-e2e-1`), 1e12);
  assert.equal(startedAt(`refs/fleet-ci/${runName('abcdef0123', 1e12)}`), 1e12);
  assert.match(runName('abcdef0123', 1e12), /-abcdef$/, 'its own by the nonce');
  assert.equal(startedAt('fleet-ci-north-star-2'), null);
});

test('again: what was red runs again by its files, a whole check where no file is named, and a file the commit lacks is left out', () => {
  const steps = [{ name: 'gates', result: 'fail' }, { name: 'typecheck', result: 'pass' }, { name: 'unit tests', result: 'fail', files: ['packages/hub/src/x.test.ts', 'packages/hub/src/new.test.ts'] }, { name: 'tools tests', result: 'fail (time limit 600s)' },
    { name: 'web build (e2e-2)', result: 'pass' }, { name: 'e2e: a, b', result: 'fail', files: [at('b')] }, { name: 'e2e: c', result: 'fail (did not finish, container exit 137)', files: [at('c'), at('b')] }, { name: 'e2e: every test ran, once', result: 'fail (x)' }];
  const { checks, left } = again(steps, ['packages/hub/src/x.test.ts', at('a'), at('b'), at('c')]);
  assert.deepEqual(checks.map((c) => c.name), ['gates', 'unit tests', 'tools tests', 'web build', 'e2e: b, c']);
  assert.equal(checks[1].run, 'npm test -- --some=packages/hub/src/x.test.ts');
  assert.equal(checks[2].run, 'npm run test:tools', 'nobody knows which file hung');
  assert.match(checks[4].run, / playwright test --trace off --reporter=list,json tests\/b\.spec\.ts tests\/c\.spec\.ts$/);
  assert.deepEqual(left, ['e2e: every test ran, once']);
  assert.deepEqual(again(steps.slice(2, 3), []), { checks: [], left: [] }, 'red only in files this commit does not have: nothing to run, and nothing left over');
  assert.deepEqual([steps, steps.slice(2, 3), steps.slice(-1), steps.slice(1, 2), []].map(canRunAgain), [true, true, false, false, false], 'such files may be in a later commit; what no test ran, and what was green, never runs again');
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
  assert.ok(browser.every((c) => / E2E_SHOTS=off .* playwright test --trace off --reporter=list,json tests\//.test(c.run)), 'nothing is made that goes with the container unseen');
  assert.match(browser[0].run, / tests\/m\.spec\.ts:4$/);
  assert.match(browser[2].run, / tests\/m\.spec\.ts:10 tests\/b\.spec\.ts$/);
  assert.deepEqual(browser.map((c) => c.name), ['e2e: m:4', 'e2e: a, c', 'e2e: m:10, b']);
  assert.deepEqual(browser.map((c) => c.cut), [[at('m')], [], [at('m')]], 'which files each shard runs blocks of');
  assert.ok(!lanes({ specs: [at('a')], count: 8, e2e: false }).has('list'), 'no browser suite, no list');
});

test('the word by which the shards ask for no review pictures is the one the browser tests read', async (t) => {
  const shard = lanes({ specs: [at('a')], count: 1, seconds: {} }).get('e2e-1').find((c) => c.report).run;
  const [, name, value] = /(\w+SHOTS)=(\S+) /.exec(shard);
  const { picture } = await import('../../packages/e2e/src/ui.ts');
  let taken = 0;
  const page = { screenshot: async () => { taken++; } };
  const was = process.env[name];
  t.after(() => { if (was === undefined) delete process.env[name]; else process.env[name] = was; });
  process.env[name] = value;
  await picture(page, 'a.png');
  assert.equal(taken, 0);
  // Without it one is taken: outside a browser test it gets as far as asking Playwright where to put it.
  delete process.env[name];
  await assert.rejects(picture(page, 'a.png'), /test\.info\(\) can only be called while test is running/);
});
