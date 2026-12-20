# @fleet/node

`fleet-node`: the daemon on each of the owner's computers. It holds that computer's Claude Code accounts (each its own
`CLAUDE_CONFIG_DIR`, logged in by the owner with Claude Code's own `/login`), runs every session as the official
`claude` binary in a PTY, follows each one's state through hooks and the screen, dials out to the hub and does what
the hub asks. Under `fleet-keeper` it updates itself when the hub asks, between its sessions' turns (ADR-006). Level 2 ([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol`,
`@fleet/terminal`, `@fleet/claude` and `@fleet/mcp` (whose `main` it starts for a supervisor), never `@fleet/hub`.

## Interface
- The process: `bin/fleet-node.mjs` → `src/main.ts`, configured by `FLEET_HUB_URL`, `FLEET_NODE_TOKEN`,
  `FLEET_NODE_NAME`, `FLEET_NODE_DATA`, `FLEET_ROOTS` and the rest of [`docs/spec.md`](../../docs/spec.md)
  «Configuration». Its surface is the hub link: the RPCs of `RpcMethods`, terminal frames up, events and inventory up.
  Under `fleet-keeper` (`FLEET_KEEPER=1`, with an IPC channel) it also speaks the keeper channel (`@fleet/protocol`'s
  `keeper.ts`): `up` once the hub welcomes it, `prepare` and `switch` for an update, answers to `health?`.
- `@fleet/node` (`src/index.ts`), for tests and tooling: `Daemon`, `ManagedSession`, the session state machine
  (`hookOutcome`, `screenOutcome`), the account rules (`statusAfterAuth`, `afterUsage`, `afterLimit`, `resetPassed`)
  and the workdir listing (`listWorkdirItems`, `listWorkdirs`, `resolveCwd`).

## Boundary
P-3 and P-4 hold here: every worker is the real `claude` in a PTY, its environment stripped of
`ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (by `@fleet/claude`); login state comes from `claude auth status`,
usage from the statusline and `/usage`; no credential is read. Sessions run only inside `FLEET_ROOTS`; a session's own git worktree (N-7) is inside its repository, and no worktree a session ran in is ever deleted. Its own data
lives in its data dir (`state.json`, `outbox.json`, `node.lock`, `procs.json`, `accounts/`, `sessions/`, `scratch/`,
`browser-profiles/`). A session's vault grant (ADR-010) goes into that session's environment alone and into
`state.json` (mode 0600) for resumes, never into its `SessionInfo`, an event, a log or its command line; a browser
profile outlives its sessions.

## Ports
`PtySpawner` (`@fleet/terminal`, a fake in tests), the `claude` binary (`FLEET_CLAUDE_BIN`, fake-claude in tests),
`git` (from the `PATH`, for a session's own worktree), `@playwright/mcp`'s CLI (a session browser's MCP server, run by `claude`, with `FLEET_BROWSER`), the hub link (`link/`), the loopback hook receiver (`hooks/`) and the data dir (`store/`).

## Domain
The session state machine (`session/signals.ts`: hooks and screens to states, and `restartBlocker`: whether a session
may be stopped for an update now), an account's status
(`accounts/rules.ts`: logged in, depleted until its reset, recovered), no start on a major version of Claude Code Fleet
does not know (`daemon/claude-gate.ts`, O-3; a test hands in its own `ClaudeProbe`), and process hygiene: a stopped session takes
everything it started with it, a crash strands nothing, one daemon per data dir (RFC O-7).

## Inside
Components behind their `index.ts`, in one direction: `util.ts` ← `workdirs/` (`workdirs.ts` the picker's list; `cwd.ts` the roots check; `worktree.ts` a git worktree for one session, `git.ts` the git it runs), `store/`, `hooks/`, `link/`,
`session/` (`managed-session.ts` one claude in a PTY; `signals.ts` its state rules), `accounts/` (`rules.ts`,
`dirs.ts`) ← `daemon/` (`daemon.ts` the wiring and sessions; `settings.ts` what the owner sets; `account-book.ts` the accounts; `claude-gate.ts` Claude Code's version and whether it may run; `comeback.ts` the sessions a start brings back, and those that wait; `probe.ts` the `/usage`
reading; `reaper.ts` leftover processes; `launch.ts` a session's MCP servers, charter, vault grant and browser resolved for
each start, its first record, and the guards of a spawn and a revive; `browser.ts` the `playwright` server and its profile folder; `check.ts` a
task's read-only done-check under a session's folder (RFC 002 A-4); `rpc.ts` the hub's calls; `starting.ts` the spawns under way; `saved.ts` which sessions
`state.json` keeps, and as what; `update.ts` updating to a release; `extras.ts` the supervisor's MCP server, pointed at the release that runs) ← `keeper/` (`channel.ts` the node's
end of the keeper channel) ← `main.ts`.

## Verification
`npm --workspace @fleet/node test`: the state machine, when a restart may happen and the canary's verdict
(`session/signals.test.ts`); an update waiting for the turns, the typing and the keeper's yes (`daemon/update.test.ts`);
a Claude Code of an unknown major version: what is refused, what waits, and a release's canary (`daemon/claude-gate.test.ts`);
what state.json keeps, a session that died on a release's trial as the trial found it (`daemon/saved.test.ts`), and a stop while starting leaves the saved sessions (`daemon/startup.test.ts`);
a vault grant and a browser through the daemon with a stub PTY: that session's environment alone, never SessionInfo or
an event, a revive and a restart keep them, one live session per profile, forget keeps the profile
(`daemon/vault-browser.test.ts`); the hub link's redial rule and the events kept for the next start (`link/link.test.ts`); the data dir's lock, a holder whose keeper is gone included
(`store/lock.test.ts`); account rules and folders
(`accounts/accounts.test.ts`), workdir listing (`workdirs/workdirs.test.ts`), and a session's own worktree against real temporary repositories: where it lands,
what is refused, what is never deleted (`workdirs/worktree.test.ts`, `workdirs/git.test.ts`, and through the daemon `daemon/worktree-session.test.ts`), and spawns under way (`daemon/starting.test.ts`). The e2e suite runs real nodes against
fake-claude: sessions, rotation, durability across node, hub and crash restarts, hygiene (`hygiene.spec.ts`) and
updates under `fleet-keeper`, the rolled-back one included (`release.spec.ts`).

## Observability
Everything that happens is an event sent to the hub (queued while the link is down): session states, hooks,
handoffs, account depletion and recovery, leftovers reaped (`session.orphan.reaped`), an update's steps
(`node.update.*`), Claude Code's own updates (`node.claude.*`). The process logs to stderr with
a `[fleet-node]` prefix.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Node data dir», «Node <-> hub», «Session lifecycle» and «Releases».
A new RPC: its schema in `@fleet/protocol`, its line in the spec, its case in `daemon/rpc.ts`, and a test. A new
state rule goes in `session/signals.ts` with a unit test; a new Claude Code screen starts in `@fleet/claude`.
