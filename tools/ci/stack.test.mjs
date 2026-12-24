// One full run for a stack of branches (stack.mjs), on a made-up repository with an origin of its own and a stand-in for
// Docker (docker.testkit.mjs): what goes on the stack, that a red found early costs no full run, which branch brought a
// red, and that a push is only ever printed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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

test('a green run by a branch\'s own runner never stands for main\'s: one that no longer runs the unit tests cannot pass itself, before the stack or after main\'s was red', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    const plan = r.g('show', 'main:tools/ci/plan.mjs').replace(/^ {2}\{ lane: 'unit'.*\n/m, '');
    assert.doesNotMatch(plan, /'npm test'/);
    /** A full run in the branch's own checkout, with its own runner, as `bash tools/ci-local.sh` makes it there. */
    const own = async (name) => { r.g('checkout', '-q', name); const x = await r.run(path.join(r.dir, 'tools/ci/run.mjs'), []); r.g('checkout', '-q', 'main'); return x; };
    const at = await r.branch('drops', [{ 'tools/ci/plan.mjs': plan, 'red/x': 'packages/hub/src/x.test.ts' }], { quick: false });
    for (const main of [1, 2]) {
      assert.equal((await own('drops')).code, 0);
      assert.equal(r.record(at).verdict, 'pass', 'its own runner sees nothing wrong');
      const { code, out } = await r.stack(['drops']);
      assert.equal(code, 1, out);
      assert.match(out, /^stack: these files have a green run, but not by main's runner, which runs them now$/m);
      assert.match(out, /^stack: the stack is red in packages\/hub\/src\/x\.test\.ts; /m);
      assert.equal(r.pushed(out), undefined);
      assert.equal(r.count('full'), 2 * main);
    }
  } finally { r.done(); }
});

test('a run that verified nothing is no red stack: it says so, offers no search, and leaves the worktree clean', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1' }]);
    const { code, out } = await r.stack(['one'], { STAND_IN_RUNNING: 'false' });
    assert.equal(code, 2, out);
    assert.match(out, /^local-ci: this run lost its turn/m);
    assert.match(out, /^stack: nothing was verified \(the lines above say why\): run the same command again$/m);
    assert.doesNotMatch(out, /is red|--search/);
    assert.equal(r.worktrees(), 1);
    // A runner that breaks ends as a red one does (1), and leaves no verdict.
    r.commit({ 'tools/ci/run.mjs': 'process.exit(1);\n' });
    r.g('push', '-q', 'origin', 'main');
    await r.branch('two', [{ two: '1' }]);
    const broken = await r.stack(['two']);
    assert.equal(broken.code, 2, broken.out);
    assert.doesNotMatch(broken.out, /is red|--search/);
    // Nor is an early check that verified nothing: no red, and no full run after it.
    r.commit({ 'tools/ci/run.mjs': "process.exit(process.argv.includes('static') ? 2 : 1);\n" });
    r.g('push', '-q', 'origin', 'main');
    await r.branch('three', [{ three: '1' }]);
    await r.branch('four', [{ four: '1' }]);
    const turns = () => r.docker().filter((l) => l.turn).length;
    const before = turns();
    const early = await r.stack(['three', 'four']);
    assert.equal(early.code, 2, early.out);
    assert.match(early.out, /^stack: nothing was verified /m);
    assert.doesNotMatch(early.out, /red before the full run/);
    assert.equal(turns(), before, 'and no turn taken for it');
  } finally { r.done(); }
});

test('files that were red in a full run before: it says when and where, before it runs them again and beside every green since', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1', 'red/x': `${A} once` }]);
    await r.branch('two', [{ two: '1' }]);
    const red = await r.stack(['one', 'two']);
    assert.equal(red.code, 1, red.out);
    assert.doesNotMatch(red.out, /these very files/);
    const again = await r.stack(['one', 'two']);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /^stack: these very files were red at \S+ in packages\/e2e\/tests\/a\.spec\.ts\. A second run can only hide that: node tools\/ci\/stack\.mjs --search [0-9a-f]{40} looks for the branch that brought it$/m);
    const beside = /^stack: but these very files were red at \S+ in packages\/e2e\/tests\/a\.spec\.ts, and nothing in them changed since: that is a race, .* or the computer/m;
    assert.match(again.out, beside);
    const third = await r.stack(['one', 'two']);
    assert.equal(r.count('full'), 2, 'its verdict stands');
    assert.match(third.out, beside);
    assert.doesNotMatch(third.out, /--search/, 'its last run is green: there is no red to search');
  } finally { r.done(); }
});

