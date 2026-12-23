// What local CI keeps: a quick run never hides what a full run found, every run leaves a line, and only old logs go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropOldLogs, keep, LOGS_MS, logRun, recordOf } from './records.mjs';

const within = (fn) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ci-records-test-')); try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };
const unit = (result) => ({ name: 'unit tests', result, seconds: 1 });
const shard = (result) => ({ name: 'e2e: sessions', result, seconds: 1 });
const quick = (result = 'pass') => ({ tree: 't', at: 'quick', verdict: result === 'pass' ? 'partial' : 'fail', steps: [unit(result)] });
const whole = (result = 'pass') => ({ tree: 't', at: 'whole', verdict: result, steps: [unit('pass'), shard(result)] });

test('a green quick run replaces neither the pass nor the fail of a full one; a red one replaces both, and a full run anything', () => {
  const after = (...runs) => within((dir) => { for (const r of runs) keep(dir, r); return recordOf(dir, 't'); });
  assert.deepEqual(after(whole(), quick()), whole());
  assert.deepEqual(after(whole('fail'), quick()), whole('fail'), 'its browser tests are still red');
  assert.deepEqual(after(whole(), quick('fail')), quick('fail'));
  assert.deepEqual(after(quick('fail'), quick()), quick(), 'a quick run\'s own red is a quick run\'s to clear');
  assert.deepEqual(after(whole('fail'), whole()), whole());
  assert.deepEqual(after(quick(), whole('fail')), whole('fail'));
  // ci-local.sh --no-e2e, one step after another, names the suite it skipped.
  const native = { ...quick('fail'), steps: [unit('fail'), { name: 'e2e (Playwright, fake-claude)', result: 'skipped: --no-e2e', seconds: 0 }] };
  assert.deepEqual(after(native, quick()), quick(), 'a suite that was skipped does not make a run full');
});

test('keep says which record stands', () => within((dir) => {
  assert.equal(recordOf(dir, 't'), null);
  assert.equal(keep(dir, whole('fail')).at, 'whole');
  assert.equal(keep(dir, quick()).at, 'whole');
}));

test('every run leaves a line of its own, also two of the same tree', () => within((dir) => {
  logRun(dir, { tree: 't', verdict: 'fail' });
  logRun(dir, { tree: 't', verdict: 'pass', red: [] });
  assert.deepEqual(fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [{ tree: 't', verdict: 'fail' }, { tree: 't', verdict: 'pass', red: [] }]);
}));

test('logs go after two weeks, and nothing else in the folder', () => within((dir) => {
  assert.equal(dropOldLogs(dir), 0, 'no logs yet');
  for (const n of ['old', 'new']) { fs.mkdirSync(path.join(dir, 'logs', n), { recursive: true }); fs.writeFileSync(path.join(dir, 'logs', n, 'unit.log'), n); }
  keep(dir, whole());
  const now = Date.now();
  for (const f of [path.join(dir, 'logs', 'old'), path.join(dir, 't.json')]) fs.utimesSync(f, new Date(now - LOGS_MS - 1000), new Date(now - LOGS_MS - 1000));
  assert.equal(dropOldLogs(dir, now), 1);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'logs')), ['new']);
  assert.ok(recordOf(dir, 't'));
}));
