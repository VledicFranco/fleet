// A test whose clock is its own: the time a session waits passes only once everything due before it is done, so what a test says does not
// turn on how busy the computer is, and a wait of ten seconds takes a few hundredths of one.
import { test as real, type TestContext } from 'node:test';

/** The real one, whatever a test's mocks replace. */
const turn = setImmediate;
/** Longer than any wait of a session (an Enter is held 10 minutes at most): a test that asks for more time waits for what never comes. */
const MOST_MS = 15 * 60_000;

/**
 * A test of a file whose tests all run one after another (the clock is the whole process's), and touch nothing outside it: a child, a socket
 * or a file read behind a promise takes real time, which this clock runs ahead of. A millisecond passes (`setTimeout`, `Date`,
 * `performance.now`) each time the event loop has nothing left to do in the one before it.
 */
export function test(name: string, f: (t: TestContext) => void | Promise<void>): void {
  real(name, async (t) => {
    let passed = 0, over = false;
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    // A timer without a delay, as xterm sets them, or with one that is over rings after 1 ms, as node's own do: node's mock loses its order over it.
    const mocked = setTimeout;
    globalThis.setTimeout = ((g: () => void, ms?: number) => mocked(g, ms !== undefined && ms >= 1 ? ms : 1)) as typeof setTimeout;
    t.mock.method(performance, 'now', () => passed);
    const done = (async () => { try { await f(t); } finally { over = true; } })();
    for (; !over && passed < MOST_MS; passed++) {
      await new Promise<void>((r) => { turn(() => r()); });
      t.mock.timers.tick(1);
    }
    if (!over) throw new Error(`it still waits after ${MOST_MS / 60_000} minutes of its clock`);
    await done;
  });
}