/** A repository, `own` the run of a stack's files by the runner they bring, as its answer asks before the push, and a `plan` whose types are red where the stack says so, and main's are not. */
function madeWithItsOwn() {
  const r = made();
  const own = async (tip) => { r.g('checkout', '-q', '--detach', tip); const x = await r.run(path.join(r.dir, 'tools/ci/run.mjs'), []); r.g('checkout', '-q', 'main'); return x; };
  const plan = r.g('show', 'main:tools/ci/plan.mjs').replace("run: 'npm run typecheck'", "run: 'npm run typecheck:mine'");
  assert.match(plan, /typecheck:mine/);
  return { ...r, own, plan };
}

test('files that were red by a branch\'s own runner, not main\'s: it says whose red it was, blames no race and offers no search', { skip: NO_STAND_IN }, async () => {
  const r = madeWithItsOwn();
  try {
    await r.branch('mine', [{ 'tools/ci/plan.mjs': r.plan, 'red/x': 'typecheck:mine' }]);
    await r.branch('two', [{ two: '1' }]);
    const green = await r.stack(['mine', 'two']);
    assert.equal(green.code, 0, green.out);
    assert.equal((await r.own(r.pushed(green.out))).code, 1);
    const { code, out } = await r.stack(['mine', 'two']);
    assert.equal(code, 0, out);
    assert.match(out, /^stack: these very files were red at \S+ in typecheck, by a runner that is not known to be main's: main's runs them now$/m);
    assert.match(out, /^stack: but these very files were red at \S+ in typecheck, by a runner that is not known to be main's: the fault may be in that runner\./m);
    assert.doesNotMatch(out, /a race|--search/);
  } finally { r.done(); }
});

test('files that were red by main\'s runner, and by a branch\'s own since: main\'s red is the one to explain, said before main\'s runner runs them again and beside its green', { skip: NO_STAND_IN }, async () => {
  const r = madeWithItsOwn();
  try {
    await r.branch('both', [{ 'tools/ci/plan.mjs': r.plan, 'red/x': `typecheck:mine\n${A} once` }]);
    await r.branch('two', [{ two: '1' }]);
    const first = await r.stack(['both', 'two']);
    assert.equal(first.code, 1, first.out);
    assert.equal((await r.own(/--search ([0-9a-f]{40})$/m.exec(first.out)[1])).code, 1);
    const both = await r.stack(['both', 'two']);
    assert.equal(both.code, 0, both.out);
    const told = /^stack: these very files were red at \S+ in packages\/e2e\/tests\/a\.spec\.ts\. Main's runner runs them again now, which can only hide that$/m.exec(both.out);
    assert.ok(told && told.index < both.out.indexOf('local-ci: '), `before it runs them:\n${both.out}`);
    assert.match(both.out, /^stack: but these very files were red at \S+ in packages\/e2e\/tests\/a\.spec\.ts, and nothing in them changed since: that is a race/m);
    assert.doesNotMatch(both.out, /--search/, 'the red on record is its own runner\'s');
  } finally { r.done(); }
});

test('a stack killed outright leaves its worktree: the next stack removes it, by its own path, once it is too old to be alive, and no other', { skip: NO_STAND_IN }, async () => {
  const r = made();
  const HOUR = 3_600_000;
  const left = (name) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), name)); r.g('worktree', 'add', '-q', '--detach', path.join(dir, 'stack'), 'main'); return dir; };
  const stackOf = (hours) => left(`fleet-ci-stack-${(Date.now() - hours * HOUR).toString(36)}-`);
  const dead = [stackOf(7), stackOf(100)];
  const kept = [stackOf(5), left('fleet-ci-other-'), left('fleet-ci-stack-')];
  try {
    fs.rmSync(dead[1], { recursive: true }); // its folder went already, its entry did not
    await r.stack(['nowhere']);
    assert.deepEqual([...dead, ...kept].map((d) => fs.existsSync(d)), [false, false, true, true, true]);
    assert.equal(r.worktrees(), 1 + kept.length);
  } finally { r.done(); for (const d of [...dead, ...kept]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('a fetch that another session\'s fetch gets in the way of is tried again', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    const theirs = await r.branch('theirs', [{ theirs: '1' }], { quick: false });
    await r.branch('one', [{ one: '1' }]);
    // The origin takes it by itself: git 2.56 hears of what is pushed to its origin by path, and this clone may not until it fetches.
    r.g('-C', r.origin, 'fetch', '-q', r.dir, 'theirs:main');
    assert.notEqual(r.g('rev-parse', 'origin/main').trim(), theirs, 'this clone knows already: its fetch would meet nothing');
    const seen = path.join(r.dir, '.git', 'refused');
    fs.writeFileSync(seen, '');
    fs.mkdirSync(path.join(r.dir, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, '.git', 'hooks', 'reference-transaction'), `#!/bin/sh\n[ "$1" = prepared ] || exit 0\ngrep -q refs/remotes/origin/main || exit 0\n[ "$(wc -l < '${seen}')" -ge 2 ] && exit 0\necho no >> '${seen}'\nexit 1\n`, { mode: 0o755 });
    const { code, out } = await r.stack(['one']);
    assert.equal(fs.readFileSync(seen, 'utf8'), 'no\nno\n');
    assert.equal(code, 0, out);
    assert.equal(r.g('rev-parse', `${r.pushed(out)}^`).trim(), theirs);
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
    assert.match(s.out, /^stack: unsteady: it is red on none of them this time\. /m);
    assert.deepEqual([s.last.verdict, s.last.red.map((x) => x.files)], ['unsteady', [['packages/e2e/tests/a.spec.ts']]]);
    assert.deepEqual([r.count('full'), r.count('again')], [1, 2]);
    assert.equal((await r.stack(['--search', 'origin/main'])).code, 2, 'a commit with no red run has nothing to search');
  } finally { r.done(); }
});

