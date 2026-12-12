# @fleet/keeper

`fleet-keeper`: the small process that keeps Fleet reachable while Fleet changes itself
([ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md)). It runs the hub, or a node, from a
**release** (an immutable copy of one commit of the Fleet repository, built on this computer) and switches to a new
release only after the new one has proved itself beside the old one (a canary). If the new one fails, the old one is
still there and takes over again. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)): it imports only
`@fleet/protocol` (the keeper channel); it starts the hub and the node through their bins, never imports them.

## Interface
- The process: `bin/fleet-keeper.mjs hub` or `bin/fleet-keeper.mjs node` (`npm run hub:keeper`, `npm run node:keeper`).
  It is configured by `FLEET_KEEPER_DATA`, `FLEET_KEEPER_REPO`, `FLEET_KEEPER_WATCH_MS`, `FLEET_RELEASE_BRANCH`, and
  by the same variables the hub or node it runs reads ([`docs/spec.md`](../../docs/spec.md) «Releases»). As `hub`, it
  listens on `FLEET_HUB_HOST:FLEET_HUB_PORT` in place of the hub.
- The keeper channel (`ToKeeper`, `FromKeeper` in `@fleet/protocol`): Node's IPC channel to the process it runs.
- `@fleet/keeper` (`src/index.ts`), for tests and tooling: the rules (`restartDelay`, `crashLoop`, `releasesToDelete`,
  `hubVerdict`, `startChain`, `validRef`) and `Releases`, `StateFile`.

## Boundary
It never reads a credential, never opens the hub's data, and never parses a request: a connection on the public port
is handed, unread, to the hub that is active (`pauseOnConnect`). It runs git (`fetch`, `rev-parse`, `archive`,
`merge-base`) on its repository with prompts off, `npm ci` when a release's dependencies are new, and the web UI's
build. Everything it writes is under `FLEET_KEEPER_DATA`: its state files and `releases/`.

## Ports
`Releases` (git, the filesystem, `npm`), `StateFile` (its state per role), `Child` (one process run from a release, with
its IPC channel), the clock. The decisions are pure functions in `rules.ts`.

## Domain
- **Hub** (`run/hub-keeper.ts`). A release request comes from the active hub (owner: any commit; supervisor: only one on
  `FLEET_RELEASE_BRANCH`). The keeper builds the release, starts a second hub from it and probes it (`/api/me` answers
  401, `/` serves the page). Then it routes the public port to the new hub. The old hub goes to standby: its sockets
  close with 1012, so nodes and browsers redial the new one at once. The keeper watches the new hub for
  `FLEET_KEEPER_WATCH_MS`: it must stay alive and have every node the old hub had (`hubVerdict`). Then it commits the
  release (the new hub starts the node rollout) and stops the old hub. Otherwise the old hub takes the port back.
- **Node** (`run/node-keeper.ts`). The daemon asks the keeper to build the release. Once its sessions are quiet, it
  exits with them saved. The keeper starts the new release and watches it: it must reach the hub and have every session
  it resumed running. Then the keeper commits the release; otherwise it stops it and starts the previous release, which
  resumes the same sessions.
- **Always:** a process that dies is restarted (`restartDelay`). A committed release that dies three times in two
  minutes (`crashLoop`) goes back to the one before. Only the newest releases and those in use are kept
  (`releasesToDelete`).

## Inside
`rules.ts` (pure) ← `releases/` (`releases.ts` build and resolve, `state.ts` what each role runs) ← `run/`
(`child.ts` one process and its channel, `hub-keeper.ts`, `node-keeper.ts`) ← `main.ts` (configuration, signals).

## Verification
`npm --workspace @fleet/keeper test`: the rules (`rules.test.ts`) and building, resolving and collecting releases in
a throwaway git repository (`releases/releases.test.ts`). `packages/e2e/tests/release.spec.ts` runs real keepers, hubs
and nodes. A good release reaches the hub and the node with no dropped request and no lost session. A hub that will not
start, a hub that dies after the switch and a node that fails its canary are each rolled back. The supervisor may
release only commits on the release branch.

## Observability
It logs to stderr with a `[fleet-keeper]` prefix (what runs, every switch, every rollback and why); the process it runs
logs to the same stream. Each step of a release is a `release.*` event recorded by the hub, and each step of a node's
update is a `node.update.*` event, in the timeline and in `GET /api/release`.

## Documentation
[ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md) (why), [`docs/spec.md`](../../docs/spec.md)
«Releases» (the contract), RFC 001 §9 O-9. The keeper is the one part a release cannot replace: change it rarely, and
restart it by hand (`npm run hub:keeper` again) when it does change.
