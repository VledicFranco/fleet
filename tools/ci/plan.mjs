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
export const specFiles = (tracked) => tracked.filter((f) => /^packages\/e2e\/tests\/.*\.spec\.ts$/.test(f) && !LIVE.test(f));

/**
 * The suite's tests in `count` shards of about the same length: the longest first, each to the shard with the least so
 * far. `seconds` are last run's, by spec file; a file never timed counts as a long one, so it is not left for last.
 */
export function shards(files, count, seconds = {}) {
  const weight = (f) => seconds[f] ?? 60;
  const out = Array.from({ length: Math.max(1, Math.min(count, files.length)) }, () => ({ files: [], seconds: 0 }));
  for (const f of [...files].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const s = out.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    s.files.push(f);
    s.seconds += weight(f);
  }
  return out.filter((s) => s.files.length).map((s) => s.files);
}

/** Every lane with its checks: the fixed ones, then the browser suite's shards. */
export function lanes({ specs, count, seconds, e2e = true }) {
  const out = new Map();
  for (const c of CHECKS) out.set(c.lane, [...(out.get(c.lane) ?? []), c]);
  if (e2e) shards(specs, count, seconds).forEach((files, i) => {
    const names = files.map((f) => f.split('/').pop().replace('.spec.ts', ''));
    out.set(`e2e-${i + 1}`, [
      { lane: `e2e-${i + 1}`, name: `web build (e2e-${i + 1})`, limit: 300, run: 'npm run build:web', quiet: true },
      { lane: `e2e-${i + 1}`, name: `e2e: ${names.join(', ')}`, limit: 1800, files, run: `cd packages/e2e && PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/e2e.json npx playwright test --reporter=list,json ${files.map((f) => f.replace('packages/e2e/', '')).join(' ')}; s=$?; node -e 'const w=(x)=>(x.specs??[]).flatMap((s)=>s.tests.flatMap((t)=>t.results.map((r)=>r.duration))).concat((x.suites??[]).flatMap(w));for(const x of JSON.parse(require("fs").readFileSync("/tmp/e2e.json","utf8")).suites)console.log("@@time "+JSON.stringify([x.file,w(x).reduce((a,b)=>a+b,0)/1000]))'; exit $s` },
    ]);
  });
  return out;
}

/** The script a lane's container runs: the commit checked out over the installed dependencies, then each check. */
export function laneScript(sha, checks) {
  const q = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
  return ['set -e', 'git clone -q --shared --no-checkout /repo.git /tmp/c', 'mv /tmp/c/.git .git', `git checkout -q -f --detach ${sha}`,
    'test -z "$(git status --porcelain)" || { echo "the checkout is not clean:"; git status --short; exit 1; }', 'set +e',
    // timeout's own exit code is 124 (137 when the process had to be killed).
    ...checks.map((c) => `echo "@@start ${c.name}"; s=$(date +%s%N); timeout -k 10 ${c.limit} bash -c ${q(c.run)}; r=$?; echo "@@end $r $(( ($(date +%s%N) - s) / 1000000 ))"`),
  ].join('\n');
}

/** A lane's results read back from its output: a check that never ended is a failure, never silence. */
export function laneResults(checks, output, exit) {
  const ends = [...output.matchAll(/^@@end (\d+) (\d+)$/gm)];
  return checks.map((c, i) => {
    const e = ends[i];
    if (!e) return { name: c.name, result: `fail (did not finish, container exit ${exit})`, seconds: 0 };
    const code = Number(e[1]);
    return { name: c.name, seconds: Math.round(Number(e[2]) / 1000), result: code === 0 ? 'pass' : code === 124 || code === 137 ? `fail (time limit ${c.limit}s)` : 'fail' };
  });
}

/** pass only when every check passed and the browser suite was among them. */
export const verdictOf = (steps, { e2e }) => (steps.some((s) => s.result !== 'pass') ? 'fail' : e2e ? 'pass' : 'partial');
