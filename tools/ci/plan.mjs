// What local CI runs, as data: the lanes, and how the browser suite is split into shards. Pure (plan.test.mjs).

/** One shell line per check; a lane is the checks that share a container, each with its own time limit in seconds. */
export const CHECKS = [
  { lane: 'static', name: 'gates: self-tests', limit: 120, run: 'node tools/gates/run-gates.mjs --selftest' },
  { lane: 'static', name: 'gates', limit: 300, run: 'node tools/gates/run-gates.mjs' },
  { lane: 'static', name: 'typecheck', limit: 600, run: 'npm run typecheck' },
  { lane: 'static', name: 'web build', limit: 300, run: 'npm run build:web' },
  { lane: 'unit', name: 'unit tests', limit: 900, run: 'npm test' },
  { lane: 'tools', name: 'tools tests', limit: 600, run: 'npm run test:tools' },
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
const fileOf = (target) => target.replace(/:\d+$/, '');

/**
 * What a Playwright JSON report holds, in short: which tests of each file it has (passed, failed or not run), each as
 * `<line>:<Playwright's id>` (`@<project>` when there is one), the same in the list and in whichever shard runs it; the
 * seconds of each test line; the serial groups its tests are in (`<file>:<line>` of the describe, 0 for the file); and
 * which tests are `skipped` (Playwright's `expectedStatus`): in the list, those the source marks so; in a shard's
 * report, those and any that skipped itself as it ran (a test a failure stopped keeps what was listed).
 * Self-contained: its source is what the lane runs on the report (`laneScript`).
 */
export function tally(report, dir) {
  const out = { tests: {}, seconds: {}, serial: [], skipped: {} };
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const file = dir + spec.file;
      for (const t of spec.tests ?? []) {
        const id = `${spec.line}:${spec.id}${t.projectId ? `@${t.projectId}` : ''}`;
        (out.tests[file] ??= []).push(id);
        if (t.expectedStatus === 'skipped') (out.skipped[file] ??= []).push(id);
        const key = `${file}:${spec.line}`;
        out.seconds[key] = Math.round(((out.seconds[key] ?? 0) + (t.results ?? []).reduce((a, r) => a + r.duration / 1000, 0)) * 1000) / 1000;
        for (const a of t.annotations ?? []) {
          const group = a.type === 'serial' && a.location ? `${file}:${a.location.line}` : null;
          if (group && !out.serial.includes(group)) out.serial.push(group);
        }
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report.suites ?? []) walk(s);
  return out;
}
/** The program a lane runs on a report (its path the one argument): its tally on one line, or null. */
export const TALLY = `let r = null; try { r = (${tally})(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')), 'packages/e2e/tests/'); } catch {} console.log(JSON.stringify(r));`;

/** Every lane with its checks: the fixed ones, then the browser suite's: the list of its tests, and its shards. */
export function lanes({ specs, count, seconds, sourceOf, e2e = true }) {
  const out = new Map();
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
        run: `cd packages/e2e && PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/e2e.json npx playwright test --reporter=list,json ${targets.map((f) => f.replace('packages/e2e/', '')).join(' ')}` },
    ]);
  });
  return out;
}

/**
 * The script a lane's container runs: the commit checked out over the installed dependencies, then each check, and for
 * one with a Playwright report, the report's tally. `nonce` marks its own lines, so nothing a test prints can pass for a
 * result.
 */
export function laneScript(sha, checks, nonce) {
  const q = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
  return ['set -e', 'exec 2>&1', 'git clone -q --shared --no-checkout /repo.git /tmp/c', 'mv /tmp/c/.git .git', `git checkout -q -f --detach ${sha}`,
    'test -z "$(git status --porcelain)" || { echo "the checkout is not clean:"; git status --short; exit 1; }', 'set +e',
    // timeout's own exit code is 124 (137 when the process had to be killed). No input: what is left of it is this script.
    ...checks.map((c, i) => `printf '\\n@@${nonce} start ${i}\\n'; s=$(date +%s%N); timeout -k 10 ${c.limit} bash -c ${q(c.run)} </dev/null; r=$?; printf '\\n@@${nonce} end ${i} %s %s\\n' "$r" "$(( ($(date +%s%N) - s) / 1000000 ))"${
      c.report ? `; printf '@@${nonce} report ${i} %s\\n' "$(node -e ${q(TALLY)} ${q(c.report)} </dev/null 2>/dev/null)"` : ''}`),
  ].join('\n');
}

