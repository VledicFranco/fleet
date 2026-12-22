// Loaded into every test file's process by the root package.json's `npm test` and `npm run test:tools` (--import). Once
// a file's tests are all done, its process ends by itself; still running LINGER_MS later, held by something a test
// started and never closed (a server, a socket, a timer, a child), the file fails, saying what holds it and which test
// ran last, instead of holding local CI's step to its own time limit with nothing named; a child process it still runs
// is ended with it, so nothing it started outlives it. Node's --test-force-exit would end the file at once, but under
// load it lost the last results of a file on their way to the runner, with no failure (docs/standards/local-ci.md).
// Only what stays open until someone closes it counts: a handle or a timer, as node lists them. I/O in flight (a file
// read, a lookup, a write) ends by itself, so the guard waits for it, however slow. tsx is one: once it compiles a file
// anew, it reads its whole cache folder to drop old entries, and with a large cache that held a file's process 60 s
// after its last test. The guard also waits for what node does not list (a hash or a zip on its thread pool, a DNS
// query, a worker thread): it cannot say what that is, so it never calls it a leak. The step's own limit stops either
// one if it never ends.
// The wait starts whenever no test runs and the last one is over. Node aborts a test's signal once its run is over, its
// afterEach and t.after hooks included, whether they passed, threw or timed out (a hook that fails skips the hooks after
// it, so an after hook of ours could be skipped; that abort cannot). A test that times out is aborted at once, before its
// hooks: its cleanup then has LINGER_MS too. Work outside any test after one (a suite's `before` or `after`, the file's
// `after`) holding a handle or a timer must also take less than LINGER_MS: the guard cannot tell it from a leak, and
// fails the file with the tests not yet run missing, red and saying it may be either.
// Only in the processes node's runner starts for the files (NODE_TEST_CONTEXT=child…, a test file as the main module),
// never in the runner itself, nor in a helper a test forks: it inherits the file's flags and environment, and with the
// guard in it, node:test would write a run's results of its own into the file's output, which the runner reads.
import fs from 'node:fs';

/** How long a file's process may run on with no test running. */
const LINGER_MS = 10_000;
/** The test files the root package.json's scripts run (tools/ci/unit.test.mjs checks that the two agree). */
const TEST_FILE = /\.test\.(ts|mjs)$/;

if (process.env.NODE_TEST_CONTEXT?.startsWith('child') && TEST_FILE.test(process.argv[1] ?? '')) {
  // Taken now: a test may mock the timers or stub process.exit or a child's kill.
  const { setTimeout: later, clearTimeout: cancel } = globalThis;
  const exit = process.exit.bind(process);
  const resources = process.getActiveResourcesInfo.bind(process);
  const requests = process._getActiveRequests.bind(process);
  const handles = process._getActiveHandles.bind(process);
  const { beforeEach } = await import('node:test');
  const { ChildProcess } = await import('node:child_process');
  const { kill } = ChildProcess.prototype;
  /** What holds the process and stays until closed: node lists the requests (I/O in flight) first, then the rest. */
  const open = () => resources().slice(requests().length);
  // What the process holds for itself (its own output) is not what a test left.
  void [process.stdout, process.stderr];
  const own = open();
  let running = 0;
  let last = '';
  let timer;
  const wait = () => {
    timer = later(linger, LINGER_MS);
    timer.unref(); // a process that ends by itself is never kept for it
  };
  function linger() {
    const held = open();
    for (const r of own) { const i = held.indexOf(r); if (i >= 0) held.splice(i, 1); }
    if (!held.length) return wait(); // only I/O in flight, or what node does not list: never called a leak
    const s = LINGER_MS / 1000;
    fs.writeSync(2, `\n${process.argv[1]}: no test has run for ${s} s since «${last}» ended, and its process still runs, held by ${held.join(', ')}: one of its tests left it open, or a timed-out test's cleanup or work outside a test (a suite's before or after) took longer than ${s} s\n`);
    // A child the file still runs would outlive it where nothing else ends it (a native run on Linux or macOS; libuv's
    // job ends it on Windows, the step's process group in ci-local.sh). Ended by the handle node holds for it: that very
    // process, never one that took its id, since a child is not reaped while its handle is held.
    const ended = [];
    for (const h of handles()) {
      if (!(h instanceof ChildProcess)) continue;
      try { if (kill.call(h, 'SIGKILL')) ended.push(`${h.pid} (${h.spawnfile})`); } catch { /* one it cannot end stops no other, nor the exit */ }
    }
    if (ended.length) fs.writeSync(2, `${process.argv[1]}: ended the child process${ended.length > 1 ? 'es' : ''} it still ran: ${ended.join(', ')}\n`);
    exit(1);
  }
  // Every test and subtest counts in here (ours is the first beforeEach of each) and out when its signal aborts. One cut
  // before it got here (its parent ended while a `before` of the parent's ran) never counts in, since its abort is over,
  // and leaves the wait its parent's end started running: no test runs.
  beforeEach((t) => {
    if (t.signal.aborted) return;
    cancel(timer);
    running++;
    t.signal.addEventListener('abort', () => {
      last = t.fullName;
      if (--running === 0) wait();
    }, { once: true });
  });
}
