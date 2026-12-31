// What local CI runs, as data: the lanes, how the browser suite is split into shards, and what a run is called. Pure
// (plan.test.mjs). What a lane said and what the run makes of it: results.mjs.

/** One shell line per check; a lane is the checks that share a container, each with its own time limit in seconds. */
export const CHECKS = [
  { lane: 'static', name: 'gates: self-tests', limit: 120, run: 'node tools/gates/run-gates.mjs --selftest' },
  { lane: 'static', name: 'gates', limit: 300, run: 'node tools/gates/run-gates.mjs' },
  { lane: 'static', name: 'typecheck', limit: 600, run: 'npm run typecheck' },
  { lane: 'static', name: 'web build', limit: 300, run: 'npm run build:web' },
  // `report`: what tools/ci/tests.mjs says of the files it ran, handed on as it wrote it (`plain`).
  { lane: 'unit', name: 'unit tests', limit: 900, run: 'npm test', report: '/tmp/tests-report.json', plain: true },
  { lane: 'tools', name: 'tools tests', limit: 600, run: 'npm run test:tools', report: '/tmp/tests-report.json', plain: true },
];

/**
 * Run only when --only names their lane: no whole run and no --quick has them, so they cost local CI nothing. The owner's
 * journeys (packages/e2e/src/journeys/README.md), and the scripted scenarios five times (packages/e2e/src/scenarios/README.md; every
 * run plays their spec once). `tells`: how the lines begin that the run prints also when it is green.
 */
export const ASKED = [
  { lane: 'journeys', name: 'web build (journeys)', limit: 300, run: 'npm run build:web', quiet: true },
  { lane: 'journeys', name: 'the owner\'s journeys', limit: 3600, run: 'npm --workspace @fleet/e2e run journeys', tells: '| ' },
  { lane: 'experiment', name: 'the scripted scenarios, five times', limit: 900, run: 'npm run experiment', tells: '| ' },
];

/** Never run by CI: real Claude, the owner's tokens (Playwright ignores it too). */
const LIVE = /(^|\/)live\.spec\.ts$/;
/** Every browser test of the commit. One that Playwright would run and the shards would not is an error, never skipped. */
export function specFiles(tracked) {
  const tests = tracked.filter((f) => /^packages\/e2e\/tests\/.*\.(test|spec)\.[cm]?[jt]sx?$/.test(f) && !LIVE.test(f));
  const odd = tests.filter((f) => !f.endsWith('.spec.ts'));
  if (odd.length) throw new Error(`name it .spec.ts, or local CI does not run it: ${odd.join(', ')}`);
  if (!tests.length) throw new Error('no browser tests in packages/e2e/tests');
  return tests;
}

/**
 * The line by which a spec lets local CI cut it (`blocks`), at its top level. Whoever writes it vouches that the tests
 * of one block may count on each other, never on another block's: nothing can check that, so no file is cut without it.
 */
export const STAND_ALONE = '// local-ci: its top-level blocks stand alone';

/**
 * What may name `test` on a line outside the blocks, taken off the start of the line before the rest is read: the
 * import, a hook from column 0 (`beforeAll`, `afterAll`, `beforeEach`, `afterEach`, `use`), a comment (from `//` to
 * the end of the line; from `/*` or a leading `*` to the comment's close or the end of the line). A line that starts
 * with the close itself (a star, then a slash) is not taken as a comment: code may follow the close, so the line is
 * read whole.
 */