test('a red that nothing can run again (a browser test that ran nowhere) is named in every answer of the search, which then is not the whole answer', { skip: NO_STAND_IN }, async () => {
  const r = made();
  try {
    await r.branch('one', [{ one: '1', 'red/x': `${A} once` }]);
    await r.branch('two', [{ two: '1', 'red/y': 'tests/b.spec.ts gone' }]);
    await r.branch('three', [{ three: '1', 'red/z': A }]);
    const guard = /^stack: not searched, since nothing can run it again alone, and it is still red: e2e: every test ran, once: fail \(b\.spec\.ts ran 0 of 1: missing :3\)\. /m;
    const s = await searched(r, ['one', 'two']);
    assert.match(s.red, /^stack: the stack is red in packages\/e2e\/tests\/a\.spec\.ts, e2e: every test ran, once; /m);
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /^stack: unsteady, in what could run again: it is red on none of them this time\. /m);
    assert.match(s.out, guard);
    assert.deepEqual([s.last.verdict, s.last.left], ['unsteady', ['e2e: every test ran, once']]);
    const named = await searched(r, ['two', 'three']);
    assert.equal(named.code, 1, named.out);
    assert.match(named.out, /^stack: it came with [0-9a-f]{7} «three does 1»/m);
    assert.match(named.out, guard);
    // What was red is in a file main does not have yet: there it is green, and the search goes on.
    await r.branch('new', [{ 'packages/e2e/tests/new.spec.ts': '', 'red/n': 'tests/new.spec.ts' }]);
    const fresh = await searched(r, ['two', 'new']);
    assert.equal(fresh.code, 1, fresh.out);
    assert.match(fresh.out, /^stack: green main /m);
    assert.match(fresh.out, /^stack: it came with [0-9a-f]{7} «new does 1»/m);
    assert.match(fresh.out, guard);
    // By hand, the runner says it too.
    const again = await r.run('run.mjs', [named.tip, '--again', named.tip]);
    assert.match(again.out, /^local-ci: not run again, since nothing can run it alone: e2e: every test ran, once$/m);
    // With nothing else red there is nothing to run: said at once, for no turn.
    const turns = () => r.docker().filter((l) => l.turn).length;
    const only = await r.stack(['two']);
    const before = turns();
    const none = await r.stack(['--search', /--search ([0-9a-f]{40})$/m.exec(only.out)[1]]);
    assert.equal(none.code, 2, none.out);
    assert.match(none.out, /^stack: nothing of what was red can run again alone: e2e: every test ran, once: fail /m);
    assert.equal(turns(), before);
  } finally { r.done(); }
});
});
