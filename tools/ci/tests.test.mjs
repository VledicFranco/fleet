// The runner of `npm test` and `npm run test:tools` (tests.mjs): it is green only when every test file git tracks ran and
// said how its tests went, so tests that vanish are red and named, however they went.
// On fixtures in throwaway repositories, run as the scripts run them; the two scripts' own files are only listed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, tempRepo } from '../hooks/temp-repo.testkit.mjs';

/** A throwaway repository with tests.mjs and `files` (name to lines). */
function fixture(files) {
  const r = tempRepo();
  fs.mkdirSync(path.join(r.dir, 't'));
  for (const f of ['tests.mjs', 'unit-guard.mjs']) fs.copyFileSync(path.join(ROOT, 'tools/ci', f), path.join(r.dir, f));
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(r.dir, 't', name), ["import { describe, test } from 'node:test';", "import fs from 'node:fs';", 'const wait = (ms) => new Promise((r) => setTimeout(r, ms));', ...lines].join('\n'));
  r.g('add', '.');
  return r;
}

/** Runs tests.mjs on `files`, all tracked but those in `untracked`, one at a time unless told. */
function ran(files, { patterns = ['t/*.test.mjs'], env = {}, atOnce = 1, untracked = [] } = {}) {
  const r = fixture(files);
  try {
    for (const f of untracked) r.g('rm', '-q', '--cached', `t/${f}`);
    const clean = { ...process.env, NO_COLOR: '1', FLEET_TESTS_REPORT: 'report.json', ...env };
    delete clean.NODE_TEST_CONTEXT; // set by the runner of this file
    const p = spawnSync(process.execPath, ['tests.mjs', '--test-timeout=20000', `--test-concurrency=${atOnce}`, ...patterns], { cwd: r.dir, env: clean, encoding: 'utf8', timeout: 60_000 });
    const read = (f) => { try { return fs.readFileSync(path.join(r.dir, f), 'utf8'); } catch { return null; } };
    return { code: p.status, out: p.stdout + p.stderr, order: read('order'), report: JSON.parse(read('report.json')) };
  } finally { r.done(); }
}
const OK = ["test('passes', () => {});"];

test('green: every file ran and said so, a skipped test, a todo that fails and a file whose one suite is skipped among them', () => {
  const { code, out } = ran({ 'a.test.mjs': OK, 'b.test.mjs': ["test('later', { skip: true }, () => {});", "test('one day', { todo: true }, () => { throw new Error('not yet'); });"], 'new.test.mjs': OK, 'away.test.mjs': ["describe('needs a server', { skip: 'none here' }, () => { test('asks it', () => {}); });"] }, { untracked: ['new.test.mjs'] });
  assert.equal(code, 0, out);
  assert.match(out, /^4 tests in 4 files; the longest: /m, 'a new file git does not track yet runs too');
  assert.doesNotMatch(out, /✘/);
});

test('tests that vanish turn the run red, though node counts no failure: a process.exit(0) in a test, alone or side by side, a file with no test', () => {
  const { code, out } = ran({
    'a.test.mjs': OK,
    'exits.test.mjs': ["test('one', () => {});", "test('leaves', async () => { setTimeout(() => process.exit(0), 20); await wait(2000); });", "test('never runs', () => {});"],
    'side.test.mjs': ["describe('side by side', { concurrency: 3 }, () => {", "test('ends', () => wait(20));", "test('leaves', async () => { await wait(40); process.exit(0); });", "test('is cut', () => wait(2000));", '});'],
    'empty.test.mjs': ["describe('a suite with nothing in it', () => {});"],
  }, { atOnce: 4 });
  assert.equal(code, 1, out);
  assert.match(out, /^ℹ fail 0$/m, 'node itself sees nothing wrong');
  assert.match(out, /^✘ t\/exits\.test\.mjs ended without saying how its tests went/m);
  assert.match(out, /^✘ t\/side\.test\.mjs ended without saying how its tests went/m);
  assert.match(out, /^✘ t\/empty\.test\.mjs has no test$/m);
  assert.doesNotMatch(out, /✘ t\/a\.test/);
});

