// How a lane's container says what each check did, and what a run makes of it: each step's result, whether every browser
// test ran once, the seconds for the next plan (plan.mjs) and the verdict. Pure (results.test.mjs).
import { StringDecoder } from 'node:string_decoder';
import { cpuLine } from './load.mjs';
import { fileOf } from './plan.mjs';

/**
 * What a Playwright JSON report holds, in short: which tests of each file it has (passed, failed or not run), each as
 * `<line>:<Playwright's id>` (`@<project>` when there is one), the same in the list and in whichever shard runs it; the
 * seconds of each test line; the serial groups its tests are in (`<file>:<line>` of the describe, 0 for the file); and
 * which tests are `skipped` (Playwright's `expectedStatus`): in the list, those the source marks so; in a shard's
 * report, those and any that skipped itself as it ran (a test a failure stopped keeps what was listed). And the files
 * with a test that failed (`red`).
 * Self-contained: its source is what the lane runs on the report (`laneScript`).
 */
export function tally(report, dir) {
  const out = { tests: {}, seconds: {}, serial: [], skipped: {}, red: [] };
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const file = dir + spec.file;
      for (const t of spec.tests ?? []) {
        const id = `${spec.line}:${spec.id}${t.projectId ? `@${t.projectId}` : ''}`;
        (out.tests[file] ??= []).push(id);
        if (t.expectedStatus === 'skipped') (out.skipped[file] ??= []).push(id);
        if (t.status === 'unexpected' && !out.red.includes(file)) out.red.push(file);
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

/**
 * The script a lane's container runs: the commit checked out over the installed dependencies, then each check, and for
 * one with a report, the report (a Playwright one's tally). `nonce` marks its own lines, so nothing a test prints can
 * pass for a result.
 */
export function laneScript(sha, checks, nonce) {
  const q = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
  return ['set -e', 'exec 2>&1', 'git clone -q --shared --no-checkout /repo.git /tmp/c', 'mv /tmp/c/.git .git', `git checkout -q -f --detach ${sha}`,
    'test -z "$(git status --porcelain)" || { echo "the checkout is not clean:"; git status --short; exit 1; }', 'set +e',
    // timeout's own exit code is 124 (137 when the process had to be killed). No input: what is left of it is this script.
    ...checks.map((c, i) => `printf '\\n@@${nonce} start ${i}\\n'; s=$(date +%s%N); ${c.plain ? `FLEET_TESTS_REPORT=${c.report} ` : ''}timeout -k 10 ${c.limit} bash -c ${q(c.run)} </dev/null; r=$?; printf '\\n@@${nonce} end ${i} %s %s\\n' "$r" "$(( ($(date +%s%N) - s) / 1000000 ))"${
      c.report ? `; printf '@@${nonce} report ${i} %s\\n' "$(${c.plain ? 'cat' : `node -e ${q(TALLY)}`} ${q(c.report)} </dev/null 2>/dev/null)"` : ''}`),
    `printf '\\n@@${nonce} peak %s\\n' "$(cat /sys/fs/cgroup/memory.peak </dev/null 2>/dev/null)"`, cpuLine(nonce),
  ].join('\n');
}

/**
 * The most memory a lane's container held at once, in MB: its /tmp, which is in memory, and the files the kernel kept
 * for it included. Null when the kernel does not say (before 5.19), or the lane never got to its end.
 */
export function peakOf(output, nonce) {
  const m = new RegExp(`^@@${nonce} peak (\\d+)$`, 'm').exec(output);
  return m ? Math.round(Number(m[1]) / 1e6) : null;
}

/** The red files of a check, for its step's record: those its report names, or, with no word from it, every file it had. */
export const redFiles = (check, result, report) => (result === 'pass' ? undefined : report?.red?.length ? report.red : check.files);

/**
 * Says each line that tells of a red test as it comes (`✘`: Playwright's list, tools/ci/tests.mjs), from a lane's output
 * in whatever pieces it arrives. Only for whoever watches: a test can print such a line, and no verdict reads it.
 */
export function redLines(say) {
  const text = new StringDecoder('utf8');
  let rest = '';
  return (piece) => {
    const lines = (rest + text.write(piece)).split('\n');
    rest = lines.pop();
    for (const l of lines) if (/^\s*✘ /.test(l)) say(l.trim());
  };
}

/** A check's report read back from its lane's output (`laneScript`); null when there is none, or more than one. */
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

/**
 * What the run prints of a check besides its result: of a red one the last 40 lines it printed; and of one that `tells`, green
 * or red, every line that begins so, without that beginning.
 */
export function toPrint({ tells }, result, text) {
  const lines = text.split('\n').filter((l) => !l.startsWith('@@')), told = (l) => tells !== undefined && l.startsWith(tells);
  return [...(result === 'pass' ? [] : lines.filter((l) => !told(l)).slice(-40)), ...lines.filter(told).map((l) => l.slice(tells.length))];
}

/** pass only when every check passed and the browser suite was among them. */
export const verdictOf = (steps, { e2e }) => (steps.some((s) => s.result !== 'pass') ? 'fail' : e2e ? 'pass' : 'partial');