/** A check's tally read back from its lane's output (`laneScript`); null when there is none, or more than one. */
export function reportOf(output, i, nonce) {
  const found = [...output.matchAll(new RegExp(`^@@${nonce} report ${i} (.*)$`, 'gm'))];
  try { return found.length === 1 ? JSON.parse(found[0][1]) : null; } catch { return null; }
}

/** How many times each item is in `list`. */
const counted = (list) => { const m = new Map(); for (const x of list ?? []) m.set(x, (m.get(x) ?? 0) + 1); return m; };

/**
 * The guard that no browser test is dropped or run twice: each test in the shards' reports (passed, failed or not
 * run), by its id (`tally`), as many times as Playwright lists it for the commit, none it does not list, and every
 * serial group in one shard. In a file the plan `cut`, a test that skipped itself as it ran, when the list does not
 * mark it skipped, is red too: a skip there may be another block's state missing, and nothing can tell it from one of its
 * own. `files`: what the plan ran; `whole` (a full run): every file Playwright lists counts too. Besides the step, the
 * files it `flagged`: what it found wrong, or every file when there is no list to check against.
 */
export function everyTestOnce({ listed, reports, files, whole = true, cut = [] }) {
  const name = 'e2e: every test ran, once';
  if (!listed) return { name, result: 'fail (Playwright did not list the tests: see the list lane)', seconds: 0, flagged: [...new Set(files)].sort() };
  const ran = {};
  const skipped = {};
  const shardsOf = {};
  reports.forEach((r, i) => {
    for (const [f, ids] of Object.entries(r?.tests ?? {})) (ran[f] ??= []).push(...ids);
    for (const [f, ids] of Object.entries(r?.skipped ?? {})) (skipped[f] ??= []).push(...ids);
    for (const g of r?.serial ?? []) (shardsOf[g] ??= new Set()).add(i);
  });
  const scope = new Set(whole ? [...files, ...Object.keys(listed.tests), ...Object.keys(ran)] : files);
  const short = (f) => f.replace('packages/e2e/tests/', '');
  const bad = [];
  const flagged = new Set();
  for (const f of [...scope].sort()) {
    const want = counted(listed.tests[f]);
    const got = counted(ran[f]);
    const ids = [...new Set([...want.keys(), ...got.keys()])];
    const meant = new Set(listed.skipped?.[f]);
    const itself = new Set(cut.includes(f) ? (skipped[f] ?? []).filter((id) => !meant.has(id)) : []);
    // Where the tests that ran too few or too many times, or skipped themselves, are, as `:<line>`, for a person.
    const where = (pick) => [...new Set(ids.filter(pick).map((id) => Number(id.split(':')[0])))].sort((a, b) => a - b).map((n) => `:${n}`).join(' ');
    const parts = [
      ['missing', where((id) => (got.get(id) ?? 0) < (want.get(id) ?? 0))],
      ['repeated', where((id) => want.has(id) && (got.get(id) ?? 0) > want.get(id))],
      ['not listed', where((id) => !want.has(id))],
      ['skipped as it ran', where((id) => itself.has(id))],
    ].filter(([, at]) => at).map(([what, at]) => `${what} ${at}`);
    if (!parts.length) continue;
    bad.push(`${short(f)} ran ${ran[f]?.length ?? 0} of ${listed.tests[f]?.length ?? 0}: ${parts.join(', ')}`);
    flagged.add(f);
  }
  for (const [g, s] of Object.entries(shardsOf)) {
    if (s.size < 2) continue;
    bad.push(`the serial group at ${short(g)} ran in ${s.size} shards`);
    flagged.add(fileOf(g));
  }
  return { name, result: bad.length ? `fail (${bad.join('; ')})` : 'pass', seconds: 0, flagged: [...flagged].sort() };
}

/**
 * The seconds for the next plan: those of a file that ran replace its old ones (a test moved or deleted leaves none
 * behind), by test line and in all, once every shard that ran it passed; a file a failed shard ran, or one the guard
 * `flagged` (a test run twice would count double), keeps last time's. `runs`: each shard's browser check (`files`), its
 * result, and its report's tally.
 */
