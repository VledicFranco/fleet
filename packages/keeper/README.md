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
- `@fleet/keeper` (`src/index.ts`), for tests and tooling: the rules (`restartDelay`, `startAgainAfterRefusal`,
  `crashLoop`, `afterCrashLoop`, `buildEnv`, `childEnv`, `releasesToDelete`, `hubVerdict`, `startChain`, `validRef`,
  `label`) and `Releases`, `StateFile`.

## Boundary
It never reads a credential, never opens the hub's data, and never parses a request: a connection on the public port
is handed, unread, to the hub that is active (`pauseOnConnect`), and closed if that hub ends before it took it. It runs
git with prompts off (`fetch`, `rev-parse`, `archive` on its repository; `ls-remote` from outside it, at the URL each remote had when the keeper started:
`pinRemotes`), `npm ci` when a release's dependencies are new, and the web
UI's build. A release's workspace links must be relative and inside it (`linksLeavingRelease`): dependencies whose
links are absolute are not cloned, and an `npm ci` that makes them fails the build. npm links workspaces with absolute
junctions on Windows, so the keeper refuses to start there (`unsupportedPlatform`). Those build tools get an allowlisted environment (`buildEnv`): no Claude, Gemini or Fleet credential in
the keeper's own environment reaches them (P-3), and git ignores replace refs and grafts. They run in their own process
groups, which end when each tool exits and when the keeper stops; a keeper killed hard (SIGKILL) leaves one to run
to its own end (`releases/procs.ts`). The hub or node it runs gets the
keeper's environment minus the Claude credentials (`childEnv`): they need their own settings. Everything it writes is under `FLEET_KEEPER_DATA`: its state files and `releases/`.
What it cannot stop: anything running as the same user can write to `releases/`, to the checkout the keeper runs from
(and clones dependencies from), or to the keeper itself. The release branch check holds the API, not the disk.
Dependency files shared between releases are read-only (ADR-011): a stray write in place fails with `EACCES` instead
of changing the release a rollback would go back to.

## Ports
`Releases` (git, the filesystem, `npm`), `StateFile` (its state per role), `Child` (one process run from a release, with
its IPC channel), the clock. The decisions are pure functions in `rules.ts`.

## Domain
- **Hub** (`run/hub-keeper.ts`). A release request comes from the active hub (owner: any commit; supervisor, when the
  owner allows it, only the current tip of `FLEET_RELEASE_BRANCH`, which a remote branch reads from the remote
  itself). The keeper builds the release, starts a second hub from it and probes it (`/api/me` answers
  401, `/` serves the page). Then it routes the public port to the new hub. The old hub goes to standby: its sockets
  close with 1012, so nodes and browsers redial the new one at once. The keeper watches the new hub for
  `FLEET_KEEPER_WATCH_MS`: it must stay alive and then have every node the old hub had (`hubVerdict`; nodes get 10 s
  more, since the old hub first finishes the calls in flight on their links). Then it commits the
  release (the new hub starts the node rollout) and stops the old hub. Otherwise the old hub takes the port back, and the
  new one stands by 7 s before it is stopped, so a request on its way to it is answered; another release may be asked for
  meanwhile.
  Every release it starts ends with a word to a hub (`run/teller.ts`): what it tells while no hub has the port waits for
  the next one, and each hub that gets the port is told again how the last ones ended, which it records once.
  With the commit it tells the new hub what the release changes against the one it replaced (`Releases.changes`: commit
  subjects and counts, read with git during the watch; null never holds a release up).
- **Node** (`run/node-keeper.ts`). The daemon asks the keeper to build the release. Once its sessions are quiet, it
  exits with them saved (whatever its exit code). The keeper starts the new release and watches it: it must reach the hub and have every session
  it resumed running. Then the keeper commits the release; otherwise it stops it and starts the previous release, which
  resumes the same sessions and is told why once it is up, however many starts that takes.
- **Always:** a process that dies is restarted (`restartDelay`). A committed release that dies three times in two
  minutes (`crashLoop`) goes back once (`afterCrashLoop`): to the one before if it is built here, else the checkout.
  The hub that then runs, or one started because the committed release would not, is told as of any rollback.
  A hub that exits 2 (`HUB_EXIT_REFUSED`: a mistake in the domains file, ADR-021) is no broken release: the same one is
  started again until the file is right, and it counts as no crash.
  A node that exits 2 (bad configuration, or another node on its data dir) is not restarted; one that exits 3 (its
  data dir held by a node a keeper killed hard left, still stopping) is started again for a minute
  (`startAgainAfterRefusal`), never counted as a crash.
  Only the newest releases and those in use are kept (`releasesToDelete`). A second Ctrl-C tells the process twice
  (the node then kills its sessions at once) and kills its group 3 s later.

## Inside
`rules.ts` (pure) ← `releases/` (`procs.ts` the build's tools, `releases.ts` build and resolve, `state.ts` what each
role runs) ← `run/`
(`child.ts` one process and its channel, `teller.ts` what the hubs are told of a release, `hub-keeper.ts`, `node-keeper.ts`) ← `main.ts` (configuration, signals).

## Verification
`npm --workspace @fleet/keeper test`: the rules (`rules.test.ts`); the address a real keeper holds the hub's port on (`main.test.ts`, not on Windows); building, resolving and collecting releases in a
throwaway git repository, what one changes against another, a moved local `origin/main` and a branch named like it refused, a replace ref ignored
(`releases/releases.test.ts`); build tools without credentials and without leftovers (`releases/procs.test.ts`); the
keepers' state machines against stand-in hubs and nodes: a rollback whose hub then dies, a switch with a non-zero
exit, a rolled-back node that needs several starts, a node refused (exit 2) or held up (exit 3), a forced stop, a stop while the first hub loads, a switch asked
during a canary, a dying hub whose connections go to the one it replaced, connections closed when the hub given them dies or is killed before it took them, a rolled-back hub that still answers on its connections before it is stopped, a release asked for meanwhile, a committed hub that keeps dying and the one
before told so, a hub that dies during a release and the next one told how it ended, a hub that refuses its configuration at a start, after a crash, in a canary and in place of a release
that would not start (`run/run.test.ts`); what waits, and what is said again, to a hub that gets the port (`run/teller.test.ts`); how long a hub may take to start and to answer, and that one that ends meanwhile is not waited for (`run/limits.test.ts`); a message of the process it runs that it cannot read (`run/child.test.ts`).
`packages/e2e/tests/release.spec.ts` runs real keepers, hubs and nodes. A good release reaches the hub and the node
with no dropped request and no lost session. A hub that will not start, a hub that dies after the switch, a node that
does not start and a node whose resumed session dies are each rolled back (that session resumed on the release
before). The supervisor may release only once the owner allows it, and only the tip of the release branch.

## Observability
It logs to stderr with a `[fleet-keeper]` prefix (what runs, every switch, every rollback and why, and a message it cannot read, by its kind and field); the process it runs
logs to the same stream. Each step of a release is a `release.*` event recorded by the hub, and each step of a node's
update is a `node.update.*` event, in the timeline and in `GET /api/release`.

## Documentation
[ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md) (why), [`docs/spec.md`](../../docs/spec.md)
«Releases» (the contract). The keeper is the one part a release cannot replace: change it rarely, and
restart it by hand (`npm run hub:keeper` again) when it does change.