test('stopped by a signal of its own, it ends its files with it and is red', { skip: process.platform === 'win32' && 'Windows ends a process outright: it gets no signal to act on' }, async () => {
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    const r = fixture({ 'hangs.test.mjs': ["test('hangs', async () => { fs.writeFileSync('pid', String(process.pid)); await wait(60_000); });"], 'late.test.mjs': ["fs.writeFileSync('late', '');", ...OK] });
    let file = 0;
    try {
      const env = { ...process.env, NO_COLOR: '1' };
      delete env.NODE_TEST_CONTEXT;
      const p = spawn(process.execPath, ['tests.mjs', '--test-timeout=60000', '--test-concurrency=1', 't/*.test.mjs'], { cwd: r.dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      const ended = new Promise((done) => p.on('close', (code, by) => done({ code, by })));
      const pid = () => { try { return Number(fs.readFileSync(path.join(r.dir, 'pid'), 'utf8')); } catch { return 0; } };
      while (!(file = pid()) && p.exitCode === null) await new Promise((done) => setTimeout(done, 20));
      p.kill(signal);
      assert.deepEqual(await ended, { code: 1, by: null }, out);
      assert.throws(() => process.kill(file, 0), { code: 'ESRCH' }, `${signal}: the file it was running is still there`);
      file = 0;
      assert.match(out, new RegExp(`^✘ stopped by ${signal}: not every test ran$`, 'm'));
      assert.equal(fs.existsSync(path.join(r.dir, 'late')), false, 'and it starts no other');
    } finally { if (file) process.kill(file, 'SIGKILL'); r.done(); }
  }
});

test('files that vanish turn the run red: a pattern that finds none, a test file git tracks that no pattern finds, a list git cannot give in CI', () => {
  const none = ran({ 'a.test.mjs': OK }, { patterns: ['t/*.test.ts'] });
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /^✘ no test file matches t\/\*\.test\.ts$/m);
  const missed = ran({ 'a.test.mjs': OK, 'b.test.js': [] });
  assert.equal(missed.code, 1, missed.out);
  assert.match(missed.out, /^✘ git tracks test files that t\/\*\.test\.mjs does not find, so nothing runs them: t\/b\.test\.js$/m);
  const blind = (CI) => ran({ 'a.test.mjs': OK }, { env: { GIT_DIR: 'nowhere', CI } });
  assert.equal(blind('true').code, 1);
  const local = blind('');
  assert.equal(local.code, 0, local.out);
  assert.match(local.out, /^note: not a git checkout/m, 'elsewhere (an unpacked archive) it says so and goes on');
});

test('the files start in the order of their paths; the red ones are reported, and no test sees where', () => {
  const says = (n) => [`test('${n}', () => fs.appendFileSync('order', '${n} ' + (process.env.FLEET_TESTS_REPORT ?? 'unseen') + '\\n'));`];
  const { code, out, order, report } = ran({ 'c.test.mjs': says('c'), 'a.test.mjs': says('a'), 'b.test.mjs': [...says('b'), "test('is red', () => { throw new Error('no'); });"] });
  assert.equal(code, 1, out);
  assert.equal(order, 'a unseen\nb unseen\nc unseen\n');
  assert.deepEqual(report, { red: ['t/b.test.mjs'] });
});

test('a red test is said as it ends, while the file started before it still runs', () => {
  const { code, out } = ran({ 'a.test.mjs': ["test('takes its time', () => wait(1500));"], 'b.test.mjs': ["describe('a suite', () => { test('is red', () => { throw new Error('no'); }); });"] }, { atOnce: 2 });
  assert.equal(code, 1, out);
  const at = out.search(/^✘ t\/b\.test\.mjs: is red$/m);
  assert.ok(at >= 0 && at < out.indexOf('✔ takes its time'), out);
  assert.equal(out.match(/^✘/gm).length, 1, 'once: neither its suite nor its file again');
});

test('--some runs only the files it names, and one the patterns do not find is red, never silence', () => {
  const files = { 'a.test.mjs': OK, 'b.test.mjs': ["test('is red', () => { throw new Error('no'); });"] };
  const one = ran(files, { patterns: ['t/*.test.mjs', '--some=t/a.test.mjs'] });
  assert.equal(one.code, 0, one.out);
  assert.match(one.out, /^1 tests in 1 files; /m);
  const gone = ran(files, { patterns: ['t/*.test.mjs', '--some=t/a.test.mjs', '--some=t/c.test.mjs'] });
  assert.equal(gone.code, 1, gone.out);
  assert.match(gone.out, /^✘ t\/c\.test\.mjs is not a test file that t\/\*\.test\.mjs finds$/m);
});

test('the two scripts run every test file of the repository, each in one of them', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const found = [scripts.test, scripts['test:tools']].flatMap((s) => fs.globSync(/"([^"]+)"$/.exec(s)[1], { cwd: ROOT })).map((f) => f.replaceAll('\\', '/')).sort();
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && fs.existsSync(path.join(ROOT, f)));
  assert.ok(tracked.length > 200, `git lists them: ${tracked.length}`);
  assert.deepEqual(tracked.filter((f) => !found.includes(f)), []);
  assert.equal(new Set(found).size, found.length);
});
