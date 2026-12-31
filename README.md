# Fleet

[![CI](https://github.com/VledicFranco/fleet/actions/workflows/ci.yml/badge.svg)](https://github.com/VledicFranco/fleet/actions/workflows/ci.yml)

**A factory for your code and your life, run by talking to one assistant.** You talk to Lysica from your phone. She
turns what you say into finished work by AI agents on your own computers and your own accounts, decides herself
whatever she can decide well, and comes to you only with what truly needs you, as one card to tap. Apps, side
businesses, jobs, the household, money, trips: one conversation, and nothing leaves your devices without your say.
Fleet has one measure: the time you spend looking at a screen. Less is better. The five-minute pitch, what works today and what is still to build:
[`docs/vision.md`](docs/vision.md).

What runs today: Claude Code on several computers, driven from one web page that installs on a phone. Each computer
has its own Claude subscription accounts; when one runs out, its work moves to another. Lysica, the commander, is
always awake, with a voice, a memory and tasks.

- Vision: [`docs/vision.md`](docs/vision.md)
- Roadmap: [the issues labelled `roadmap`](https://github.com/VledicFranco/fleet/issues?q=is%3Aissue+is%3Aopen+label%3Aroadmap), kept as [`docs/standards/roadmap.md`](docs/standards/roadmap.md) says
- Decisions, and why: [`docs/decisions/`](docs/decisions/README.md)
- Contract between packages (messages, REST, screens): [`docs/spec.md`](docs/spec.md)
- UI design rules: [`packages/web/UX.md`](packages/web/UX.md)
- The feasibility spike against real Claude Code: [`docs/spikes/tui-web/`](docs/spikes/tui-web/README.md)

```
browser ──HTTPS/WS──▶ fleet-hub (one, any computer) ◀──WS (outbound)── fleet-node (one per computer)
                         web UI · REST · SQLite audit                    node-pty ▸ real `claude` TUI
                         supervisor MCP API                              headless screen model, hooks, usage
```

**Scope ([ADR-009](docs/decisions/ADR-009-the-roadmap-lives-in-github-issues.md), D-2).** One owner, their own accounts, each logged in by the owner through Claude Code's own
`/login`. Fleet never reads, stores or forwards credentials or tokens; it runs the official `claude` binary
and asks it (`claude auth status`, `/usage`, hooks, statusline) for everything it knows.

## Run it

Requires Node 24+ (uses `node:sqlite`) and Claude Code installed on every node computer.

```bash
npm install            # postinstall fixes node-pty's spawn-helper permissions (npm 11)
npm run build:web

# The hub (one). Prints nothing secret. On first start it writes <data>/secrets.json (0600) with a random
# node token, supervisor API token and owner token; edit it to change them, then restart.
# Environment variables override the file: FLEET_NODE_TOKEN, FLEET_API_TOKEN, FLEET_OWNER_TOKEN.
# No owner password (ADR-013): keep the hub on 127.0.0.1 behind your VPN, since whoever reaches it is the owner.
npm run hub
#   FLEET_HUB_PORT=7300  FLEET_HUB_HOST=127.0.0.1  FLEET_HUB_DATA=~/.fleet/hub
#   Your jobs, businesses and home as domains: copy packages/hub/domains.example.json to <data>/domains.json, edit it, restart.
#   Reach it through `tailscale serve`, or a reverse proxy only your VPN can reach; never from the internet.

# A node (each computer). Dials out to the hub; nothing listens on the network.
FLEET_HUB_URL=wss://hub.example.ts.net FLEET_NODE_TOKEN='<nodeToken from secrets.json>' \
FLEET_NODE_NAME=laptop FLEET_ROOTS=~/code npm run node
#   FLEET_NODE_DATA=~/.fleet/node  FLEET_MAX_SESSIONS=8  FLEET_CLAUDE_BIN=claude
#   FLEET_MAX_MEMORY_MB=8000 (unset: no limit) refuses new work while its sessions take more than that together
```

Open the hub URL: it opens the fleet, no password. The page is one canvas with everything on it: Lysica, the computers,
their sessions and your plugins' cards. What needs you stays on top of it, every other page opens in a panel over it, and
forms are dialogs.

**On a phone, as an app.** Browsers install a web app only from HTTPS. With Tailscale (HTTPS certificates enabled for
the tailnet in its admin console), keep the hub on 127.0.0.1 and let Tailscale add HTTPS for your tailnet only (no
port on the internet):

```bash
tailscale serve --bg --https=443 http://127.0.0.1:7300   # then open https://<computer>.<tailnet>.ts.net
```

In Chrome on Android, open that URL and choose **Install app** (or **Add to Home screen**) from the ⋮ menu: Fleet
opens full screen with Fleet's planet-and-moons logo as its icon. On an iPhone (iOS 16.4+), use the **Share**
button and **Add to Home Screen** instead: iOS browsers have no install button. To keep it running on an always-on
computer, started at logon, see [`docs/hosting.md`](docs/hosting.md).

1. **Accounts.** On first run the page offers **Use the Claude login on <computer>** (your
   existing `~/.claude` login, ready in seconds). **Add an account** (or press `A`) also offers **Log in another
   subscription**: it opens the real Claude Code login in a browser terminal; open the link on any device
   and paste the code back. **Remove** is in each account's menu (the **Claude accounts** panel); an adopted login
   folder is never deleted.
2. **Sessions.** **New session** (or press `N`) opens a dialog where everything has a default: the folder
   is a searchable list of the repos on that computer (recently used first, then git repos by last
   activity; the root, e.g. `~/Repositories`, is the default), the account is automatic (most headroom),
   the name is the folder name, the model is a row of buttons. The full Claude Code TUI then streams to
   the page; type in it, use the composer or the key bar. Several browsers can watch the same session.
3. **Needs you.** Permission requests, folder-trust questions, usage limits and what your plugins found waiting are
   cards over the canvas, each with a one-click answer (**Approve / Deny**, **Trust folder**, **Switch account**);
   a session's own are on its page too.
4. **Rotation.** Usage meters come from the statusline and from `/usage` (no tokens), which each computer reads by itself every quarter of an hour, and at once with **Check usage**, unless Claude Code told that page to wait.
   When an account hits its limit, a session with auto-rotate (on by default) moves to the account with
   the most headroom: same session id, transcript copied, `claude --resume`, then `continue`. **Hand
   off** does the same by hand.
5. **Lysica, the supervisor.** The hub keeps her awake (ADR-008): a Claude Code session with the `fleet` MCP tools
   (`fleet_status`, `fleet_send_prompt`, `fleet_wait`, `fleet_read_screen`, `fleet_answer_permission`,
   `fleet_spawn`, `fleet_handoff`, …), her studio, memory and tasks. Per session you grant her **observe** (its prompts become suggestions
   you accept) or **drive**. While you are typing in a session it is refused. Everything it does is in
   **Audit**. Her name, character and voice are yours to change: `persona.json` in the hub's data folder
   (`docs/spec.md` «Lysica»); the page's own texts still say Lysica.
6. **Releases.** Run the hub and the nodes under the keeper (`npm run hub:keeper`, `npm run node:keeper`, same
   variables) and Fleet updates itself: **Release origin/main** in the **Computers** panel builds that commit and starts the
   new hub beside the running one. Fleet switches only once the new hub serves, and goes back if it dies or loses a
   computer. Then each computer restarts into it once its sessions are between turns, and their conversations resume.
   A computer that fails its canary goes back too. One started with `npm run node` runs from its folder of code, and a release
   leaves it alone: you update it there (stop its node, `git pull`, `npm ci`, start it again). **Lysica may release origin/main** (off by default) lets the
   supervisor do the same, only with what is already on `origin/main`.
   [ADR-006](docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md), docs/spec.md «Releases».
7. **Plugins.** In the **Plugins** panel you connect Google Calendar, Slack, WhatsApp and GitHub, several accounts of each if
   you have them; the hub reads them and draws their cards on the canvas. Their keys are in the vault. Other people's
   words stay on your screen until you let Lysica, or the reader that sums them up, have them, one connection at a time.
   docs/spec.md «Plugins».

Shortcuts (off while you write, and on Lysica's page, where letters are words to her): `N` new session, `/` ask Lysica, `.` the next
thing that needs you, `0` show everything, `F` or `Esc` back to the canvas, `P` plugins, `M` computers and releases, `⌘↵` send, `?` the list. The design rules and the research behind
them are in [`packages/web/UX.md`](packages/web/UX.md).

Nodes restart without losing conversations (sessions resume with `--resume`); the hub can restart at any
time and rebuilds its view from the nodes.

Stopping a node (Ctrl-C, SIGTERM, or closing its terminal) stops every `claude` and everything it started,
and the sessions resume on the next start. One that was at work then goes on by itself, once, which uses its
account as any work does; cut again within an hour, it asks you first. Press Ctrl-C twice to stop at once. Stopping a session does the same
for that session. If a node crashed, it ends whatever its last run left behind before resuming. Only one node
runs per data dir.

## Packages

Each package is a component with one door (`src/index.ts`) and a README that states its interface, boundary, ports,
domain, inside, verification, observability and documentation. Packages import only lower levels; the hub and the
node never import each other ([`docs/standards/architecture.md`](docs/standards/architecture.md)).

| Level | Package | Role |
|---|---|---|
| 0 | [`@fleet/protocol`](packages/protocol/README.md) | Zod schemas for every message, binary terminal frames, key encoding |
| 1 | [`@fleet/terminal`](packages/terminal/README.md) | node-pty spawner, headless xterm screen model with snapshots and sequence numbers, process-tree cleanup |
| 1 | [`@fleet/claude`](packages/claude/README.md) | `claude` command line, environment, per-session hooks/statusline settings, screen classifier, usage parsing, transcripts |
| 1 | [`@fleet/mcp`](packages/mcp/README.md) | `fleet` MCP server used by the supervisor |
| 1 | [`@fleet/fake-claude`](packages/fake-claude/README.md) | Scripted stand-in for the `claude` TUI (same screens, hooks, statusline, `/usage`, limits) for tests |
| 1 | `@fleet/fake-providers` (`packages/fake-providers`) | Stand-in for every service a plugin reads, for tests and test environments |
| 1 | [`@fleet/plugin-kit`](packages/plugin-kit/README.md) | What a plugin is written against: its contract, its context, the checks on its cards |
| 2 | [`calendar`](packages/plugin-calendar/README.md), [`slack`](packages/plugin-slack/README.md), [`whatsapp`](packages/plugin-whatsapp/README.md), [`github`](packages/plugin-github/README.md), [`board`](packages/plugin-board/README.md) | The plugins, one package each (`packages/plugin-<id>`) |
| 3 | [`@fleet/web`](packages/web/README.md) | React + xterm.js UI (design notes: `packages/web/UX.md`) |
| 4 | [`@fleet/node`](packages/node/README.md) | Node daemon: accounts, sessions, hook receiver, hub link, persistence and resume |
| 4 | [`@fleet/hub`](packages/hub/README.md) | Hub: REST + WebSockets, auth, arbitration and grants, rotation, SQLite events/audit |
| 5 | [`@fleet/e2e`](packages/e2e/README.md) | Playwright end-to-end suite |

## Test

```bash
npm run verify           # typecheck, unit tests (every package), tools tests, gates
npm run gates            # the gates alone: G-FCA (the architecture) and the rest
npm run e2e              # Playwright: real hub + 2 nodes + fake-claude, ~3 min, no tokens
npm run journeys         # what the owner's daily journeys cost in seconds and touches, on Linux and macOS (packages/e2e/src/journeys)
npm run experiment       # Lysica's rules and tools: six scripted scenarios, five times each, no tokens (packages/e2e/src/scenarios)
bash tools/ci-local.sh   # the gates, every test and the browser suite on the committed tree, recorded: what lets a commit reach main
npm run e2e:live         # Playwright against the real `claude` (adopts ~/.claude; a few Haiku turns)
#   FLEET_LIVE_CONFIG_DIR=… FLEET_LIVE_MODEL=haiku FLEET_E2E_KEEP=1 (keep temp dirs and logs)
```

The live suite adds folder-trust entries for temp dirs and small transcripts to the adopted config dir,
as using Claude Code by hand would.

**Before main:** local CI ([`docs/standards/local-ci.md`](docs/standards/local-ci.md)) runs install, gates, typecheck,
unit and tools tests, the web build and the Playwright suite against one committed tree in a temporary worktree, and
records the verdict; `sh tools/hooks/install.sh` makes `git push` to main refuse a tree it has not passed. GitHub's CI
(`.github/workflows/ci.yml`) runs the same checks again on Ubuntu after every push.

**Working with agents:** Claude Code sessions here load [`CLAUDE.md`](CLAUDE.md), path-scoped rules, `/auto-*` skills
and specialist agents ([`docs/standards/agent-tooling.md`](docs/standards/agent-tooling.md)); hooks print context at
start and run the gates before an agent stops. An optional autonomous lane lets an agent push a standard change
without asking, once the owner switches it on ([`docs/standards/autonomous-lane.md`](docs/standards/autonomous-lane.md)).
How agents build fast with no loss of quality, what was measured here and what each run learned:
[`docs/standards/building-fast.md`](docs/standards/building-fast.md). What Lysica is measured against, as use cases
with a check each: [`docs/use-cases.md`](docs/use-cases.md).

## History

Until 2026-12-10 this repository was `method`, a runtime for formal methodologies (the `@methodts/*`
packages, the bridge, the methodology registry, research experiments and governance). All of it is at the
tag [`archive/methodology-final`](https://github.com/VledicFranco/fleet/tree/archive/methodology-final);
the published `@methodts/*` packages remain on npm. Restore any path with:

```bash
git checkout archive/methodology-final -- <path>
```
