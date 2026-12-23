#!/usr/bin/env node
// Runs the test files of one of the root package.json's two scripts (`npm test`, `npm run test:tools`), each file in a
// process of its own, as many at once as `node --test` runs, and is green only when every file said how its tests went.
//   node tools/ci/tests.mjs --test-timeout=<ms> [--test-concurrency=<n>] [--import <module>]... <pattern>... [--some=<file>]...
// (`--some`: of the files the patterns find, only these: `npm test -- --some=packages/hub/src/x.test.ts`)
// `node --test` alone stays green when tests vanish (tried on Node 24.24, 2026-12-23): a test that calls process.exit(0)
// drops its file's tests that had not ended, all of a `describe` run side by side, and a pattern that finds no file runs
// nothing. So here a run is red unless
//   - the patterns find a file, and every test file git tracks under their top folder: compared with git's list, never
//     with the same pattern again;
//   - each file ends with its own summary, with a test in it or a suite its source skips (a file cut short sends none);
//   - this process gets to its last line: its exit code is 1 until then.
// Not seen, here as with `node --test`: a test that starts its own file again with this process's output inherited, and
// then calls process.exit(0). The second one's summary bears the same file's name and is the only one that comes. No test
// here does that; one that starts its own file must not hand it its output.
// Stopped by a signal (SIGINT, SIGTERM, SIGHUP), it ends the files it runs before it ends itself, and is red.
// A red test is said as it ends (✘), the whole of it in its file's turn. Local CI says in the environment where to write
// which files were red (FLEET_TESTS_REPORT). The files start in the order of their paths, as with `node --test`. Not the
// longest first: that starts the busiest files together, and the unit tests then took 62 and 100 s, three timing tests
// red, against 55 and 56 s (2026-12-23, in turn, beside another project's build).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { parseArgs } from 'node:util';

process.exitCode = 1;
const { values: o, positionals: patterns } = parseArgs({ allowPositionals: true, options: { 'test-timeout': { type: 'string' }, 'test-concurrency': { type: 'string' }, import: { type: 'string', multiple: true, default: [] }, some: { type: 'string', multiple: true } } });
const timeout = Number(o['test-timeout']);
if (!(timeout > 0) || !patterns.length) throw new Error('usage: tests.mjs --test-timeout=<ms> [--test-concurrency=<n>] [--import <module>]... <pattern>... [--some=<file>]...');
const reportFile = process.env.FLEET_TESTS_REPORT;
delete process.env.FLEET_TESTS_REPORT; // no test sees it, nor what a test starts

const slashed = (f) => f.replaceAll('\\', '/');
const found = [...new Set(patterns.flatMap((p) => fs.globSync(p)).map(slashed))].sort();
const problems = [];
if (!found.length) problems.push(`no test file matches ${patterns.join(' ')}`);
const tracked = spawnSync('git', ['ls-files', '-z', '--', ...new Set(patterns.map((p) => p.split('/')[0]))], { encoding: 'utf8', windowsHide: true });
if (tracked.status === 0) {
  const listed = new Set(found);
  // One deleted but not committed yet is still tracked.
  const left = tracked.stdout.split('\0').filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && !listed.has(f) && fs.existsSync(f));
  if (left.length) problems.push(`git tracks test files that ${patterns.join(' ')} does not find, so nothing runs them: ${left.join(', ')}`);
} else if (process.env.CI) problems.push(`git could not list the test files to compare with: ${(tracked.stderr || tracked.error?.message || '').trim()}`);
else console.log('note: not a git checkout, so the files were not compared with the ones git tracks');

const some = o.some?.map(slashed);
const files = some ? found.filter((f) => some.includes(f)) : found;
for (const f of some ?? []) if (!found.includes(f)) problems.push(`${f} is not a test file that ${patterns.join(' ')} finds`);

/** The files that are red, each once, and each file's seconds, its process's start included. */
const red = new Set();
const seconds = {};
const summaries = new Map();
/** The files with a suite that is skipped: node does not count the tests in it, so such a file may end with none. */
const skips = new Set();
let tests = 0;
/** Ends the files it runs: node sends each its SIGTERM, and this process ends once they have. A second signal ends it at once. */
const stop = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { problems.push(`stopped by ${sig}: not every test ran`); stop.abort(); });
const rel = (f) => slashed(path.relative(process.cwd(), path.resolve(f)));
if (files.length) {
  const events = run({ files, timeout, signal: stop.signal, concurrency: Number(o['test-concurrency']) || true, execArgv: [...o.import, new URL('./unit-guard.mjs', import.meta.url).href].flatMap((m) => ['--import', m]) });
  // Said as a test ends, unlike test:pass and test:fail, which wait for the files started before it.
  events.on('test:complete', (t) => {
    if (!t.file) return;
    const f = rel(t.file);
    // The file's own end, after its tests'. A test a helper makes names the helper's file, so only this end says whose it is.
    const whole = t.nesting === 0 && rel(t.name) === f;
    if (t.details.type === 'suite' && t.skip !== undefined) skips.add(f);
    if (whole) seconds[f] = Math.round(t.details.duration_ms) / 1000;
    if (t.details.passed || t.todo) return;
    if (whole) red.add(f);
    if (t.details.error?.failureType !== 'subtestsFailed') process.stdout.write(`✘ ${f}: ${whole ? 'the file itself' : t.name}\n`);
  });
  events.on('test:summary', (s) => {
    if (s.file) summaries.set(rel(s.file), s);
    else {
      tests = s.counts.tests;
      if (!s.success && !red.size) problems.push('node counts a failure that no file has');
    }
  });
  await new Promise((done, failed) => { events.on('error', failed); events.compose(new spec()).on('error', failed).on('end', done).pipe(process.stdout, { end: false }); });
}
for (const f of files) {
  const s = summaries.get(f);
  if ((s?.counts.tests > 0 || (s && skips.has(f))) && (s.success || red.has(f))) continue;
  // A file that broke before its first test is red already, and said so.
  if (!s && red.has(f)) continue;
  red.add(f);
  problems.push(s?.success === false ? `${f} failed` : s ? `${f} has no test` : `${f} ended without saying how its tests went: some never ran, or one called process.exit`);
}
if (reportFile) fs.writeFileSync(reportFile, JSON.stringify({ red: [...red].sort() }));
console.log(`\n${tests} tests in ${files.length} files; the longest: ${Object.entries(seconds).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, s]) => `${f} ${s.toFixed(1)} s`).join(', ')}`);
for (const p of problems) console.log(`✘ ${p}`);
if (!red.size && !problems.length) process.exitCode = 0;
