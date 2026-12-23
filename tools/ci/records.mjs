// What local CI keeps of its runs, in <git dir>/fleet-ci (docs/standards/local-ci.md, «The verdict»): one verdict per
// tree (<tree>.json) with the runner that gave it, one line per run (runs.jsonl), and each run's logs for a while.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Whether a record is of a run of everything: the browser suite was among its steps, not skipped. */
export const wasFull = (rec) => rec.steps.some((s) => s.name.startsWith('e2e') && !s.result.startsWith('skipped'));

/** The files of a commit that make up the runner (run.mjs): all of tools/ci but its tests, and what that imports from tools/k8s. */
export const RUNNER = /^tools\/(ci\/(?![^/]*\.test(kit)?\.mjs$)[^/]+\.mjs|ci\/Dockerfile|k8s\/(kube|line|snapshot)\.mjs)$/;
/**
 * Which runner the folder `tools` holds: twelve digits of what those files say, whatever their line endings. A record
 * bears it, so stack.mjs can tell a verdict of main's runner from one that a branch's own runner gave its own branch.
 */
export function runnerOf(tools) {
  const hash = crypto.createHash('sha256');
  const files = ['ci', 'k8s'].flatMap((d) => fs.readdirSync(path.join(tools, d)).map((f) => `${d}/${f}`)).filter((f) => RUNNER.test(`tools/${f}`)).sort();
  for (const f of files) hash.update(`${f}\0${fs.readFileSync(path.join(tools, f), 'utf8').replaceAll('\r\n', '\n')}\0`);
  return hash.digest('hex').slice(0, 12);
}

/** A tree's record, or null. */
export function recordOf(dir, tree) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, `${tree}.json`), 'utf8')); } catch { return null; }
}

/**
 * Records a run's verdict for its tree and returns the record that stands. A green run without the browser suite
 * (`partial`) says less than a run of everything, so it replaces neither its `pass` nor its `fail`: a tree whose browser
 * tests failed must not look fine for a quick run since. Anything red replaces what was there.
 */
export function keep(dir, rec) {
  const old = recordOf(dir, rec.tree);
  if (rec.verdict === 'partial' && old && (old.verdict === 'pass' || wasFull(old))) return old;
  fs.writeFileSync(path.join(dir, `${rec.tree}.json`), `${JSON.stringify(rec, null, 1)}\n`);
  return rec;
}

/** Every run on a line of its own, partial ones too, so what CI costs can be counted: who waited, how long, what was red. */
export const logRun = (dir, row) => fs.appendFileSync(path.join(dir, 'runs.jsonl'), `${JSON.stringify(row)}\n`);

/** What was red in a run's steps, each once: a step's files where it names them, else the step. */
export const redOf = (steps) => [...new Set(steps.filter((s) => s.result.startsWith('fail')).flatMap((s) => (s.files?.length ? s.files : s.name)))];

/**
 * The last full run of a tree that was red: when, what was, and which runner said so (null: its line is from before the
 * lines named it). One by `runner` before a later one by another: a branch's own runner may be what was at fault. From
 * its record, or, once a green one replaced that, its line.
 */
export function redBefore(dir, tree, runner) {
  const rec = recordOf(dir, tree);
  let lines = [];
  try { lines = fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').split('\n'); } catch { /* no run yet */ }
  const runs = lines.filter((l) => l.includes(tree)).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const reds = runs.filter((r) => r.tree === tree && r.kind === 'full' && r.verdict === 'fail').map((r) => ({ at: r.at, red: redOf(r.red), runner: r.runner ?? null }));
  if (rec?.verdict === 'fail' && wasFull(rec)) reds.push({ at: rec.at, red: redOf(rec.steps), runner: rec.runner ?? null });
  return reds.findLast((r) => r.runner === runner) ?? reds.at(-1) ?? null;
}

/** How long a run's logs are kept. */
export const LOGS_MS = 14 * 24 * 3_600_000;
/** Removes the folders of logs nothing wrote to for LOGS_MS, and says how many. One it cannot remove stays for the next run. */
export function dropOldLogs(dir, now = Date.now()) {
  const logs = path.join(dir, 'logs');
  let dropped = 0;
  for (const name of fs.existsSync(logs) ? fs.readdirSync(logs) : []) {
    const one = path.join(logs, name);
    try {
      if (now - fs.statSync(one).mtimeMs <= LOGS_MS) continue;
      fs.rmSync(one, { recursive: true });
      dropped++;
    } catch { /* in use, or gone meanwhile */ }
  }
  return dropped;
}
