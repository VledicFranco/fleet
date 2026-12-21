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
- A test that sees an event and then reads a session waits until the session shows what the event says: the node sends
  an event at once and a session's change in its next batch (`says` in `digest.spec.ts`).
- Leftover processes are ended only as CLAUDE.md ⛔ says (by exact pid, only your own run's), never `pkill -f claude`:
  the harness's `leftovers()` only lists them (README).
