// One full run for a stack of branches (stack.mjs), on a made-up repository with an origin of its own and a stand-in for
// Docker (docker.testkit.mjs): what goes on the stack, that a red found early costs no full run, which branch brought a
// red, and that a push is only ever printed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dockerRepo, NO_STAND_IN } from './docker.testkit.mjs';
import { guilty } from './stack.mjs';

const A = 'tests/a.spec.ts';

test('who brought the red: the first prefix from which every later one is red; main, when it is red alone; nobody, when the answers do not hold together', () => {
  assert.deepEqual(guilty([false, false, true, true]), { at: 2 });
  assert.deepEqual(guilty([false, true]), { at: 1 });
  assert.deepEqual(guilty([false, false, false, true]), { at: 3 }, 'the last, or it together with one before it');
  assert.deepEqual(guilty([true, true, true]), { at: 0 });
  assert.deepEqual(guilty([true, false, true]), { at: 0 }, 'main is not green: no branch is to blame');
  assert.equal(guilty([false, false, false]).at, null);
  assert.equal(guilty([false, true, false, true]).at, null, 'red, then green with more on top');
});

/** A made-up repository whose main is at an origin of its own, and what a stack run does there. */
function made(red) {
  const r = dockerRepo(red);
  const origin = path.join(r.dir, '.git', 'origin.git');
  r.g('clone', '-q', '--bare', r.dir, origin);
  r.g('remote', 'add', 'origin', origin);
  r.g('fetch', '-q', 'origin');
  const count = (kind) => r.runs().filter((x) => x.kind === kind).length;
  return { ...r, origin, count,
    /** A branch from `from` with one commit per entry of `commits`, and a green quick run unless told. */
    async branch(name, commits, { from = 'origin/main', quick = true } = {}) {
      r.g('checkout', '-q', '-b', name, from);
      const at = commits.map((files, i) => r.commit(files, `${name} does ${i + 1}`)).at(-1);
      r.g('checkout', '-q', 'main');
      if (quick) await r.run('run.mjs', [at, '--quick']);
      return at;
    },
    stack: (args, env) => r.run('stack.mjs', args, env),
    /** The commit the push line names. */
    pushed: (out) => /--status ([0-9a-f]{40}) && git push origin \1:refs\/heads\/main$/m.exec(out)?.[1],
    subjects: (tip) => r.g('log', '--format=%s', `origin/main..${tip}`).trim().split('\n').reverse(),
    worktrees: () => r.g('worktree', 'list').trim().split('\n').length };
}

/** Stacks `names`, expects red, and searches the red tip. */
async function searched(r, names) {
  const red = await r.stack(names);
  assert.equal(red.code, 1, red.out);
  assert.equal(r.pushed(red.out), undefined, 'nothing to push');
  const tip = /--search ([0-9a-f]{40})$/m.exec(red.out)?.[1];
  assert.ok(tip, red.out);
  const found = await r.stack(['--search', tip]);
  return { ...found, tip, red: red.out, last: r.runs().at(-1) };
}

