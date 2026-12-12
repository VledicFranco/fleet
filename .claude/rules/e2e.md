---
paths:
  - "packages/e2e/**"
---
# The e2e suite
- Fake mode only, always: the harness (`src/harness.ts`) starts real hub and node processes in a `fleet-e2e-*` temp dir
  with fake-claude. Never click "use this computer's Claude login" (that adopts `~/.claude`); never read `~/.fleet`.
- `live.spec.ts` (`FLEET_LIVE=1`, real `claude`) spends tokens on the owner's account: the owner runs it, not an agent.
- A test that waits on the hub's "human is typing" window uses `humanWindowPassed()`, never a bare sleep.
- A flaky test is a bug: find the race and fix it (or the code), never add a retry. Record what you saw in the test's
  comment.
- Leftover processes are ended by exact pid or by their marker (`fleet-e2e-*`, `fake-claude-helper-*`), never
  `pkill -f claude`.
