// Local CI's unit and tools steps (`npm test`, `npm run test:tools`, the root package.json's scripts): a test that never
// ends fails by its name within the script's --test-timeout, and a file whose process a test left open still ends,
// failing with what holds it (tools/ci/unit-guard.mjs), so the step never waits for its own time limit with nothing named,
// and a child process it still ran ends with it; a file whose tests passed, with only work that ends by itself still going
// on, however long, ends green, and a helper a test forks is left alone.
// Checked on fixtures in a temp dir, run as the scripts run them, with the test limit cut to 3 s and the guard's wait to 1 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS } from './plan.mjs';

const { scripts } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const guard = fs.readFileSync(new URL('./unit-guard.mjs', import.meta.url), 'utf8');
const ciLocal = fs.readFileSync(new URL('../ci-local.sh', import.meta.url), 'utf8');
const WAIT = /^const LINGER_MS = 10_000;$/m;
/** What both scripts run, which loads the guard into every file's process. */
const TESTS = fs.readFileSync(new URL('./tests.mjs', import.meta.url), 'utf8');
const TEST_FILE = new RegExp(/^const TEST_FILE = \/(.+)\/;$/m.exec(guard)?.[1] ?? '(?!)');

/** How long after it started every process of a run started here ends by itself, whatever becomes of this one. */
const BOUND_MS = 60_000;

/**
 * Runs node with `args` (the test runner, for the fixtures) in `cwd`; one still running after `ms` is ended with every
 * process it started. Each process of the run (the runner, each file's, a helper a file forks: they inherit its
 * --import) also ends by itself, with code 3, `bound` ms after it started. On POSIX the runner has a session of its own,
 * so a TERM or a Ctrl-C to this process's group (the step's limit, the one running it) never reaches it, and nothing
 * ends it once this process is killed outright: were the guard broken, a fixture's timer would keep it running.
 */