// Side by side, each in a repository of its own: they mostly wait for the processes they start.
describe('stack.mjs', { concurrency: 4 }, () => {
test('several finished branches go on main as one commit each, run once in full, and end with the push to make; none is made', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1' }]);
    await r.branch('two', [{ two: '1' }, { two: '2', more: '1' }]);
    fs.writeFileSync(path.join(r.dir, '.git', 'two.txt'), 'You see two things at once\n\nWhy, and what was run.\n');
    const main = r.g('rev-parse', 'origin/main').trim();
    const { code, out } = await r.stack(['one', 'two=.git/two.txt']);
    assert.equal(code, 0, out);
    const tip = r.pushed(out);
    assert.deepEqual(r.subjects(tip), ['one does 1', 'You see two things at once']);
    assert.equal(r.g('rev-list', '--merges', `origin/main..${tip}`), '');
    assert.equal(r.g('show', `${tip}:two`) + r.g('show', `${tip}:one`), '21');
    assert.equal(r.record(tip).verdict, 'pass');
    assert.deepEqual([r.count('full'), r.count('only static')], [1, 1]);
    assert.equal(r.g('rev-parse', `stack-${tip.slice(0, 7)}`).trim(), tip);
    assert.equal(r.g('--git-dir', r.origin, 'rev-parse', 'main').trim(), main, 'nothing was pushed');
    assert.equal(r.worktrees(), 1, 'and the worktree it was built in is gone');
    // The full run works under the stack's turn, at a full run's weight, and leaves its seconds; the turn is given back.
    const lanes = r.docker().filter((l) => l.sha === tip && l.lane === 'unit');
    assert.deepEqual(lanes.map((l) => [l.shares, l.label.startsWith('fleet-ci=fleet-ci-turn-')]), [[false, true]]);
    assert.equal(r.docker().filter((l) => l.turn).length, 1, 'one turn, the stack\'s');
    assert.ok(r.docker().some((l) => l.rm?.includes('turn-box')));
    // What the autonomous lane does on a red main takes the whole stack back.
    r.g('checkout', '-q', '--detach', tip);
    r.g('revert', '--no-edit', `${main}..${tip}`);
    assert.equal(r.g('rev-parse', 'HEAD^{tree}'), r.g('rev-parse', `${main}^{tree}`));
    // Asked again, the same stack has its verdict already.
    r.g('checkout', '-q', 'main');
    assert.equal((await r.stack(['one', 'two=.git/two.txt'])).code, 0);
    assert.equal(r.count('full'), 1);
  } finally { r.done(); }
});

test('nothing is stacked while a branch is not finished: no green quick run, or several commits and no message; every one is named', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('fine', [{ one: '1' }]);
    await r.branch('new', [{ two: '1' }], { quick: false });
    await r.branch('red', [{ 'red/x': 'packages/hub/src/x.test.ts' }]);
    await r.branch('long', [{ three: '1' }, { three: '2' }]);
    const { code, out } = await r.stack(['fine', 'new', 'red', 'long', 'nowhere']);
    assert.match((await r.stack(['fine=no-such-file'])).out, /^ {2}fine: there is no message in no-such-file$/m);
    assert.equal(code, 2, out);
    assert.match(out, /^ {2}new: its files have no run: node tools\/ci\/run\.mjs new --quick$/m);
    assert.match(out, /^ {2}red: its last run was red \(.+\): fix that first$/m);
    assert.match(out, /^ {2}long: 2 commits become one, so write its message .*: long=<file>$/m);
    assert.match(out, /^ {2}nowhere: no such branch$/m);
    assert.doesNotMatch(out, /fine/);
    assert.equal(r.count('full'), 0);
    assert.equal((await r.stack(['a', 'b', 'c', 'd', 'e', 'f'])).code, 2, 'six are too many');
  } finally { r.done(); }
});

test('a branch that conflicts, or adds nothing to those before it, is left out by name and the others go on', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ shared: 'one\n' }]);
    await r.branch('two', [{ shared: 'two\n' }]);
    await r.branch('three', [{ three: '1' }]);
    // The same change under another commit, as a stack made by hand has it.
    await r.branch('again', [{ shared: 'one\n' }]);
    const { code, out } = await r.stack(['one', 'two', 'again', 'three']);
    assert.equal(code, 0, out);
    assert.match(out, /^stack: left out two: it conflicts with main or one in shared$/m);
    assert.match(out, /^stack: left out again: main and the branches before it have all it changes$/m);
    assert.deepEqual(r.subjects(r.pushed(out)), ['one does 1', 'three does 1']);
  } finally { r.done(); }
});

test('early stop: branches that are red together in the gates or the types cost no full run and no turn', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1', 'red/x': 'npm run typecheck if one two' }]);
    await r.branch('two', [{ two: '1' }]);
    const { code, out } = await r.stack(['one', 'two']);
    assert.equal(code, 1, out);
    assert.match(out, /^stack: red before the full run, so there was none/m);
    assert.deepEqual([r.count('full'), r.docker().filter((l) => l.turn).length, r.pushed(out)], [0, 0, undefined]);
    assert.equal(r.worktrees(), 1);
  } finally { r.done(); }
});