const MAY_NAME_TEST = /^(import\b[^;]*;?|test\.(beforeAll|afterAll|beforeEach|afterEach|use)\(|\s*(\/\/.*|\/?\*(?!\/).*?(\*\/|$)))/;

/**
 * Where a spec file may be cut: between its top-level `test.describe` blocks, each then run after the file's own hooks
 * (its `beforeAll` again, in another container). Only a file that says so (`STAND_ALONE`, from column 0). Even then it
 * is one piece when any line outside its blocks names `test` but for `MAY_NAME_TEST` (the import, unless it renames
 * `test`): a configure (serial above all), a test however it is made (a loop, `forEach`, an alias), a hook's body that
 * uses it. A property `.test` (a regular expression's, in a helper) is another object's, not that name. Also when it
 * has fewer than two blocks. A block is read in one shape only: from a `test.describe` line at
 * column 0 that ends in `{` to the next line that is `})` or `});`, every line between indented or empty. A block in
 * any other shape (on one line, its arguments over several lines, a line at column 0 inside it) keeps the file one
 * piece too: read as open, it would take the lines after it for its own, and a test or a configure there would be cut
 * off. Read line by line from the source as written (column 0 is the top level), it cannot see a test made under a name
 * of another module's (`it`); a cut it gets wrong drops, repeats or separates tests, and the run says so
 * (`everyTestOnce`). Returns each block's first and last line, from 1, or null.
 */
export function blocks(source) {
  const lines = (source ?? '').split(/\r?\n/);
  if (!lines.some((l) => l.startsWith(STAND_ALONE))) return null;
  const out = [];
  let open = 0;
  for (const [i, l] of lines.entries()) {
    if (open) {
      if (/^\}\);?\s*$/.test(l)) { out.push({ line: open, end: i + 1 }); open = 0; } else if (/^\S/.test(l)) return null;
    } else if (/^test\.describe(\.(serial|parallel|only|skip|fixme))*\(/.test(l)) {
      if (!/\{\s*$/.test(l)) return null;
      open = i + 1;
    } else if (/(?<![\w$.])test\b/.test(l.replace(MAY_NAME_TEST, '')) || /^import\b.*\btest\s+as\b/.test(l)) return null;
  }
  return out.length > 1 && !open ? out : null;
}

/** A never-timed spec counts as a long one, so it is not left for last. */
const UNTIMED = 60;
/** The seconds each test line of `file` took last time (`<file>:<line>` in `seconds`), as [line, seconds]. */
const linesOf = (file, seconds) => Object.entries(seconds).filter(([k]) => k.startsWith(`${file}:`)).map(([k, s]) => [Number(k.slice(file.length + 1)), s]);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * The suite in `count` shards of about the same length: the longest piece first, each to the shard with the least so
 * far. A piece is a spec file, or, for a file longer than its share (all the suite's seconds over `count`), a run of its
 * blocks (`blocks`, read through `sourceOf(file)`) that fits that share. `seconds` are last run's, by file and by test
 * line (`<file>:<line>`). A file's own total is what it weighs, and its lines only share that among its blocks: a
 * runner on older code writes the total alone, so its lines may be older than it. A file with lines and no total weighs
 * what its lines add up to. Lines that do not fit its blocks now (a block with none, or a line in no block) are another
 * version's, and its total is shared evenly among its blocks, as when it has no lines. A shard is a list of targets for
 * Playwright: a file, or `<file>:<line>` for a block.
 */
export function shards(files, count, seconds = {}, sourceOf = () => null) {
  const timed = (f) => sum(linesOf(f, seconds).map(([, s]) => s));
  const weight = (f) => seconds[f] ?? (linesOf(f, seconds).length ? timed(f) : UNTIMED);
  const share = sum(files.map(weight)) / Math.max(1, count);
  const pieces = files.flatMap((f) => {
    const whole = [{ targets: [f], seconds: weight(f) }];
    const bs = weight(f) > share ? blocks(sourceOf(f)) : null;
    if (!bs) return whole;
    const lines = linesOf(f, seconds);
    const within = (b) => lines.filter(([n]) => n >= b.line && n <= b.end);
    // Lines that do not fit these blocks were written by another version of the file: an edit since moved its tests, or
    // another worktree's copy wrote them (a clone's worktrees share one timings file). Read, they would leave a block
    // with none at UNTIMED and give the other the whole file: such lines are not read, and the total is shared evenly.
    const fits = bs.every((b) => within(b).length) && lines.every(([n]) => bs.some((b) => n >= b.line && n <= b.end));
    const all = fits ? timed(f) : 0;
    const groups = [];
    for (const b of bs) {
      const s = all ? (sum(within(b).map(([, x]) => x)) * weight(f)) / all : weight(f) / bs.length;
      const last = groups.at(-1);
      if (last && last.seconds + s <= share) { last.targets.push(`${f}:${b.line}`); last.seconds += s; } else groups.push({ targets: [`${f}:${b.line}`], seconds: s });
    }
    return groups.length > 1 ? groups : whole;
  });
  const out = Array.from({ length: Math.max(1, Math.min(count, pieces.length)) }, () => ({ targets: [], seconds: 0 }));
  for (const p of pieces.sort((a, b) => b.seconds - a.seconds || (a.targets[0] < b.targets[0] ? -1 : 1))) {
    const s = out.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    s.targets.push(...p.targets);
    s.seconds += p.seconds;
  }
  return out.filter((s) => s.targets.length).map((s) => s.targets);
}

/** The spec file a Playwright target names (`<file>` or `<file>:<line>`). */
export const fileOf = (target) => target.replace(/:\d+$/, '');

/**
 * The browser tests of `targets` (spec files, or `<file>:<line>` for a block), as Playwright's command. No trace, and
 * `E2E_SHOTS=off` asks packages/e2e for no review pictures: both go with the container, unseen. `npm run e2e` and
 * GitHub's CI keep them.
 */
const browser = (targets) => `cd packages/e2e && E2E_SHOTS=off PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/e2e.json npx playwright test --trace off --reporter=list,json ${targets.map((f) => f.replace('packages/e2e/', '')).join(' ')}`;

/** Every lane with its checks: the fixed ones, then the browser suite's: the list of its tests, and its shards. `only`: what --only names, which may be a lane of `ASKED`, then alone. */
export function lanes({ specs, count, seconds, sourceOf, e2e = true, only }) {
  const out = new Map(), asked = ASKED.filter((c) => c.lane === only);
  if (asked.length) return out.set(only, asked);
  for (const c of CHECKS) out.set(c.lane, [...(out.get(c.lane) ?? []), c]);
  if (!e2e) return out;
  // What Playwright itself counts in the commit, for `everyTestOnce`; its own container, so it delays no shard.
  out.set('list', [{ lane: 'list', name: 'e2e: the tests Playwright lists', limit: 300, list: true, report: '/tmp/list.json', run: 'cd packages/e2e && PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/list.json npx playwright test --list --reporter=json' }]);
  shards(specs, count, seconds, sourceOf).forEach((targets, i) => {
    const names = targets.map((f) => f.split('/').pop().replace('.spec.ts', ''));
    out.set(`e2e-${i + 1}`, [
      { lane: `e2e-${i + 1}`, name: `web build (e2e-${i + 1})`, limit: 300, run: 'npm run build:web', quiet: true },
      { lane: `e2e-${i + 1}`, name: `e2e: ${names.join(', ')}`, limit: 1800, files: [...new Set(targets.map(fileOf))],
        cut: [...new Set(targets.filter((f) => f !== fileOf(f)).map(fileOf))], report: '/tmp/e2e.json',
        run: browser(targets) },
    ]);
  });
  return out;
}

/**
 * The red steps of a record that nothing can run again alone: that every test ran once, the list of the tests, and
 * whatever a later runner adds.
 */
export const leftOut = (steps) => steps.filter((s) => s.result.startsWith('fail') && !s.files?.some((f) => f.endsWith('.spec.ts')) && !CHECKS.some((c) => c.name === s.name));

/** Whether any red step of a record can run again alone, on some commit: a file the first commits lack may be in a later one. */
export const canRunAgain = (steps) => leftOut(steps).length < steps.filter((s) => s.result.startsWith('fail')).length;

/**
 * What was red in `steps` (a record's), as the checks of one lane that runs it again on a commit whose files are
 * `tracked` (run.mjs --again, for stack.mjs's search): the red files where a step names them, else its whole check. A file
 * this commit does not have cannot be red here, so it is left out. `left`: the red steps `leftOut` names.
 */
export function again(steps, tracked) {
  const has = new Set(tracked);
  const red = steps.filter((s) => s.result.startsWith('fail'));
  const checks = [];
  for (const c of CHECKS) {
    const s = red.find((x) => x.name === c.name);
    if (!s) continue;
    if (!c.plain || !s.files?.length) { checks.push(c); continue; }
    const some = s.files.filter((f) => has.has(f));
    if (some.length) checks.push({ ...c, run: `${c.run} -- ${some.map((f) => `--some=${f}`).join(' ')}` });
  }
  const shard = red.filter((s) => s.files?.some((f) => f.endsWith('.spec.ts')));
  const specs = [...new Set(shard.flatMap((s) => s.files))].filter((f) => has.has(f));
  if (specs.length) checks.push({ name: 'web build', limit: 300, run: 'npm run build:web', quiet: true }, { name: `e2e: ${specs.map((f) => f.split('/').pop().replace('.spec.ts', '')).join(', ')}`, limit: 1800, report: '/tmp/e2e.json', run: browser(specs) });
  return { checks, left: leftOut(steps).map((s) => s.name) };
}

/** Runs older than this are dead: no lane's time limits add up to it. */
export const DEAD_MS = 3 * 3_600_000;
/** A run's name, for its containers and its ref: it says when the run began its checks, at `at`, and is its own by `nonce`. */
export const runName = (nonce, at) => `fleet-ci-run-${at.toString(36)}-${nonce.slice(0, 6)}`;
/** When a run began its checks, from its name (a container's or a ref's); null when the name is not a run's. */
export const startedAt = (name) => { const m = /(?:^|\/)fleet-ci-run-([0-9a-z]+)-/.exec(name); return m ? parseInt(m[1], 36) : null; };
