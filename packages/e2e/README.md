# @fleet/e2e

The end-to-end suite: real `fleet-hub` and `fleet-node` processes (each node a simulated computer with its own data
dir and workdir root), driven through the browser and the REST/WebSocket API, with fake-claude as Claude Code. It
is the proof that the components work together. Level 3 ([`architecture.md`](../../docs/standards/architecture.md)):
it sits above everything it drives and is imported by nothing.

## Interface
A suite has no programmatic interface. `npm run e2e` (builds the web UI, then `playwright test`), or one file:
`cd packages/e2e && npx playwright test tests/<file>.spec.ts`. `FLEET_E2E_KEEP=1` keeps the temp dirs and logs.
`npm run e2e:live` (opt-in, `FLEET_LIVE=1`) runs `tests/live.spec.ts` against the real `claude` and spends a few Haiku
turns; it adopts `FLEET_LIVE_CONFIG_DIR` (default `~/.claude`), so it is the owner's call, never an agent's.

## Boundary
Every run lives in a fresh `fleet-e2e-*` temp dir with its own hub data, node data dirs and workdir roots, on free
ports. The hub keeps its vault key in a file there (`FLEET_VAULT_KEY=file`), never in the OS keychain. It never reads or
writes `~/.fleet` or `~/.claude` in fake mode, and never clicks "use this computer's Claude
login" (that adopts `~/.claude`).

## Ports
The harness (`src/harness.ts`) starts processes through the packages' bins and talks to them over HTTP and
WebSocket with the owner token; `src/ui.ts` holds the browser helpers (open the fleet, open a session, read the xterm screen).

## Domain
The owner's journeys: open the fleet, add and log in accounts through the web terminal, start sessions, prompt, approve
permissions, trust folders, see usage, rotate an account that runs out, survive node, hub and crash restarts, run a
supervisor under grants and arbitration, keep secrets in the vault and give a session a browser, and leave no process
behind.

## Inside
`src/harness.ts` (the Fleet under test and its processes), `src/ui.ts` (browser helpers), `tests/*.spec.ts` (one
file per area: platform, sessions, rotation, durability, supervisor, ux, vault, hygiene, release, release-sessions, live), `playwright.config.ts`.

## Verification
It is the verification: 78 tests (`live.spec.ts` aside) on one worker; `tools/ci-local.sh` runs it before anything
reaches main, and GitHub's CI again after.

## Observability
Each spec's hub and node logs are in its temp dir (kept with `FLEET_E2E_KEEP=1`); failures keep a screenshot and a
trace in `test-results/` (`npx playwright show-trace …`).

## Documentation
Each spec's first lines say what it covers. A behaviour change gets a test here or a unit test in its package
(CLAUDE.md, Working rules); a new real Claude Code screen is first taught to fake-claude (`packages/fake-claude`).
Test processes are found and ended only by exact pid or by their `fleet-e2e-*` / `fake-claude-helper-*` marker, never
by a pattern that could match the owner's live Fleet.
