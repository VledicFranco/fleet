# Fleet

Run the owner's own Claude Code accounts on the owner's own computers, drive every session from one web
page, and move work to another account when one runs out of usage.

- **Design and roadmap:** `docs/rfcs/001-fleet.md` (task IDs such as N-7, H-3, O-1 are stable; cite them).
- **Contract between packages:** `docs/spec.md` (messages, REST routes, env vars, the screens Claude Code
  shows and fake-claude must reproduce).
- **UI rules:** `packages/web/UX.md`.

## Scope rules (RFC 001 §6.1, decision D-2). Do not re-open them.

- **P-1** One human user, the owner. No multi-user features, sharing, invitations or hosted mode.
- **P-2** Only the owner's own accounts, each logged in by the owner through Claude Code's own `/login`.
- **P-3** Fleet never reads, stores or forwards Claude credentials or tokens. Login state comes from
  `claude auth status`; usage comes from the statusline and the `/usage` screen. Strip
  `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` from child environments.
- **P-4** Every worker is the official `claude` binary in a PTY. Never reimplement Claude Code or call the
  model API with subscription credentials.
- **P-5** Rotation exists to keep work going when an account is depleted.

## Commands

```bash
npm install          # Node 24+. postinstall makes node-pty's spawn-helper executable (npm 11)
npm run typecheck
npm test             # unit tests, every package (node:test via tsx)
npm run build:web    # the hub serves packages/web/dist
npm run e2e          # Playwright: real hub + 2 nodes + fake-claude. ~2 min, no tokens. Builds the web first
npm run e2e:live     # opt-in, real `claude`: adopts ~/.claude, spends a few Haiku turns
npm run hub          # FLEET_HUB_PORT=7300, data ~/.fleet/hub (secrets.json holds password and tokens)
npm run node         # FLEET_HUB_URL, FLEET_NODE_TOKEN, FLEET_NODE_NAME, FLEET_ROOTS; data ~/.fleet/node
```

Run one Playwright file with `cd packages/e2e && npx playwright test tests/<file>.spec.ts`.
`FLEET_E2E_KEEP=1` keeps the temp dirs and logs.

## Layout

```
packages/
  protocol/     Zod schemas for every message, binary terminal frames, key encoding (no runtime deps)
  terminal/     node-pty spawner, headless xterm screen model, snapshots and sequence numbers
  claude/       claude command line and env, per-session --settings (hooks, statusline), screen classifier, /usage parser, transcripts
  node/         node daemon: accounts, sessions, hook receiver, workdir discovery, hub link, persistence and resume
  hub/          HTTP + WebSocket server, auth, arbitration and grants, rotation, SQLite events and audit
  web/          React + xterm.js UI, bundled with esbuild
  mcp/          the `fleet` MCP server the supervisor Claude uses
  fake-claude/  scripted stand-in for the claude TUI: same screens, hooks, statusline, /usage, limits
  e2e/          Playwright suites (harness starts real hub and node processes)
docs/           rfcs/001-fleet.md, spec.md, spikes/tui-web (evidence from real Claude Code)
scripts/        fix-node-pty.mjs
```

`@fleet/protocol` is the shared base. The node uses terminal, claude and mcp (it launches the MCP server
for the supervisor); the hub serves the built web package. The hub and node only talk through
`@fleet/protocol` messages; neither imports the other.

## Working rules

- **Tests come with changes.** A behaviour change gets a unit test or an e2e test against fake-claude.
  If real Claude Code shows a new screen, copy it verbatim into a classifier fixture and teach
  fake-claude to reproduce it.
- **Never touch the owner's real Claude login from automated tests.** Fake-mode e2e must not click
  "use this computer's Claude login" (that adopts `~/.claude`); use a temp config dir.
- **Who may do what is decided by credentials, never by request data.** The browser cookie and the owner
  token act as the owner; the API token (handed to the supervisor) always acts as the supervisor.
  Owner-only routes return 403 to the supervisor, and a human typing in a session wins (409).
- **Keep the docs in step.** Changing a message, route or env var means updating `docs/spec.md`. Finishing
  or starting a roadmap task means updating its line in `docs/rfcs/001-fleet.md` §9.
- **No secrets or personal data in the repo** (it is public): no emails, account names, tokens, home
  paths or time zones in fixtures, screenshots or docs.
- Commit or push only when asked.

## History

This repository used to be `method`, a runtime for formal methodologies. That code, its docs and its
governance are at the tag `archive/methodology-final`
(`git checkout archive/methodology-final -- <path>` restores any path). The published `@methodts/*`
packages stay on npm; `t1-cortex` depends on them.
