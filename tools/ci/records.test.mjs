// What local CI keeps: a quick run never hides what a full run found, every run leaves a line, and only old logs go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropOldLogs, keep, LOGS_MS, logRun, recordOf, redBefore, RUNNER, runnerOf } from './records.mjs';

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

test('the last red full run of a tree is found, by its record or, once a green one replaced that, by its line; a quick run\'s red is not one', () => within((dir) => {
  assert.equal(redBefore(dir, 't'), null, 'no run at all');
  const red = { name: 'e2e: sessions', result: 'fail', files: ['s.spec.ts'] };
  fs.writeFileSync(path.join(dir, 'runs.jsonl'), 'cut off {"tree":"t"\n');
  logRun(dir, { tree: 't', at: '1', kind: 'quick', verdict: 'fail', red: [red] });
  logRun(dir, { tree: 'other', at: '2', kind: 'full', verdict: 'fail', red: [red] });
  logRun(dir, { tree: 't', at: '3', kind: 'full', verdict: 'pass', red: [] });
  keep(dir, quick('fail'));
  assert.equal(redBefore(dir, 't'), null);
  // A runner older than runs.jsonl leaves the record alone.
  keep(dir, { ...whole('fail'), steps: [unit('pass'), { ...shard('fail'), files: ['s.spec.ts'] }, { name: 'typecheck', result: 'fail (time limit 600s)' }] });
  assert.deepEqual(redBefore(dir, 't'), { at: 'whole', red: ['s.spec.ts', 'typecheck'], runner: null });
  logRun(dir, { tree: 't', at: '4', kind: 'full', verdict: 'fail', runner: 'mains', red: [red, red] });
  keep(dir, whole());
  assert.deepEqual(redBefore(dir, 't', 'mains'), { at: '4', red: ['s.spec.ts'], runner: 'mains' });
  // A later red by another runner does not hide main's own, and alone it is said, with whose it is.
  keep(dir, { ...whole('fail'), at: '5', runner: 'own' });
  assert.equal(redBefore(dir, 't', 'mains').at, '4');
  assert.deepEqual(redBefore(dir, 't', 'third'), { at: '5', red: ['e2e: sessions'], runner: 'own' });
}));

test('a runner is known by what it is made of: another line in any of its files is another runner, line endings and tests are not', () => within((dir) => {
  const tools = fileURLToPath(new URL('..', import.meta.url));
  fs.cpSync(path.join(tools, 'ci'), path.join(dir, 'ci'), { recursive: true });
  fs.cpSync(path.join(tools, 'k8s'), path.join(dir, 'k8s'), { recursive: true });
  const here = runnerOf(tools);
  assert.match(here, /^[0-9a-f]{12}$/);
  assert.equal(runnerOf(dir), here);
  const change = (f, how) => { const at = path.join(dir, f); const text = fs.readFileSync(at, 'utf8'); fs.writeFileSync(at, how(text)); const id = runnerOf(dir); fs.writeFileSync(at, text); return id; };
  assert.equal(change('ci/run.mjs', (t) => t.replaceAll('\n', '\r\n')), here, 'a checkout with CRLF files');
  assert.equal(change('ci/stack.test.mjs', (t) => `${t}//\n`), here);
  for (const f of ['ci/run.mjs', 'ci/plan.mjs', 'ci/results.mjs', 'ci/Dockerfile', 'k8s/kube.mjs', 'k8s/line.mjs', 'k8s/snapshot.mjs']) assert.notEqual(change(f, (t) => `${t}#\n`), here, f);
  // Whatever the runner imports is among those files.
  const parts = new Set();
  const walk = (f) => { if (parts.has(f)) return; parts.add(f); for (const [, to] of fs.readFileSync(path.join(tools, f), 'utf8').matchAll(/^import .* from '(\.[^']+)'/gm)) walk(path.posix.join(path.posix.dirname(f), to)); };
  walk('ci/run.mjs');
  assert.ok(parts.size > 6, [...parts].join(' '));
  assert.deepEqual([...parts].filter((f) => !RUNNER.test(`tools/${f}`)), []);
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