export function timingsAfter(old, runs, flagged = []) {
  const failed = new Set([...flagged, ...runs.filter((r) => r.result !== 'pass' || !r.tally).flatMap((r) => r.check.files)]);
  const good = runs.filter((r) => r.result === 'pass' && r.tally);
  const fresh = new Set(good.flatMap((r) => r.check.files).filter((f) => !failed.has(f)));
  const out = Object.fromEntries(Object.entries(old).filter(([k]) => !fresh.has(fileOf(k))));
  for (const r of good) {
    for (const [k, s] of Object.entries(r.tally.seconds)) {
      if (!fresh.has(fileOf(k))) continue;
      for (const key of [k, fileOf(k)]) out[key] = Math.round(((out[key] ?? 0) + s) * 1000) / 1000;
    }
  }
  return out;
}

/**
 * What a run makes of its report checks (each lane's `{ check, result, tally }`): the guard's step (`everyTestOnce`,
 * against the list lane's tally; null when no shard ran), judged first, then `next`, the seconds to write for the next
 * plan, from `old`, where a file the guard flagged keeps last time's (`timingsAfter`). `next` is null when the run has
 * none to give: no shard ran, or it has no `turn` (a partial run, at the low weight of turn.mjs cpuWeight, or a full run
 * told not to wait, beside the one with the turn), so its seconds would say how busy the computer was. Nothing is
 * written then, never `old` back: a copy read while the run with the turn wrote would undo that run's seconds. The run
 * with the turn gives its seconds even when a full run told not to wait shared the CPU with it: that skews one plan,
 * and the next run's seconds replace them. `whole`: a full run, not one spec. A file is cut when a shard ran blocks of
 * it (its check's `cut`, from `lanes`).
 */
export function afterShards({ reports, old, whole, turn }) {
  const runs = reports.filter((r) => r.check.files);
  if (!runs.length) return { guard: null, next: null };
  const { flagged, ...guard } = everyTestOnce({ listed: reports.find((r) => r.check.list)?.tally, reports: runs.map((r) => r.tally), files: [...new Set(runs.flatMap((r) => r.check.files))], whole, cut: [...new Set(runs.flatMap((r) => r.check.cut ?? []))] });
  return { guard, next: turn ? timingsAfter(old, runs, flagged) : null };
}

/** A lane's results read back from its output: a check that did not end exactly once is a failure, never silence. */
export function laneResults(checks, output, exit, nonce) {
  return checks.map((c, i) => {
    const ends = [...output.matchAll(new RegExp(`^@@${nonce} end ${i} (\\d+) (\\d+)$`, 'gm'))];
    if (ends.length !== 1) return { name: c.name, result: `fail (did not finish, container exit ${exit})`, seconds: 0 };
    const code = Number(ends[0][1]);
    return { name: c.name, seconds: Math.round(Number(ends[0][2]) / 1000), result: code === 0 ? 'pass' : code === 124 || code === 137 ? `fail (time limit ${c.limit}s)` : 'fail' };
  });
}

/** What a check printed, for a person to read. */
export const said = (output, i, nonce) => (output.split(`@@${nonce} start ${i}\n`)[1]?.split(`@@${nonce} end ${i} `)[0] ?? output).trimEnd();

/** Runs older than this are dead: no lane's time limits add up to it. */
export const DEAD_MS = 3 * 3_600_000;
/** A run's name, for its containers and its ref: it says when the run began its checks, at `at`, and is its own by `nonce`. */
export const runName = (nonce, at) => `fleet-ci-run-${at.toString(36)}-${nonce.slice(0, 6)}`;
/** When a run began its checks, from its name (a container's or a ref's); null when the name is not a run's. */
export const startedAt = (name) => { const m = /(?:^|\/)fleet-ci-run-([0-9a-z]+)-/.exec(name); return m ? parseInt(m[1], 36) : null; };

/** pass only when every check passed and the browser suite was among them. */
export const verdictOf = (steps, { e2e }) => (steps.some((s) => s.result !== 'pass') ? 'fail' : e2e ? 'pass' : 'partial');
