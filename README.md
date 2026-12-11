# Fleet

[![CI](https://github.com/VledicFranco/fleet/actions/workflows/ci.yml/badge.svg)](https://github.com/VledicFranco/fleet/actions/workflows/ci.yml)

Run Claude Code on several computers and drive all of it from one web page. Each computer has its own
Claude subscription accounts; when one runs out, its work moves to another.

- Design and roadmap: [`docs/rfcs/001-fleet.md`](docs/rfcs/001-fleet.md)
- Contract between packages (messages, REST, screens): [`docs/spec.md`](docs/spec.md)
- UI design rules: [`packages/web/UX.md`](packages/web/UX.md)
- The feasibility spike against real Claude Code: [`docs/spikes/tui-web/`](docs/spikes/tui-web/README.md)

```
browser ──HTTPS/WS──▶ fleet-hub (one, any computer) ◀──WS (outbound)── fleet-node (one per computer)
                         web UI · REST · SQLite audit                    node-pty ▸ real `claude` TUI
                         supervisor MCP API                              headless screen model, hooks, usage
```

**Scope (RFC 001, D-2).** One owner, their own accounts, each logged in by the owner through Claude Code's own
`/login`. Fleet never reads, stores or forwards credentials or tokens; it runs the official `claude` binary
and asks it (`claude auth status`, `/usage`, hooks, statusline) for everything it knows.

## Run it

Requires Node 24+ (uses `node:sqlite`) and Claude Code installed on every node computer.

```bash
npm install            # postinstall fixes node-pty's spawn-helper permissions (npm 11)
npm run build:web

# The hub (one). Prints nothing secret. On first start it writes <data>/secrets.json (0600) with a random
# password, node token, supervisor API token and owner token; edit it to change them, then restart.
# Environment variables override the file: FLEET_HUB_PASSWORD, FLEET_NODE_TOKEN, FLEET_API_TOKEN, FLEET_OWNER_TOKEN.
npm run hub
#   FLEET_HUB_PORT=7300  FLEET_HUB_HOST=127.0.0.1  FLEET_HUB_DATA=~/.fleet/hub
#   Expose it over Tailscale or behind a TLS reverse proxy; do not bind it to the open internet.

# A node (each computer). Dials out to the hub; nothing listens on the network.
FLEET_HUB_URL=wss://hub.example.ts.net FLEET_NODE_TOKEN='<nodeToken from secrets.json>' \
FLEET_NODE_NAME=laptop FLEET_ROOTS=~/code npm run node
#   FLEET_NODE_DATA=~/.fleet/node  FLEET_MAX_SESSIONS=8  FLEET_CLAUDE_BIN=claude
```

Open the hub URL and sign in with the password. The page leads with whatever needs you; forms are dialogs.

1. **Accounts.** On first run the page offers one button: **Use the Claude login on <computer>** (your
   existing `~/.claude` login, ready in seconds). **Add account** also offers **Log in another
   subscription**: it opens the real Claude Code login in a browser terminal; open the link on any device
   and paste the code back. **Remove** is on each account card; an adopted login folder is never deleted.
2. **Sessions.** **New session** (or press `N`) opens a dialog where everything has a default: the folder
   is a searchable list of the repos on that computer (recently used first, then git repos by last
   activity; the root, e.g. `~/Repositories`, is the default), the account is automatic (most headroom),
   the name is the folder name, the model is a row of buttons. The full Claude Code TUI then streams to
   the page; type in it, use the composer or the key bar. Several browsers can watch the same session.
3. **Needs you.** Permission requests, folder-trust questions and usage limits appear at the top of the
   fleet page and on the session page, each with a one-click answer (**Approve / Deny**, **Trust this
   folder**, **Switch account**).
4. **Rotation.** Usage meters come from the statusline and from **Check usage** (`/usage`, no tokens).
   When an account hits its limit, a session with auto-rotate (on by default) moves to the account with
   the most headroom: same session id, transcript copied, `claude --resume`, then `continue`. **Hand
   off** does the same by hand.
5. **Supervisor.** **Start supervisor** launches a Claude Code session with the `fleet` MCP tools
   (`fleet_status`, `fleet_send_prompt`, `fleet_wait`, `fleet_read_screen`, `fleet_answer_permission`,
   `fleet_spawn`, `fleet_handoff`, …). Per session you grant it **observe** (its prompts become suggestions
   you accept) or **drive**. While you are typing in a session it is refused. Everything it does is in
   **Audit**.

Shortcuts: `N` new session, `A` add account, `F` fleet, `L` audit log, `⌘↵` send, `?` the list. The
design rules and the research behind them are in [`packages/web/UX.md`](packages/web/UX.md).

Nodes restart without losing conversations (sessions resume with `--resume`); the hub can restart at any
time and rebuilds its view from the nodes.

Stopping a node (Ctrl-C, SIGTERM, or closing its terminal) stops every `claude` and everything it started,
and the sessions resume on the next start. Press Ctrl-C twice to stop at once. Stopping a session does the same
for that session. If a node crashed, it ends whatever its last run left behind before resuming. Only one node
runs per data dir.

## Packages

| Package | Role |
|---|---|
| `@fleet/protocol` | Zod schemas for every message, binary terminal frames, key encoding |
| `@fleet/terminal` | node-pty spawner, headless xterm screen model with snapshots and sequence numbers |
| `@fleet/claude` | `claude` command line, environment, per-session hooks/statusline settings, screen classifier, usage parsing, transcripts |
| `@fleet/node` | Node daemon: accounts, sessions, hook receiver, hub link, persistence and resume |
| `@fleet/hub` | Hub: REST + WebSockets, auth, arbitration and grants, rotation, SQLite events/audit |
| `@fleet/web` | React + xterm.js UI (design notes: `packages/web/UX.md`) |
| `@fleet/mcp` | `fleet` MCP server used by the supervisor |
| `@fleet/fake-claude` | Scripted stand-in for the `claude` TUI (same screens, hooks, statusline, `/usage`, limits) for tests |
| `@fleet/e2e` | Playwright end-to-end suite |

## Test

```bash
npm run typecheck
npm test                 # unit tests (every package)
npm run e2e              # Playwright: real hub + 2 nodes + fake-claude, ~2 min, no tokens
npm run e2e:live         # Playwright against the real `claude` (adopts ~/.claude; a few Haiku turns)
#   FLEET_LIVE_CONFIG_DIR=… FLEET_LIVE_MODEL=haiku FLEET_E2E_KEEP=1 (keep temp dirs and logs)
```

The live suite adds folder-trust entries for temp dirs and small transcripts to the adopted config dir,
as using Claude Code by hand would.

CI (`.github/workflows/ci.yml`) runs the typecheck, the unit tests and the fake-claude Playwright suite on
every push and pull request.

## History

Until 2026-12-10 this repository was `method`, a runtime for formal methodologies (the `@methodts/*`
packages, the bridge, the methodology registry, research experiments and governance). All of it is at the
tag [`archive/methodology-final`](https://github.com/VledicFranco/fleet/tree/archive/methodology-final);
the published `@methodts/*` packages remain on npm. Restore any path with:

```bash
git checkout archive/methodology-final -- <path>
```