function runner(args, cwd, ms, bound = BOUND_MS) {
  return new Promise((resolve) => {
    const env = { ...process.env, NO_COLOR: '1' };
    delete env.NODE_TEST_CONTEXT; // set by the runner of this file: the one started here is a runner of its own
    const ends = `data:text/javascript,${encodeURIComponent(`setTimeout(() => process.exit(3), ${bound}).unref();`)}`;
    const p = spawn(process.execPath, ['--import', ends, ...args], { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    const timer = setTimeout(() => {
      if (p.exitCode !== null || p.signalCode !== null) return; // ended meanwhile: its id may be another's now
      out += '\n(still running: ended by the test)';
      // On Windows by the handle node holds, so this very process, never one that took its id; the files' processes go
      // with it: libuv puts each process it starts in a job that ends them all when the process that started them ends.
      if (process.platform === 'win32') p.kill('SIGKILL');
      else { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* the group is gone */ } }
    }, ms);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

test('every unit and tools test has a time limit of its own, far under its step\'s in either runner, and every file is guarded', () => {
  assert.match(guard, WAIT, 'a file may run on with no test running for 10 s');
  for (const [name, run, script] of [['unit tests', 'npm test', scripts.test], ['tools tests', 'npm run test:tools', scripts['test:tools']]]) {
    const limitMs = Number(/--test-timeout=(\d+)/.exec(script)?.[1]);
    assert.ok(limitMs > 0, `${run} sets --test-timeout: ${script}`);
    // The step's own limit in containers (tools/ci/plan.mjs) and one step after another (tools/ci-local.sh): two separate
    // tables, so both are read here.
    const plan = CHECKS.find((c) => c.name === name);
    const line = new RegExp(`^step (\\d+) "${name}" (.+)$`, 'm').exec(ciLocal);
    for (const [runner, step] of [['containers', plan], ['ci-local.sh', line && { limit: Number(line[1]), run: line[2] }]]) {
      assert.equal(step?.run, run, `${runner} runs its ${name} step with ${run}`);
      assert.ok(limitMs <= (step.limit * 1000) / 4, `${run}: a hung test fails within a quarter of the step's own limit in ${runner} (${step.limit} s)`);
    }
    assert.match(script, /(^|&& )node tools\/ci\/tests\.mjs --test-timeout=/, `${run} runs its files through tools/ci/tests.mjs, last: nothing after it can turn its red green`);
    // The guard arms only in a process whose main module is a test file: every file the script names is one.
    const files = /tests\.mjs [^"]*"([^"]+)"$/.exec(script)?.[1];
    assert.ok(files, `${run} names its files last, in one quoted pattern: ${script}`);
    assert.match(files.replaceAll('*', 'a'), TEST_FILE, `${run}: the guard arms in every file of ${files}`);
    // It ends a file at once, but under load it lost a file's last results on their way to the runner, with no failure.
    assert.doesNotMatch(script, /--test-force-exit/);
  }
  assert.match(TESTS, /execArgv: \[\.\.\.o\.import, new URL\('\.\/unit-guard\.mjs', import\.meta\.url\)\.href\]\.flatMap/, 'each file\'s process loads the guard');
  assert.doesNotMatch(TESTS, /forceExit|isolation/, 'and never ends at once with results on their way, nor shares a process');
});

test('the page of local CI names the longest time a unit test gives itself', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  // As it stands on the test's own line, behind its name.
  const own = fs.globSync('packages/*/src/**/*.test.ts', { cwd: root }).flatMap((file) => [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/^\s*(?:test|it)\(.*, \{[^{}\n]*\btimeout: ([\d_]+)[^{}\n]*\}, (?:async )?\(/gm)].map((m) => Number(m[1].replaceAll('_', ''))));
  assert.ok(own.length > 5, `found ${own.length}`);
  assert.equal(Number(/`timeout`\s+wins;\s+the\s+largest\s+today\s+is\s+(\d+)\s+s\./.exec(fs.readFileSync(path.join(root, 'docs/standards/local-ci.md'), 'utf8'))?.[1]) * 1000, Math.max(...own));
});

test('a test that never ends fails by its name, a file a test left open ends and says what holds it, and only then', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-unit-step-'));
  try {
    // Those that must pass have 40 s of their own: only what must be cut meets the 3 s below, however busy the computer is.
    const files = {
      'hangs.test.mjs': [
        "import { test } from 'node:test';",
        "test('ends', () => {});",
        "test('never ends', () => new Promise(() => { setInterval(() => {}, 1000); }));",
        "test('runs after it', { timeout: 40_000 }, () => {});",
      ],
      'fails.test.mjs': [
        "import { test } from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import http from 'node:http';",
        "test('fails with its server open', async () => {",
        "  const server = http.createServer();",
        "  await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  assert.equal(1, 2);",
        "  server.close();",
        "});",
      ],
      // Passes, but leaves a server open, with the timers mocked: the guard keeps the real clock it took.
      'leaks.test.mjs': [
        "import { mock, test } from 'node:test';",
        "import http from 'node:http';",
        "test('passes with its server open', { timeout: 40_000 }, async () => {",
        "  const server = http.createServer();",
        "  await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  mock.timers.enable({ apis: ['setTimeout'] });",
        "});",
      ],
      // These two close all they open, some of it later than the guard's wait: after a subtest, in the file's after,
      // in an afterEach and a t.after. The first one's tests together also take longer than the limit, each less.
      'slow.test.mjs': [
        "import { after, test } from 'node:test';",
        "import http from 'node:http';",
        "const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
        "const shared = http.createServer();",
        "await new Promise((r) => shared.listen(0, '127.0.0.1', r));",
        "after(() => shared.close());",
        "test('works on 1.5 s after its subtest', { timeout: 40_000 }, async (t) => { await t.test('a subtest', () => {}); await wait(1500); });",
        "test('takes 2 s', { timeout: 40_000 }, () => wait(2000));",
      ],
      'cleans.test.mjs': [
        "import { afterEach, test } from 'node:test';",
        "import http from 'node:http';",
        "const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
        "afterEach(() => wait(1200));",
        "test('closes its server 1.2 s after it ends, after the afterEach', { timeout: 40_000 }, async (t) => {",
        "  const server = http.createServer();",
        "  await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  t.after(async () => { await wait(1200); server.close(); });",
        "});",
      ],
      // Leaks nothing, but a suite's before, outside any test, outlasts the wait after the test before it: the guard
      // cannot tell it from a leak. The file is red, never green with a test missing, and the message says it may be either.
      'suite.test.mjs': [
        "import { before, describe, test } from 'node:test';",
        "const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
        "test('ends before a slow suite', { timeout: 40_000 }, () => {});",
        "describe('a suite whose before outlasts the wait', () => {",
        "  before(() => wait(1500));",
        "  test('never runs', () => {});",
        "});",
      ],
      // A cleanup that fails skips the hooks after it: one that throws, one that never ends (cut at the test's limit),
      // and a suite's afterEach that throws. Each leaves something open, and each file still ends, red and named.
      'throws.test.mjs': [
        "import { test } from 'node:test';",
        "import http from 'node:http';",
        "test('its cleanup throws before it closes its server', async (t) => {",
        "  const server = http.createServer();",
        "  await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  t.after(() => { throw new Error('locked'); });",
        "  t.after(() => server.close());",
        "});",
      ],
      'stalls.test.mjs': [
        "import { test } from 'node:test';",
        "test('its cleanup never ends', (t) => { t.after(() => new Promise(() => { setInterval(() => {}, 1000); })); });",
      ],
      'suite-hooks.test.mjs': [
        "import { afterEach, describe, test } from 'node:test';",
        "import http from 'node:http';",
        "describe('a suite whose afterEach throws', () => {",
        "  afterEach(() => { throw new Error('locked'); });",
        "  test('leaves its server open', async () => {",
        "    const server = http.createServer();",
        "    await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  });",
        "});",
      ],
      // These two pass and leave nothing open, but work that ends by itself goes on after them for longer than the wait:
      // file requests one after another, as tsx's cache upkeep does after a file's tests, and work node does not list
      // (hashing on its thread pool). Each file ends by itself once it is done, green.
      'reads.test.mjs': [
        "import { test } from 'node:test';",
        "import fs from 'node:fs';",
        "test('passes, its file reading on for 2.5 s', { timeout: 40_000 }, () => {",
        "  const end = Date.now() + 2500;",
        "  const next = () => { if (Date.now() < end) fs.stat('.', next); else fs.writeSync(2, 'reads.test.mjs: done reading\\n'); };",
        "  next();",
        "});",
      ],
      'hashes.test.mjs': [
        "import { test } from 'node:test';",
        "import crypto from 'node:crypto';",
        "import fs from 'node:fs';",
        "test('passes, its file hashing on for 2.5 s', { timeout: 40_000 }, () => {",
        "  const end = Date.now() + 2500;",
        "  const next = () => { if (Date.now() < end) crypto.pbkdf2('a', 'b', 1000, 32, 'sha256', next); else fs.writeSync(2, 'hashes.test.mjs: done hashing\\n'); };",
        "  next();",
        "});",
      ],
      // Passes, reads on for 1.5 s, then starts a timer it never stops: the guard, finding only I/O in flight at its first
      // look, looks again, and ends the file red, naming the timer.
      'rearms.test.mjs': [
        "import { test } from 'node:test';",
        "import fs from 'node:fs';",
        "test('passes, reads on for 1.5 s, then starts a timer it never stops', { timeout: 40_000 }, () => {",
        "  const end = Date.now() + 1500;",
        "  const next = () => { if (Date.now() < end) fs.stat('.', next); else setInterval(() => {}, 1000); };",
        "  next();",
        "});",
      ],
      // Passes, but leaves a child process running (it writes to a file, and would end by itself only after 30 s): the
      // guard names it, and ends it with the file, so nothing the file started outlives it.
      'spawns.test.mjs': [
        "import { test } from 'node:test';",
        "import { spawn } from 'node:child_process';",
        "import fs from 'node:fs';",
        "test('passes with its child running', { timeout: 40_000 }, async () => {",
        "  spawn(process.execPath, ['-e', \"setInterval(() => require('fs').appendFileSync('beats', '.'), 50); setTimeout(() => process.exit(), 30000);\"], { stdio: 'ignore' });",
        "  while (!fs.existsSync('beats')) await new Promise((r) => setTimeout(r, 20));",
        "});",
      ],
      // Forks a helper, which inherits the file's flags and environment, the guard's among them, and ends by itself: the
      // guard stays out of it, so it writes nothing to its output (the runner reads the file's output as its results).
      'forks.test.mjs': [
        "import { test } from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { fork } from 'node:child_process';",
        "test('forks a helper that ends by itself and writes nothing', { timeout: 40_000 }, async () => {",
        "  const child = fork('./helper.mjs', { silent: true });",
        "  let out = '';",
        "  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });",
        "  const code = await new Promise((r) => child.on('close', r));",
        "  assert.equal(code, 0);",
        "  assert.equal(out.length, 0, `it wrote ${JSON.stringify(out.slice(0, 60))}…`);",
        "});",
      ],
      // Passes, but leaves a server open while it reads on for ever: what it reads neither hides the server nor is named.
      'reads-leaks.test.mjs': [
        "import { test } from 'node:test';",
        "import fs from 'node:fs';",
        "import http from 'node:http';",
        "test('passes with its server open, reading on', { timeout: 40_000 }, async () => {",
        "  const server = http.createServer();",
        "  await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "  const next = () => fs.stat('.', next);",
        "  next();",
        "});",
      ],
      // A subtest cut before it reaches the hooks: its test's time runs out while the test's before runs, and the subtest
      // goes on to the beforeEach hooks with its signal already aborted. The wait the test's end started goes on, and the file, left
      // open, ends red, naming the test.
      'cut.test.mjs': [
        "import { test } from 'node:test';",
        "import http from 'node:http';",
        "const server = http.createServer();",
        "await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "test('its time runs out while its before runs', { timeout: 300 }, async (t) => {",
        "  t.before(() => new Promise((r) => t.signal.addEventListener('abort', () => setTimeout(r, 100))));",
        "  await t.test('waits for that before', () => {});",
        "});",
      ],
    };
    for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), lines.join('\n'));
    fs.writeFileSync(path.join(dir, 'unit-guard.mjs'), guard.replace(WAIT, 'const LINGER_MS = 1000;'));
    fs.writeFileSync(path.join(dir, 'tests.mjs'), TESTS);
    fs.writeFileSync(path.join(dir, 'helper.mjs'), "process.send('ready', () => process.disconnect());");
    // Every file at once, whatever the host's number of CPUs: the time bound below measures the guard, not the host.
    const args = ['tests.mjs', '--test-timeout=3000', `--test-concurrency=${Object.keys(files).length}`, '*.test.mjs'];
    const t0 = Date.now();
    const { code, out } = await runner(args, dir, 65_000);
    const took = Date.now() - t0;
    // A file the guard missed runs until its bound: any time under that is how busy this computer is.
    assert.ok(took < BOUND_MS, `the run ended in ${took} ms:\n${out}`);
    assert.equal(code, 1, out);
    const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const said = (file, last, held) => new RegExp(`${literal(file)}: no test has run for 1 s since «${literal(last)}» ended, and its process still runs, held by ${held}: one of its tests left it open, or a timed-out test's cleanup or work outside a test \\(a suite's before or after\\) took longer than 1 s`);
    assert.match(out, /✖ never ends \([\d.]+ms\)\r?\n\s+'test timed out after 3000ms'/, out);
    assert.match(out, /✔ runs after it/, out);
    assert.match(out, said('hangs.test.mjs', 'runs after it', 'Timeout'), out);
    assert.match(out, /✖ fails with its server open \([\d.]+ms\)\r?\n\s+AssertionError/, out);
    assert.match(out, said('fails.test.mjs', 'fails with its server open', 'TCPServerWrap'), out);
    assert.match(out, /✔ passes with its server open/, out);
    assert.match(out, said('leaks.test.mjs', 'passes with its server open', 'TCPServerWrap'), out);
    assert.match(out, /✖ leaks\.test\.mjs \([\d.]+ms\)/, out);
    assert.match(out, /✔ works on 1\.5 s after its subtest \(/, out);
    assert.match(out, /✔ takes 2 s \(/, out);
    assert.match(out, /✔ closes its server 1\.2 s after it ends, after the afterEach \(/, out);
    assert.doesNotMatch(out, /(slow|cleans|reads|hashes|forks)\.test\.mjs: no test has run/, out);
    assert.match(out, /✔ passes, reads on for 1\.5 s, then starts a timer it never stops \(/, out);
    assert.match(out, said('rearms.test.mjs', 'passes, reads on for 1.5 s, then starts a timer it never stops', 'Timeout'), out);
    assert.match(out, /✖ rearms\.test\.mjs \([\d.]+ms\)/, out);
    assert.match(out, /✔ forks a helper that ends by itself and writes nothing \(/, out);
    assert.match(out, /✔ passes with its child running \(/, out);
    assert.match(out, said('spawns.test.mjs', 'passes with its child running', 'ProcessWrap'), out);
    assert.match(out, /spawns\.test\.mjs: ended the child process it still ran: \d+ \(.+\)$/m, out);
    assert.match(out, /✖ spawns\.test\.mjs \([\d.]+ms\)/, out);
    // The child the guard ended runs no more: what it writes stops growing.
    const beats = () => fs.statSync(path.join(dir, 'beats')).size;
    const written = beats();
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(beats(), written, 'the child spawns.test.mjs left running ended with it');
    assert.match(out, /✔ passes, its file reading on for 2\.5 s \(/, out);
    assert.match(out, /^reads\.test\.mjs: done reading$/m, out);
    assert.match(out, /✔ passes, its file hashing on for 2\.5 s \(/, out);
    assert.match(out, /^hashes\.test\.mjs: done hashing$/m, out);
    assert.match(out, /✔ passes with its server open, reading on \(/, out);
    assert.match(out, said('reads-leaks.test.mjs', 'passes with its server open, reading on', 'TCPServerWrap'), out);
    assert.match(out, /✖ reads-leaks\.test\.mjs \([\d.]+ms\)/, out);
    assert.match(out, /✔ ends before a slow suite \(/, out);
    assert.match(out, said('suite.test.mjs', 'ends before a slow suite', 'Timeout'), out);
    assert.match(out, /✖ suite\.test\.mjs \([\d.]+ms\)/, out);
    assert.doesNotMatch(out, /never runs/, out);
    assert.match(out, /✖ its cleanup throws before it closes its server \([\d.]+ms\)\r?\n\s+Error: locked/, out);
    assert.match(out, said('throws.test.mjs', 'its cleanup throws before it closes its server', 'TCPServerWrap'), out);
    assert.match(out, /✖ its cleanup never ends \([\d.]+ms\)\r?\n\s+'test timed out after 3000ms'/, out);
    assert.match(out, said('stalls.test.mjs', 'its cleanup never ends', 'Timeout'), out);
    assert.match(out, /✖ leaves its server open \([\d.]+ms\)\r?\n\s+Error: locked/, out);
    assert.match(out, said('suite-hooks.test.mjs', 'a suite whose afterEach throws > leaves its server open', 'TCPServerWrap'), out);
    assert.match(out, /✖ its time runs out while its before runs \([\d.]+ms\)\r?\n\s+'test timed out after 300ms'/, out);
    assert.match(out, /✖ waits for that before \([\d.]+ms\)\r?\n\s+'test did not finish before its parent and was cancelled'/, out);
    assert.match(out, said('cut.test.mjs', 'its time runs out while its before runs', 'TCPServerWrap'), out);
    // Every result reached the runner: the fourteen that pass (a subtest among them), the four failed tests and the five
    // files ended by the guard (four passed but were left open, one was still in a suite's before), the three cut (two at
    // their time limit, one of them with its subtest).
    assert.match(out, /ℹ tests 26\r?\nℹ suites 1\r?\nℹ pass 14\r?\nℹ fail 9\r?\nℹ cancelled 3/, out);
  } finally {
    // On Windows the processes the test ended let go of the folder a moment after the runner's end: EPERM until then.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('every process a run started here ends by itself within its bound, with nothing else to end it', async () => {
  const { code, out } = await runner(['-e', 'setInterval(() => {}, 1000)'], os.tmpdir(), 30_000, 500);
  assert.equal(code, 3, `ended by its bound, not by the runner's 30 s: ${out}`);
});
