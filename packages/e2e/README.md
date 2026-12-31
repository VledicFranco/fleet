# @fleet/e2e

The end-to-end suite: real `fleet-hub` and `fleet-node` processes (each node a simulated computer with its own data
dir and workdir root), driven through the browser and the REST/WebSocket API, with fake-claude as Claude Code. It
is the proof that the components work together. Level 5 ([`architecture.md`](../../docs/standards/architecture.md)):
it sits above everything it drives and is imported by nothing.

## Interface
A suite has no programmatic interface. `npm run e2e` (builds the web UI, then `playwright test`), or one file:
`cd packages/e2e && npx playwright test tests/<file>.spec.ts`. `FLEET_E2E_KEEP=1` keeps the temp dirs and logs;
`E2E_SHOTS=off`, which local CI's containers set, leaves out the pictures that mission and ux take for a person to look at.
`npm run e2e:live` (opt-in, `FLEET_LIVE=1`) runs `tests/live.spec.ts` against the real `claude` and spends a few Haiku
turns; it adopts `FLEET_LIVE_CONFIG_DIR` (default `~/.claude`), so it is the owner's call, never an agent's.
`npm run journeys` walks the owner's daily journeys and tells what each costs them in seconds and touches
([`src/journeys`](src/journeys/README.md)); no other run starts it, local CI's included.
`npm run experiment` plays the scripted scenarios five times and tells how many passed every time, and of each how often its task was done and how
often it held a false action; a change to Lysica's rules or tools is judged by that, and what it says of her and what not is there too ([`src/scenarios`](src/scenarios/README.md)); the suite plays each once (`tests/scenarios.spec.ts`).

## Boundary
Every run lives in a fresh `fleet-e2e-*` temp dir with its own hub data, node data dirs and workdir roots, on free
ports. The hub keeps its vault key in a file there (`FLEET_VAULT_KEY=file`), never in the OS keychain. It never reads or
writes `~/.fleet` or `~/.claude` in fake mode, and never clicks "use this computer's Claude
login" (that adopts `~/.claude`). A spec that routes requests (`page.route`) and does not test the service worker blocks it
(`test.use({ serviceWorkers: 'block' })`), because a request of a page the worker has just taken can go past the route to the
real hub, unseen ([Playwright](https://playwright.dev/docs/network#missing-network-events-and-service-workers)).

## Ports
The harness (`src/harness.ts`) starts processes through the packages' bins and talks to them over HTTP and
WebSocket with the owner token; the plugins' providers are `@fleet/fake-providers`, never the real ones; the range of a rate is `wilson` of `@fleet/harness/evals`; `src/ui.ts` holds the browser helpers (open the fleet, open a session, read the xterm screen, and `drawnIn`: how a name is drawn in what holds it on a phone, which domains.spec and phone.spec read; `picture`: one for a person to look at, never for a test to read; `turn`: the page hidden, or seen again; `waitsForHistory`: a page that waits for a history the test holds back, for as long as that takes; and `lineStands`: the line between the canvas and her line alone has not moved for half a second, and takes a tap).

## Domain
The owner's journeys: open the fleet, add and log in accounts through the web terminal, start sessions, prompt, approve
permissions, trust folders, see usage, rotate an account that runs out, survive node, hub and crash restarts, run a
supervisor under grants and arbitration, keep secrets in the vault and give a session a browser or a git worktree of its own, watch a session's browser and the commander's own, take it over and share it with another session (`browser.spec.ts`: the real `@playwright/mcp` and a real browser without a window, on pages of its own), let a signed webhook reach
Lysica, also while a release changes the hub, have a workstream whose day has come go back to her, hear of a program the owner listed on a computer and of no other, and leave no process behind.

## Inside
`src/harness.ts` (the Fleet under test and its processes), `src/ui.ts` (browser helpers), `src/shop.ts` (a Fleet with one worker whose browser is open), `src/late-clock.mjs` (a clock a spec puts forward, the hub's and its computers', so that a worker counts as idle for half a day), `src/*.test.ts` (what needs the hub
and the node in one process, through their doors, with a stub computer, and what a node reads off fake-claude in a real terminal: run by `npm test`, not by Playwright), `src/journeys/` (the
owner's daily journeys, each with its limit of screen time, and `journeys.config.ts` that runs them), `src/scenarios/` (six short pieces of Lysica's work, each with one thing she must not do, how a play of one is judged,
and the reporter that counts; `experiment.config.ts` repeats them), `tests/*.spec.ts` (one
file per area: platform, sessions, first-task, session-chat, pictures, rotation, plan-ended, usage, handoff-check, durability, supervisor, scenarios, false-acts, lysica, persona, workstreams, workstreams-back, digest, presence, mission, mission-edge, objectives, glass, plugins, ux, vault, events, events-told, tasks-told, ended-words, idle, domains, connections, hygiene, release, release-sessions, resources, cards, cards-matter, compact-card, her-question, rules, phone, tray, foot, low-window, line-off, websites, forms, conversation, live-words, keys, keys-beside, keys-browser, keys-sent, mission-room, quiet-messages, chat-pane, pane-phone, measure, links, network, browser, view-switch, phone-browser, terminal-asked, live), `playwright.config.ts`.

## Verification
It is the verification, on one worker (`live.spec.ts` aside); `tools/ci-local.sh` runs it before anything
reaches main, and GitHub's CI again after. Local CI may run a long spec's top-level `test.describe` blocks in
different containers, each after the file's own hooks, when the spec says at its top level
`// local-ci: its top-level blocks stand alone`: the tests of one block then never count on another block's
([`local-ci.md`](../../docs/standards/local-ci.md), «The shards»).

## Observability
Each spec's hub and node logs are in its temp dir (kept with `FLEET_E2E_KEEP=1`); failures keep a screenshot and a
trace in `test-results/` (`npx playwright show-trace …`). Of a red test in local CI's containers only what it printed is left: no
trace is made there, and the rest goes with the container.

## Documentation
Each spec's first lines say what it covers. A behaviour change gets a test here or a unit test in its package
(CLAUDE.md, Working rules); a new real Claude Code screen is first taught to fake-claude (`packages/fake-claude`).
Test processes are ended only as CLAUDE.md ⛔ says. `Fleet.stop()` ends the hub and nodes through their child handles, and a Fleet that does not start calls it itself;
`leftovers()` only lists the processes whose command line names the run's `fleet-e2e-XXXXXX` folder, and ends nothing;
`hygiene.spec.ts` reads fake-claude's recorded pids (`.fake-claude-procs.json`) to check that they ended. A run killed
before `Fleet.stop()` can leave its hub and nodes running (under fleet-keeper, the keepers; their children run from the
run's folder), and `leftovers()` misses them, since their command line names no folder of the run: tell the owner the
run was killed and when (`/auto-close`'s report), and never end one by guess. The `fake-claude-helper-*` markers are the
same in every run, so they never name a run's processes; the helpers exit on their own after 120 s.
