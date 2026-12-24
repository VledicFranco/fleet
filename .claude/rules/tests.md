---
paths:
  - "packages/**/*.test.ts"
  - "packages/**/*.testkit.ts"
  - "packages/harness/src/tests/kit.ts"
  - "packages/e2e/**"
  - "tools/**/*.test.mjs"
  - "tools/**/*.testkit.mjs"
---
# Tests and the clock
The computer is shared: a test may get a tenth of the CPU it gets alone, and must say the same.
- Wait for what must happen (`until`, `expect.poll`, an event), never for a time in which it should have. A fixed wait is
  only for what must **not** happen, after what would have brought it.
- A limit is one of two. It only ends a hang: 60 s or more, inside the test's own (180 s, tools 75 s, browser 300 s, a
  release's 600 s), its timer cleared, and shorter than what ends by itself what the test waits to see ended. Or it is
  the promise («at once», «within 2 s»): as short as that, and counted in looks, not by the clock (`until` in
  `typed.testkit.ts`, `soon` in `world.testkit.ts` and in the browser suite's `harness.ts`). A busy computer looks later
  and waits longer; a calm one still sees what comes late. A longer limit hides that: raise none that was never red, and
  break the code to see the test fail.
- Never assert on elapsed time where an order or a count says it: what came first, how often it was asked. Where time is
  the rule, move a clock the test holds (`t.mock.timers`, a `now` handed in, a frozen `Date.now`), or set a timer of
  the test's beside the code's: one process rings them in order, however late. A file whose tests wait for nothing outside
  their own process runs on a clock of its own, in a hundredth of the time (`packages/node/src/session/clock.testkit.ts`).
- A limit of the product's own ends a test's wait too (a hook's command gives up after 3 s, a release's watch ends). Hand it
  one no busy computer reaches, and hold it to its real length where no time passes (`packages/keeper/src/run/limits.test.ts`).
- Two timers in two processes have no order: a stand-in that must act before or after what the tested code times does so
  when it is told to (a file, a message), never some ms later.
- Work that must be cheap is measured in CPU time (`process.cpuUsage()`), not on the wall.
- Words typed into a terminal and their Enter are two reads only once the words are drawn: wait for them
  (`typeLine`, `packages/e2e/src/harness.ts`).
- What only a busy computer shows may be the product's: find which before you touch the test
  ([`local-ci.md`](../../docs/standards/local-ci.md), «How busy the computer was»).