test('main\'s own runner judges the stack: one that a branch changes, to pass without running anything, does not get to; and the command says what is left to do', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('runner', [{ 'tools/ci/run.mjs': 'process.exit(0);\n', 'package.json': '{"name":"x","private":true,"scripts":{"test":"true"}}\n' }]);
    await r.branch('one', [{ one: '1', 'red/x': A }]);
    const { code, out } = await r.stack(['runner', 'one']);
    assert.equal(code, 1, out);
    assert.match(out, /^stack: the stack is red in packages\/e2e\/tests\/a\.spec\.ts; /m);
    const alone = await r.stack(['runner']);
    assert.equal(alone.code, 0, alone.out);
    assert.match(alone.out, /^stack: it changes local CI itself \(tools\/ci\/run\.mjs, package\.json, its test scripts\), and main's runner judged it: before the push, run its own too/m);
  } finally { r.done(); }
});

test('main that moves while the stack waits for its turn: it is stacked again, on the new main, before the one full run', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1' }]);
    const theirs = await r.branch('theirs', [{ theirs: '1' }], { quick: false });
    const { code, out } = await r.stack(['one'], { STAND_IN_ON_TURN: `git push -q origin ${theirs}:refs/heads/main` });
    assert.equal(code, 0, out);
    assert.match(out, new RegExp(`^stack: main moved to ${theirs.slice(0, 7)} meanwhile: stacking again$`, 'm'));
    const tip = r.pushed(out);
    assert.equal(r.g('rev-parse', `${tip}^`).trim(), theirs);
    assert.deepEqual(r.runs().filter((x) => x.kind === 'full').map((x) => x.commit), [tip]);
  } finally { r.done(); }
});

test('a red stack: only what was red runs again, on main and with each branch added, under one turn; the branch in the middle that brought it is named', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1' }]);
    await r.branch('two', [{ two: '1', 'red/x': A }]);
    await r.branch('three', [{ three: '1' }]);
    const s = await searched(r, ['one', 'two', 'three']);
    assert.match(s.red, /^stack: the stack is red in packages\/e2e\/tests\/a\.spec\.ts; nothing to push\./m);
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /^stack: it came with [0-9a-f]{7} «two does 1», alone or together with one before it\. /m);
    assert.equal(s.last.kind, 'search');
    assert.equal(r.g('log', '-1', '--format=%s', s.last.verdict).trim(), 'two does 1');
    const lanes = r.docker().filter((l) => l.lane === 'again');
    assert.equal(lanes.length, 4);
    assert.ok(lanes.every((l) => !l.shares && / tests\/a\.spec\.ts/.test(l.script) && !/b\.spec|npm test/.test(l.script)), 'that file alone, at a full run\'s weight');
    assert.equal(r.docker().filter((l) => l.turn).length, 2, 'one turn for the stack, one for the search');
    assert.equal(r.record(s.tip).verdict, 'fail', 'its verdict stands');
  } finally { r.done(); }
});

test('a pair that is red only together names the second; a branch built on the guilty one is not blamed for it', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1', 'red/x': `${A} if one two` }]);
    await r.branch('two', [{ two: '1' }]);
    await r.branch('three', [{ three: '1' }], { from: 'two' });
    fs.writeFileSync(path.join(r.dir, '.git', 'three.txt'), 'three does 1\n');
    const s = await searched(r, ['one', 'two', 'three=.git/three.txt']);
    assert.match(s.out, /^stack: it came with [0-9a-f]{7} «two does 1», alone or together with one before it\. .*without what builds on it$/m);
  } finally { r.done(); }
});

test('main red without any of them: it says so and names no branch', { skip: NO_STAND_IN }, async () => {
  const r = made([A]);
  try {
    await r.branch('one', [{ one: '1' }]);
    const s = await searched(r, ['one']);
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /^stack: main is red without any of them$/m);
    assert.equal(s.last.verdict, 'main');
  } finally { r.done(); }
});

test('a red that does not come back is unsteady: nobody is named, nothing runs a third time, and the test is on record', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1', 'red/x': `${A} once` }]);
    const s = await searched(r, ['one']);
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /^stack: unsteady: nothing is red this time/m);
    assert.deepEqual([s.last.verdict, s.last.red.map((x) => x.files)], ['unsteady', [['packages/e2e/tests/a.spec.ts']]]);
    assert.deepEqual([r.count('full'), r.count('again')], [1, 2]);
    assert.equal((await r.stack(['--search', 'origin/main'])).code, 2, 'a commit with no red run has nothing to search');
  } finally { r.done(); }
});
});
