// What local CI keeps of its runs, in <git dir>/fleet-ci (docs/standards/local-ci.md, «The verdict»): one verdict per
// tree (<tree>.json), one line per run (runs.jsonl), and each run's logs for a while.
import fs from 'node:fs';
import path from 'node:path';

/** Whether a record is of a run of everything: the browser suite was among its steps, not skipped. */
export const wasFull = (rec) => rec.steps.some((s) => s.name.startsWith('e2e') && !s.result.startsWith('skipped'));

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
