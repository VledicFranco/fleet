# RFC 001: Fleet: a self-hosted control plane for Claude Code across machines and accounts

**Status:** Accepted. v0 is implemented and validated (§9). D-1, D-2, D-4 and D-7 were decided on
2026-12-10; the other decisions are open.
**History:** Written as RFC 008 while this repository was `method`, a runtime for formal methodologies.
Everything from that era (code, PRDs, guides, registry, experiments, governance) is at the tag
`archive/methodology-final`; restore any path with `git checkout archive/methodology-final -- <path>`.
Paths below that no longer exist (§5, PRD and guide numbers) refer to that tag.
**Author:** PO + Claude
**Date:** 2026-12-10
**Applies to:** the whole repository (direction change)
**Supersedes (for this use case):** PRD 028 §B (PTY deprecation, archived)
**Evidence:** [`docs/spikes/tui-web/`](../spikes/tui-web/README.md) (spike run 2026-12-10)

---

## 1. Summary

This RFC repoints the repository from "runtime for formal methodologies" to **Fleet**, a
self-hosted system that runs real interactive Claude Code sessions on several of your computers,
under several Claude Code accounts, and controls them from one place.

- **Node daemon** (one per computer). It owns the accounts on that machine (one `CLAUDE_CONFIG_DIR`
  each) and the Claude Code processes (one PTY each). It keeps a server-side copy of every screen
  and collects structured lifecycle signals.
- **Hub** (one master server). Nodes connect out to it. The hub serves the web UI, relays live
  terminals, keeps history, and hosts the **supervisor**, a Claude that can watch and steer the
  worker sessions.
- **Web UI.** Renders each session's real Claude Code TUI with xterm.js, plus fleet, account and
  usage views and a supervisor panel.

**Feasibility verdict: yes.** Everything on the critical path has either been demonstrated in the
spike or is documented Claude Code behavior. Section 3 lists what is still unverified.

Two constraints shape the plan more than the engineering does:

1. **Policy.** Subscription OAuth is meant for "ordinary, individual use". **Decision (D-2):** Fleet
   is a single-user tool. Its owner is its only user, and it manages the owner's own accounts as
   each one runs out of usage (§6.1). Sharing it or hosting it for others is out of scope.
2. **First-party overlap.** Claude Code already ships Remote Control, background sessions and an
   agent view (§6.2).

The design keeps Fleet thin: it is built on Claude Code's documented primitives (`--settings` hooks,
statusline, `--session-id`, `CLAUDE_CONFIG_DIR`) and never touches credentials.

## 2. Topology

```
   Browser (desk / phone)                 Browser
        │  HTTPS + WSS (auth)               │
        └──────────────┬─────────────────────┘
                 ┌─────▼──────────────────────────────────────────┐
                 │  HUB (master)                                   │
                 │  web UI · node registry · terminal relay ·      │
                 │  event store (SQLite) · auth · audit log        │
                 │  supervisor = a Claude Code session on the hub's│
                 │  own node, with the `fleet` MCP server           │
                 └─────▲───────────────▲──────────────▲───────────┘
          outbound WSS │               │              │   (nodes dial out: NAT-friendly,
                       │               │              │    no inbound ports on nodes)
        ┌──────────────┴───┐  ┌────────┴─────────┐  ┌─┴────────────────┐
        │ NODE (laptop)    │  │ NODE (desktop)   │  │ NODE (hub box)   │
        │ accounts: A, B   │  │ accounts: C      │  │ accounts: D      │
        │ ┌──────────────┐ │  │ ┌──────────────┐ │  │ ┌──────────────┐ │
        │ │claude (PTY)  │ │  │ │claude (PTY)  │ │  │ │supervisor    │ │
        │ │ CONFIG_DIR=A │ │  │ │ CONFIG_DIR=C │ │  │ │ claude (PTY) │ │
        │ └──────────────┘ │  │ └──────────────┘ │  │ └──────────────┘ │
        └──────────────────┘  └──────────────────┘  └──────────────────┘
```

## 3. Feasibility

### 3.1 Validated in the spike (Claude Code 2.1.341, macOS arm64, Node 24, node-pty 1.1, xterm 6)

| # | Capability | Result |
|---|---|---|
| C1 | The real Claude Code TUI renders in the browser (xterm.js, DOM and WebGL) | ✅ truecolor, glyph art, diffs, dialogs, prompt box |
| C2 | A server-side `@xterm/headless` screen matches the browser screen | ✅ identical in 5/5 captures, so the supervisor reads exactly what a human sees |
| C3 | Late-join: a new viewer hydrates from a serialized snapshot (alternate screen included) | ✅ |
| C4 | Browser-driven resize makes Claude reflow | ✅ 120×36 → 98×30 |
| C5 | A controller can submit a prompt by writing to the PTY | ✅ text, then a separate `\r` |
| C6 | A permission dialog can be answered remotely | ✅ `PermissionRequest` hook fired, then the injected `1` wrote the file |
| C7 | `CLAUDE_CONFIG_DIR` isolates accounts | ✅ a fresh directory gets its own onboarding and login |
| C8 | Hooks and statusline can be injected per session with `--settings`; `--session-id` is honored | ✅ `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Stop` (with `last_assistant_message`) |
| C9 | Per-account rate-limit usage is visible without touching tokens (statusline `rate_limits`) | ✅ partial: `seven_day` was present, `five_hour` absent on this plan; values update only while a session is active |

**What changed since PRD 028.** The PTY was removed in March because its output had to be *parsed*
with regexes and settle delays. Fleet does no parsing:

- The headless emulator gives an exact screen for display, snapshots and supervisor reads.
- The documented hooks give exact semantics (prompt submitted, tool requested, turn finished with
  its final message).
- Screen text is used only for the few states that come before any hook fires: folder trust,
  onboarding and login.

### 3.2 Documented but not yet exercised

Researched against code.claude.com, 2026-12-10:

- **Keychain.** On macOS, `CLAUDE_CONFIG_DIR` keys the Keychain entry to its directory. If the
  Keychain write fails (for example, over SSH or when locked), credentials fall back to
  `<dir>/.credentials.json`.
- **HTTP hooks** (`"type": "http"`) can post events straight to the node daemon, with no shell
  scripts. Set `onFailure` deliberately.
- **Hook events.** There are about 35, including `Notification`, `StopFailure`, `Interrupt`,
  `SessionEnd`, `PreCompact` and `SubagentStart/Stop`.
- **Permission modes.** `--permission-mode default|acceptEdits|plan|auto|dontAsk|bypassPermissions`
  and `--permission-prompts none` are available for unattended workers.
- **Renderer switches.** `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` forces the classic renderer, which
  keeps scrollback in the terminal. `CLAUDE_CODE_DISABLE_MOUSE=1` and
  `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1` are also available.
- **Background sessions.** `claude --bg` starts one. `claude --resume <id> "prompt"` sends a prompt
  to a running background session and attaches to it. This is a first-party durability and injection
  path (spike S-5).
- **Avoid `CLAUDE_CODE_OAUTH_TOKEN` / `setup-token`.** These tokens outrank `/login` credentials,
  so a stray environment variable silently switches the account. They also cannot start Remote
  Control. Fleet strips them from the child environment.

### 3.3 Still unverified (spike tasks S-1 to S-9 in §9)

- The full **remote OAuth login** inside a web terminal: the URL is shown, the user opens it on
  another device and pastes the code back.
- Running headless: a Linux node, and a macOS LaunchAgent without a GUI session.
- Multi-line prompts via bracketed paste.
- Mobile input (IME and special keys).
- Resource cost of N concurrent sessions per node.
- Latency through the hub over WAN or Tailscale.
- Background-session attach as a durability strategy.
- How Fleet's `--settings` hooks and statusline merge with the user's own.
- Whether hooks fire before folder trust is accepted.

## 4. Design

### 4.1 Node daemon (`fleet-node`)

**Accounts**
- An account is a directory: `~/.fleet/accounts/<accountId>/` is passed as `CLAUDE_CONFIG_DIR`.
- New accounts are created from a **template**: chosen parts of the user's `settings.json`,
  `CLAUDE.md`, skills and plugins. Each config directory has its own settings, plugins, MCP config,
  trust state and transcripts.
- **Login** happens in the TUI, through the web UI. The daemon spawns `claude` with the account's
  directory, the user completes `/login`, and the credentials stay in that directory's Keychain entry
  or `.credentials.json`.
- **The daemon never reads, stores or forwards tokens.** This is a policy requirement (§6.1).

**Sessions**
- Each session is one `claude` process in a `node-pty` PTY, started with:
  - `TERM=xterm-256color`, `COLORTERM=truecolor`, and the account's `CLAUDE_CONFIG_DIR`.
  - `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT`
    stripped from the environment.
  - `--session-id <uuid>` assigned by the node, `-n <name>`, `--settings <generated>`, and
    `--model` / `--permission-mode` from the spawn request.
  - Optionally, `--mcp-config` and `--append-system-prompt` (for example, a worker charter).
- Every session has two outputs:
  - **Screen model:** an `@xterm/headless` terminal plus `addon-serialize`, which serves snapshots,
    text reads and grid thumbnails.
  - **Byte log:** a ring buffer of raw output chunks with monotonic sequence numbers, for streaming
    and for joining a snapshot to the live tail.
- Optionally, output is recorded as an asciicast v2 file for replay.

**Signals**
- The generated `--settings` file registers **HTTP hooks** that point at the daemon's loopback
  endpoint, tagged with the session ID.
- Hooks drive the session state machine:

  ```
  spawning ─▶ gate:{trust|onboarding|login} ─▶ idle ◀─────────────── Stop
                 (screen classifier)            │ UserPromptSubmit      ▲
                                                ▼                       │
                                               busy ─ PermissionRequest ─▶ awaiting-permission
                                                │ StopFailure / Interrupt
                                                ▼
                                              exited ◀─ SessionEnd / pty exit
  ```

- `Stop.last_assistant_message` is the turn result for the supervisor and for the UI cards.
- The **statusline** command reports `rate_limits`, context percentage and cost for each account.
  It chains to the account's own statusline command so the user's display is kept (S-8).
- A small **screen classifier**, with fixtures per Claude Code version, recognizes the pre-hook
  gates (trust, onboarding, login) and terminal screens such as rate-limit notices. It is the only
  screen-text logic in the system.

**Control operations**
- `spawn`, `kill` (SIGHUP, wait about 3 s, then SIGKILL; the spike measured about 2 s to exit).
- `input` (raw keys), `submitPrompt` (bracketed paste of the text, a short delay, then Enter; it
  waits for `UserPromptSubmit` as the acknowledgement), `interrupt` (Esc).
- `answerPermission(choice)`, `resize`, `snapshot`, `screenText`, `listWorkdirs` (only under
  configured roots).

**Durability**
- **v1.** When the daemon restarts, its PTYs die. The daemon persists session metadata and
  respawns each session with `claude --resume <session-id>`. The conversation is kept; a turn in
  progress is lost.
- **v2.** Chosen from spikes S-5 and S-6: either a detached PTY-holder process per session that
  survives daemon restarts, or first-party `claude --bg` sessions attached on demand.

**Packaging**
- A single bundled CLI (reusing the esbuild approach of `scripts/pack-bridge.js`).
- The node-pty prebuild needs a fix for npm 11's `allowScripts` (`chmod +x spawn-helper`).
- Runs as a LaunchAgent on macOS (needed for Keychain access) and as a `systemd --user` unit on
  Linux. Windows (ConPTY) is out of scope for v1.

### 4.2 Wire protocol (`@fleet/protocol`)

- **One multiplexed WebSocket per node, dialed out to the hub.**
  - JSON frames carry control traffic.
  - Binary frames carry terminal data: `[u32 channel][u64 seq][bytes]`.
- **Schemas** are versioned and validated with Zod. The package has zero transport dependencies,
  following DR-03.
- **Node → hub:** `hello` (node ID, daemon and Claude versions, OS, capabilities), `inventory`
  (accounts and sessions), `session.event` (hook or state change), `account.usage`,
  `term.snapshot{seq}`, binary term data, `rpc.result`.
- **Hub → node:** `rpc{spawn|kill|input|submitPrompt|interrupt|answerPermission|resize|snapshot|screenText|account.create|account.remove|listWorkdirs}`,
  `term.subscribe` / `term.unsubscribe`.
- **Late-join.** The hub requests a snapshot at sequence N, then forwards bytes after N. If a
  client falls too far behind, the hub drops it to "resync": a fresh snapshot.
- **Backpressure.** Bytes flow only for sessions that have a viewer. Unviewed sessions send events
  plus a text thumbnail every few seconds.
- **Input arbitration.** Each session has a driver lease (`human:<user>` or `supervisor`). Human
  keystrokes always win over the supervisor. Supervisor writes need the lease or are queued as
  suggestions.

### 4.3 Hub (`fleet-hub`)

- **Registry** of nodes, accounts and sessions, rebuilt from node inventories on reconnect.
- **Persistence** in SQLite through `node:sqlite` (built into Node 24, so no native dependency):
  events, session index, supervisor action audit, and optional recordings.
- **Relay.** Browser WebSocket sessions are fanned in and out to node channels.
- **Auth.**
  - Browsers: passkey or session cookie on the hub. For v1, the hub may bind only to the tailnet
    and rely on Tailscale ACLs.
  - Nodes: an enrollment token issued by the hub, swapped for a per-node key.
  - Origin checks on every WebSocket.
- **Policy.** Allowed workdir roots per node, allowed permission modes (`bypassPermissions` is off
  by default), session caps per node and per account.

### 4.4 Web UI (`@fleet/web`)

**Views**
- **Fleet.** Nodes, accounts with usage meters (7-day and 5-hour, with "observed at" times), and a
  session grid: state badge, last message and text thumbnail. A full terminal opens only on focus.
- **Session.** Full xterm.js (WebGL with DOM fallback), plus:
  - A **prompt composer** that uses `submitPrompt`, so mobile works.
  - A **key bar**: Esc, Tab, Shift+Tab, Ctrl+C, arrows, 1, 2 and 3.
  - Permission buttons that appear in `awaiting-permission`.
  - Viewer-size policy: the driver's size is used; other viewers scale.
- **Account onboarding.** A guided TUI login.
- **Supervisor panel.** The supervisor's own TUI, plus a feed of its actions.
- **Audit and replay.**

**Reuse:** the current frontend shell (Vite, React, Tailwind, router, TanStack Query, zustand),
`ws-manager`, layout, `SubscriptionMeters`, and the workdir autocomplete from `SpawnSessionModal`.

### 4.5 Supervisor

- The supervisor is **an ordinary Claude Code session** on the hub machine's node, started with
  `--mcp-config` pointing at the **`fleet` MCP server**. It is visible and steerable in the UI like
  any other session. No special runtime is needed, and it is plainly "using Claude Code with MCP
  tools".
- **Fleet MCP tools:**
  - Inventory: `fleet_list_nodes`, `fleet_list_accounts` (usage), `fleet_list_sessions` (state).
  - Lifecycle: `fleet_spawn(node, account?, cwd, model?, permissionMode?, name, prompt?)`,
    `fleet_kill`.
  - Interaction: `fleet_send_prompt`, `fleet_wait(session, until: idle|permission|any, timeout)`,
    `fleet_read_screen`, `fleet_last_message`, `fleet_answer_permission`, `fleet_interrupt`,
    `fleet_keys` (raw escape hatch).
- **Guardrails:**
  - Every action goes to the audit log and the UI feed.
  - The supervisor needs the driver lease.
  - Hub policy caps spawns, permission modes and budgets.
  - A "suggest-only" mode is available.
  - The supervisor cannot widen its own permissions.
- **Prior art in this repo:** Genesis (a persistent root agent with project tools, a FAB and a chat
  panel) and the `bridge_*` MCP tools in `@methodts/mcp`.

### 4.6 Account rotation as accounts deplete

This is the owner's primary use case (D-2).

**Account state:** `needs-login | ready | depleted(until resetsAt) | unknown`, plus a usage record
`{weekPct, weekResetsAt, sessionPct, sessionResetsAt, observedAt, source}`.

**Usage sources.** None of them touch tokens.

| Source | Freshness | Cost | Notes |
|---|---|---|---|
| Statusline `rate_limits` (per session, attributed to its account) | Live, but only while a session on that account is active | Free | Spike: `seven_day` only. `five_hour` was absent on this plan. |
| `/usage` probe: a short-lived hidden TUI session per account opens `/usage`, the daemon reads the screen and closes it | On demand or periodic (for example every 15 min, per account) | Free (local command, no model tokens) | Spike: shows "Current week (all models) 24% used · Resets Dec 16 at 10pm" and a per-model week. It read 24% while the statusline had read 15% about an hour earlier, so **prefer the probe as the authoritative value** and reconcile. |
| Limit hit, from the screen classifier (limit or reset notice) or a `StopFailure` hook | Immediate | Free | The definitive depletion signal |

**Placement.** A new session without an explicit account goes to the `ready` account on the
target node with the **most headroom** (lowest week percentage, then lowest session percentage).
Depleted accounts are skipped until `resetsAt`.

**Handoff.** When a session hits a limit:
1. The node stops the session.
2. It copies the transcript into the target account's `CLAUDE_CONFIG_DIR/projects/<slug>/`.
3. It respawns the session with `claude --resume <session-id>` in the same working directory, under
   the target account.
4. The conversation continues and the audit log records the move.

Handoff is manual (a UI button) or automatic (per-session `autoRotate`). It only works between
accounts on the **same node**, because the transcript and working directory are local.
Cross-account resume with a real second account is still to verify live (S-10).

**Reset.** At `resetsAt`, or when a probe shows headroom again, the account returns to `ready`.

## 5. What exists today and what happens to it

From the inventory of 2026-12-10.

**Keep or adapt**

| Asset | Where | Disposition |
|---|---|---|
| Event bus (`InMemoryEventBus`, sinks, `RuntimeEvent`) | `packages/runtime/src/event-bus/`, `ports/event-bus.ts` | **Keep.** Move into the hub and node packages |
| WsHub (topics, cursor replay) and frontend `ws-manager` | `packages/bridge/src/shared/websocket/`, `frontend/src/shared/websocket/` | **Adapt.** Add binary term frames and auth |
| Cluster model (`ClusterNode`, `ResourceSnapshot`, membership timings, `NetworkProvider` seam) | `packages/cluster/src/` | **Adapt.** Full mesh becomes hub-and-spoke; HTTP becomes outbound WSS |
| Native session discovery and startup recovery | `packages/bridge/src/ports/native-session-discovery.ts`, `startup-recovery.ts` | **Adapt.** Per-account directories; resume via `--resume` |
| Session persistence and transcript reader | `packages/bridge/src/domains/sessions/` | **Adapt.** Hooks first; transcripts are an unsupported format, so fallback only |
| Usage meters UI | `frontend/src/domains/tokens/SubscriptionMeters.tsx` | **Keep.** Feed it from the statusline |
| Usage poller (`/api/oauth/usage` with the token from `.credentials.json`) | `packages/bridge/src/domains/tokens/usage-poller.ts`, `scripts/start-bridge.js` | **Replace.** It reads credentials, which is a policy problem (§6.1) |
| Project discovery and workdir autocomplete | `domains/projects/`, `SpawnSessionModal.tsx` | **Adapt.** Drop the `.method/` requirement |
| Genesis concept | `domains/genesis/`, frontend `genesis/` | **Rewrite** as the supervisor (§4.5) |
| MCP server pattern | `packages/mcp` (`bridge_*` tools) | **Rewrite** as the `fleet` MCP server |
| `method-ctl` | `packages/method-ctl` | **Adapt** into `fleetctl` |
| Portable bundle, instance profiles, port and PID scripts | `scripts/pack-bridge.js`, `.method/instances/`, `scripts/kill-port.js`, `cleanup-claude.js` | **Adapt** |
| Frontend shell | `packages/bridge/frontend` (layout, router, Tailwind, Query, zustand) | **Keep the shell.** Delete the methodology pages |

**Recover from git** (deleted by PRD 028)

| Code | Recover with |
|---|---|
| PTY session lifecycle and `NodePtyProvider` port | `git show ec77d67e^:packages/bridge/src/domains/sessions/pty-session.ts`, `git show cfc561d8^:packages/bridge/src/ports/pty-provider.ts` |
| Pattern matchers (to mine for the gate classifier) | `git show ec77d67e^:packages/bridge/src/domains/sessions/pattern-matchers.ts` |
| React terminal viewer | `git show b8397a35^:packages/bridge/frontend/src/domains/sessions/Sessions.tsx` (rewrite on xterm 6) |

**Archive (out of scope for Fleet)**

- **Methodology core:** `methodts` (27.5K LOC), `pacta` (24.6K), the `pacta-*` providers and
  testkit, `pacta-trace-sqlite`, `pacta-playground`.
- **Cortex and indexing:** `agent-runtime`, `pacta-provider-cortex`, `fca-index` (already moved to
  `@fractal-co-design/fca-index`), `smoke-test`, `slm-server`, `samples/cortex-*` (5).
- **Bridge domains:** `build`, `experiments`, `methodology`, `registry`, `strategies`,
  `cost-governor`, most of `triggers`, and the matching frontend pages.
- **Trees:** `registry/` (53 files), `theory/`, `experiments/` (39 MB, except this spike),
  `.method/` governance (101 session directories, 249 retros, council), and most of `docs/` (58 PRDs,
  46 guides, 24 arch docs, 7 RFCs).

**Defects not to carry over**

- The bridge binds `0.0.0.0` with no auth (`server-entry.ts`). Guide 15 admits "direct bridge
  access is unauthenticated".
- Guide 15 and PRD 016 still describe the deleted `/sessions/:id/live` xterm page.
- `npm test` runs only published packages (`scripts/test-pkgs.mjs --published`), so bridge tests do
  not run in CI. CLAUDE.md claims otherwise.
- `SpawnSessionModal` hardcodes `http://chobits:11434` and `qwen3-coder:30b`.
- `~/.claude` paths are hardcoded in `tokens/config.ts`, `native-session-discovery.ts` and
  `start-bridge.js`.

**Published packages and external consumers**

- 16 `@methodts/*` packages are on npm. The release pipeline publishes them in lockstep with
  provenance (`.github/workflows/release.yml`).
- There are **live external consumers**. `t1-cortex` depends on `^0.3.0` of these packages:
  - `packages/apps/dev-agent`: `agent-runtime`, `pacta`, `pacta-provider-cortex`,
    `pacta-provider-claude-agent-sdk`.
  - `packages/cortex-sdk-ts`: the same four, plus `pacta-testkit`.
- Their transitive dependencies (`runtime`, `methodts`, `types`, `pacta-trace-sqlite`) must keep a
  maintained home before they are removed from this repository (D-1).

## 6. Constraints and risks

### 6.1 Policy

Not legal advice. Quotes are from code.claude.com/docs/en/legal-and-compliance and the Agent SDK
overview, read 2026-12-10.

- **Prohibited:**
  - Third-party apps that "offer Claude.ai login" or "route requests through Free, Pro, Max, or
    Ultra plan credentials on behalf of their users".
  - Developers "collect[ing], stor[ing], or intermediat[ing] Claude.ai credentials or session
    tokens".
- **Limits:** "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual
  usage of Claude Code and the Agent SDK."
- **Consumer terms** restrict automated or non-human access unless "we otherwise explicitly permit
  it".
**Decision D-2 (2026-12-10, project owner):**

> "I will be the ONLY user, I just want to manage my multiple accounts as they deplete."

Fleet is a **single-user, self-hosted** tool. Its job is to run the owner's own Claude Code
accounts on the owner's own machines, and to move work to another of those accounts when one
runs out of usage.

**Scope rules that follow from this decision.** These are design invariants. Tests enforce them where
possible.

| # | Rule | How the design enforces it |
|---|---|---|
| P-1 | **One human user.** No multi-user accounts, sharing, invitations or hosted mode. | The hub has one owner credential (§4.3); there is no user table. |
| P-2 | **Own accounts only, each logged in by the owner** through Claude Code's own `/login` in the TUI. | Account onboarding is an interactive TUI session the owner completes (§4.1). |
| P-3 | **Fleet never reads, stores or forwards credentials or tokens.** | Login status comes from `claude auth status`; usage comes from the statusline and the `/usage` screen. The token-reading usage poller is not carried over (§5). `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` are stripped from child environments. |
| P-4 | **Every worker is the official `claude` binary** in a terminal. Fleet does not reimplement Claude Code or call the model API with subscription credentials. | Sessions are PTYs running `claude`. |
| P-5 | **Rotation is about depletion.** When an account runs out, Fleet moves work to another of the owner's accounts, or waits for the reset. | §4.6 |

**Still to decide:** supervisor autonomy (D-3) is a product decision. For a single user it is not a
policy question.

### 6.2 First-party overlap

- **Remote Control** (`claude remote-control`, up to 32 sessions per server) already lets one
  account drive local sessions from claude.ai/code or the phone app.
- **Background sessions and agent view** (`claude --bg`, `claude agents`, `claude --resume <id>
  "prompt"`) already handle many local sessions and prompt injection.
- **What Fleet adds:**
  - One pane across **machines and accounts**.
  - A **supervisor** that can read screens and drive sessions.
  - Self-hosted relay and audit that do not go through claude.ai.
  - The raw TUI.
- **Strategy:** stay thin, use these primitives where they fit (S-5), and review the plan whenever
  Claude Code ships a related feature.

### 6.3 Technical

- **The TUI is not a contract.** It changes with every Claude Code release, so only the gate
  classifier depends on screen text. That classifier gets fixtures per version and a node startup
  compatibility probe (spawn, wait for `SessionStart`, check the version).
- **Remote code execution by design.** The hub can run arbitrary commands on every node, so auth,
  workdir allowlists, the audit log and the permission-mode policy are v1 requirements, not later
  hardening.
- **Durability.** A daemon restart drops PTYs. v1 resumes conversations; v2 adds a holder process
  or `--bg`.
- **Scale.** Each `claude` process plus its headless terminal costs a few hundred MB (to measure,
  S-4). Nodes need a cap.
- **macOS Keychain** needs a per-user LaunchAgent. Linux uses `.credentials.json` in the account
  directory.

## 7. Target layout

| Layer | Package | Contents |
|---|---|---|
| L0 | `@fleet/protocol` | Zod schemas and types for node↔hub↔browser, plus binary frame codec; `@fleet/protocol/browser` is its zod-free door |
| L1 | `@fleet/terminal` | PTY port (node-pty adapter), headless mirror, snapshot and sequence splice, screen text, process-tree cleanup |
| L1 | `@fleet/claude` | Claude Code adapter: argument builder, `--settings` generator (HTTP hooks, statusline chain), gate classifier with versioned fixtures, usage, transcripts |
| L1 | `@fleet/mcp` | `fleet_*` tools for the supervisor |
| L1 | `@fleet/web` | React and xterm.js UI (the hub serves its built files) |
| L1 | `@fleet/fake-claude` | Scripted stand-in for the Claude Code TUI |
| L2 | `@fleet/node` | Daemon: accounts, sessions, hook receiver, hub link, local API, durability |
| L2 | `@fleet/hub` | Registry, relay, SQLite store, auth, policy, audit |
| L3 | `@fleet/e2e` | End-to-end suites over real hub and node processes |
| CLI | `fleetctl` | Status, nodes, accounts, sessions, attach (not built) |

The `@fleet/*` scope was confirmed by D-4. Levels follow the imports, not the runtime: a package imports only lower
levels, through the other's `exports`, and node and hub never import each other. FCA is the repository's standard
(ADR-001, `docs/standards/architecture.md`), enforced by the gate `G-FCA`: ports for external dependencies, co-located
tests, a door per component, and these layer rules.

## 8. Decisions needed

| ID | Decision | Recommendation |
|---|---|---|
| D-1 | Where the methodology stack and the 16 published `@methodts/*` packages go | **Decided 2026-12-10.** Tagged `archive/methodology-final`, then deleted here in one commit. The published 0.3.x packages stay on npm, so `t1-cortex` (which uses `^0.3.0`) keeps working. Extracting them to their own repo (R-2) waits until they need a change |
| D-2 | Policy scope: users and accounts | **Decided 2026-12-10.** Single user (the owner); manage the owner's own accounts and rotate work as they deplete. Rules P-1 to P-5 in §6.1 |
| D-3 | How much autonomy the supervisor gets | Start suggest-only plus explicit "drive" grants per session. Full autonomy only behind policy, budgets and audit |
| D-4 | Product name, repo name and npm scope | **Decided 2026-12-10.** Product **Fleet**, GitHub repo `VledicFranco/fleet`, workspace scope `@fleet/*` (private, nothing is published) |
| D-5 | Session substrate | Own PTYs in v1 (validated). Decide v2 durability after S-5 and S-6 |
| D-6 | Network posture for v1 | Tailnet-only hub plus node enrollment tokens; add passkeys in Phase 6 |
| D-7 | Which governance rules survive (project card, council, retros, DR rules) | **Decided 2026-12-10.** None: the project card, council, retros and DR rules are archived with the rest. The working rules are in `CLAUDE.md` |
| D-8 | Renderer default | Fullscreen (alternate screen), matching Claude Code's default. Offer `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` per session if scrollback matters (S-3) |

## 9. Task list

`[x]` = done in this analysis. IDs are stable; reference them in PRDs and commits.

### Implementation status (v0, 2026-12-10)

The repository root is an npm workspace with nine packages: protocol, terminal, claude, node, hub, web, mcp, fake-claude and e2e. The contract between them is in `docs/spec.md`; how to run it is in `README.md`.

Checks:
- 62 unit tests, the typecheck and the six gates (`npm run gates`: G-FCA and the rest) pass.
- The Playwright suite runs a real hub and two nodes against fake-claude: 45 tests, about 3 minutes, all pass. It covers:
  - auth and its boundaries;
  - account login through the browser terminal;
  - TUI parity between browser and server;
  - composer and typing;
  - permissions;
  - late join and resize;
  - the `/usage` probe and placement;
  - auto-rotation and manual handoff;
  - node, hub and crash durability;
  - supervisor MCP, grants, suggestions, arbitration and audit.
  - process hygiene and failure handling (O-7): stopping a session, a node or the hub leaves no process behind, a node crash strands nothing, dead links are noticed, and failures are reported instead of crashing.
  - the guided UI: first-run onboarding, the New session dialog and repo picker, add and remove account, one-click trust and approve.
- The live suite (`npm run e2e:live`) runs the same flows against Claude Code 2.1.341 with Haiku, including a real supervisor driving a worker, and passes.

Bugs found and fixed while validating:
- An adopted `~/.claude` has to run with `CLAUDE_CONFIG_DIR` unset, because the stored login is keyed on whether the variable is set.
- The trust dialog defaults to "No, exit", so auto-trust now checks which option is highlighted before pressing Enter.
- A text-then-Enter injection could become a newline while the TUI was busy, so prompts are now always sent as bracketed pastes.
- The node now flushes session updates before every RPC reply, so the hub can read its own writes.
- The supervisor's API token could act as the owner by sending an `x-fleet-actor: human` header. The owner now has a separate token, and the API token always acts as the supervisor.

Process hygiene pass (same day, O-7). Bugs found and fixed:
- A browser WebSocket message over 1 MiB crashed the hub: sockets had no `error` listener. A big paste in a terminal could do it.
- Stopping a session only signalled `claude`. A child that ignored SIGHUP or left the process group (an MCP server, a background job) outlived it, and so did children spawned during the 4 s grace period of a stop that came right after a start. A `claude` that exited by itself left them behind too.
- After a daemon crash, a `claude` that ignored the hangup kept running next to its resumed copy, and helpers it had started were stranded for good.
- Two daemons could run on one data dir (both resuming the same sessions). The lock that fixes this first compared the wrong command line. The daemon that lost could then also overwrite `state.json` with an empty state on its way out.
- Stopping a session during a handoff let the handoff bring it back on the new account.
- A session that could not resume (workdir deleted, `claude` missing) aborted the node start. A missing binary also made every account look logged out, and spawn left a phantom session.
- A silently dead node link (sleep, network change) was never noticed by either side.
- Other hardening: SIGHUP and second-signal handling with a watchdog, fatal-error handlers, HTTP status codes (503/409/500 instead of 400), `/wait` that ends when its caller hangs up, the MCP server exits with its session, fetch timeouts in the MCP client.

UI redesign (same day): the web UI was rebuilt around what needs the owner. Sessions are the page, forms are dialogs with working defaults, and trust, approve and switch-account are one click. The design rules and their sources are in `packages/web/UX.md`. It added an owner-only `POST /api/sessions/:id/trust` and a workdir listing sorted by recent activity.

Phase 1 (repository repivot) was done on 2026-12-10 in a single commit. The old tree is at tag `archive/methodology-final`.

### Phase 0: Analysis, spikes and decisions
- [x] **A-1** Locate the TUI stack. It was removed by PRD 028 (`ec77d67e`, `b8397a35`, `cfc561d8`) and is recoverable from git (§5).
- [x] **A-2** Spike: Claude Code TUI rendered in the browser via node-pty, `@xterm/headless`, WebSocket and xterm.js (C1–C4).
- [x] **A-3** Spike: prompt injection, remote permission approval and per-session `--settings` hooks and statusline (C5, C6, C8, C9).
- [x] **A-4** Spike: account isolation with `CLAUDE_CONFIG_DIR` (C7).
- [x] **A-5** Research Claude Code docs: accounts, tokens, hooks, Remote Control, `--bg`, statusline, permissions, policy (§3.2, §6).
- [x] **A-6** Inventory the codebase with keep, adapt, recover and archive dispositions (§5).
- [ ] **S-1** Remote OAuth login end to end through the web TUI: URL, then pasting the code from another device. Test on a macOS LaunchAgent and on headless Linux; confirm where credentials land. *Partial: the full login flow through the web terminal is validated against fake-claude (e2e). The real OAuth flow on a LaunchAgent or headless Linux is still to do.*
- [x] **S-2** Multi-line prompts via bracketed paste (`\x1b[200~…\x1b[201~`), then Enter. Confirm `UserPromptSubmit` carries the full text. *Done: every prompt is sent as a bracketed paste, then Enter, with one retry if unacknowledged. A multi-line prompt arrives whole in `UserPromptSubmit` (live e2e).*
- [ ] **S-3** Mobile: iOS Safari and Android Chrome with xterm.js, IME, the key bar, the composer, and scrollback in alternate-screen versus classic renderer. *Partial (2026-12-12): the UI installs as an app (manifest, icons, a network-first service worker whose cached shell says "Can't reach the hub" when it is down; HTTPS through `tailscale serve`, docs/spec.md). Input on a phone is still unverified.*
- [ ] **S-4** Load test: N = 5, 10 and 20 sessions per node. Measure RSS per `claude` and per headless terminal, CPU, and output byte rates during streaming.
- [ ] **S-5** First-party background sessions: `claude --bg` plus attach (`claude --resume <id>`) in a PTY. Do they survive daemon restarts? Does the attach TUI behave the same?
- [ ] **S-6** PTY holder process: a detached per-session holder on a unix socket that survives daemon restarts. Compare it with S-5.
- [ ] **S-7** Relay latency, keystroke to echo, browser → hub → node over Tailscale and over WAN. Target p95 < 100 ms on LAN.
- [ ] **S-8** How `--settings` hooks and statusline merge with user and project settings. Build the statusline chaining. *Partial: the statusline relay can chain a base command, and live runs show the Fleet statusline. How hooks merge with user and project settings is still unverified.*
- [x] **S-9** Pre-trust behavior: do hooks fire before folder trust is accepted? Add gate-classifier fixtures for trust, onboarding, login and rate-limit screens. *Done: hooks fire only after folder trust is accepted (SessionStart comes after the trust gate, live). Classifier fixtures cover trust, onboarding, login, limit, usage panel and permission screens.*
- [ ] **S-10** Cross-account handoff with real accounts: copy the transcript into a second logged-in account's config directory, then `claude --resume <id>`. Confirm the conversation continues and `/usage` is charged to the new account. *Partial: handoff (transcript copy, `--resume`, then "continue") is validated end to end with fake-claude. It still needs a second real account.*
- [x] **S-11** `/usage` probe: it renders the week and per-model usage with reset times, reads cleanly from the headless screen, and needs no tokens (`results/06-usage.png`).
- [ ] **D-1, D-3 … D-8** Record each open decision in §8 (one line each, with date). D-2 is done. *D-1, D-4 and D-7 recorded 2026-12-10; D-3, D-5, D-6 and D-8 remain open.*

### Phase 1: Repository repivot and cleanup (done 2026-12-10)
- [x] **R-1** Tag `archive/methodology-final` on `master` and push it. *Done 2026-12-10.*
- [ ] **R-2** Extract the published `@methodts/*` packages, with history, to their new home (D-1). Check external consumers (Cortex tenant apps) and add `npm deprecate` notices or redirect them. *Deferred (D-1): the packages stay published on npm; extract them from the tag when one needs a change.*
- [x] **R-3** Delete the archived packages, `samples/`, `registry/`, `theory/`, `experiments/` (move `exp-fleet-tui-web` to `spikes/`), and `.method/` governance artifacts per D-7. *Done. The spike lives in `docs/spikes/tui-web/`.*
- [x] **R-4** Move the methodology docs (`docs/prds`, `guides`, `arch`, `rfcs` 001–007, `fractal-component-architecture` per D-7) to the archive. Keep this RFC as `docs/rfcs/001`, or as the first ADR of the new repo. *Done: every methodology doc was removed (recover from the tag); this RFC is now `docs/rfcs/001-fleet.md`.*
- [x] **R-5** Rewrite `CLAUDE.md` (essence, commands, layer stack, delivery rules), `README.md`, `INTEGRATING.md` (delete or replace), `CODEOWNERS` and `.method/project-card.yaml`. *Done: `CLAUDE.md` and `README.md` rewritten; `INTEGRATING.md`, `CODEOWNERS` and `.method/` removed.*
- [x] **R-6** Rework root `package.json` scripts (drop `bridge:*` and `run-method`; add `fleet:node`, `fleet:hub` and `dev`), `tsconfig` references, `scripts/test-pkgs.mjs` (test every package, internal ones included), and `scripts/release.mjs`. *Done: the root is the Fleet workspace (`npm run hub`, `npm run node`, `npm test`, `npm run e2e`); the old scripts are gone.*
- [x] **R-7** CI: make `ci.yml` run all package tests plus a Playwright TUI smoke test against a fake `claude` binary. Rework `release.yml` for the new packages, or disable publishing until D-4. *Done: `.github/workflows/ci.yml` runs the typecheck, unit tests and the Playwright suite against fake-claude on every push and pull request. `release.yml` was removed; nothing is published (D-4).*
- [x] **R-8** Remove dead configuration: `.env.tpl` and 1Password variables that only methodology domains used, `GENESIS_*`, `CLUSTER_*`, the Ollama and Cortex settings, and `.method/instances` (replace with fleet profiles). *Done: `.env.tpl`, `.mcp.json`, `.fca-index.yaml` and every methodology setting removed.*
- [x] **R-9** Make `npm ci && npm run build && npm test` pass on the stripped tree before any new code lands. *Done: `npm ci`, typecheck, unit tests and the Playwright suite pass on the stripped tree.*

### Phase 2: Foundations
- [x] **F-1** `@fleet/protocol`: Zod schemas for every message in §4.2, a versioned `hello` handshake, a binary frame codec, and round-trip tests. *Done in v0; 4 tests.*
- [x] **F-2** `@fleet/terminal`: PTY port and node-pty adapter (fixing the npm 11 `allowScripts` and `spawn-helper` problem), headless mirror, snapshot and sequence splice, a key encoder (Enter, Esc, arrows, Ctrl+C, Shift+Tab, bracketed paste), and `screenText`. Tests use a scripted fake TUI. *Done in v0; node-pty `spawn-helper` fixed by postinstall.*
- [x] **F-3** `@fleet/claude`: argument builder; environment sanitization (strip `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT`); `--settings` generator with HTTP hooks and statusline chain; state machine; gate classifier with versioned fixtures; startup compatibility probe. *Done in v0; the startup probe records the `claude` version but does not yet block (see O-3).*
- [x] **F-4** Recover and port the useful parts of the deleted PTY code (§5) into F-2 and F-3. Do not revive regex output parsing. *Superseded: written fresh (no regex output parsing). The old code was not ported.*
- [x] **F-5** Move the event bus and WsHub out of `runtime` and `bridge` into the new packages. *Superseded: Fleet is self-contained (hub WebSocket fan-out and SQLite events). Nothing moved out of `bridge`/`runtime`.*

### Phase 3: Node daemon
- [x] **N-1** Account manager: create from a template, list, remove, per-account directory layout, and a login session flow driven by the gate classifier. *Done in v0; also adopts an existing logged-in config dir such as `~/.claude`.*
- [x] **N-2** Session manager: spawn, kill (with exit escalation), input, `submitPrompt` (acknowledged by `UserPromptSubmit`), interrupt, `answerPermission`, resize, snapshot, caps. *Done in v0;*
- [x] **N-3** Hook receiver: loopback HTTP endpoint with a per-session secret, feeding the state machine and event emission. *Done in v0;*
- [x] **N-4** Usage telemetry: statusline sink, then `account.usage` with an "observed at" time. No token access. *Done in v0; plus the `/usage` probe.*
- [x] **N-5** Hub link: outbound WSS, enrollment, reconnect with backoff, inventory resync, term channel subscribe and unsubscribe, backpressure. *Done in v0; events raised while the link is down are queued. Ping/pong heartbeat on both sides (`FLEET_HEARTBEAT_MS`) since O-7.*
- [x] **N-6** Durability v1: persist session metadata and resume with `--resume <id>` on restart, adapting `startup-recovery.ts`. Clean up orphans by PID file. *Done in v0. Closing the PTY hangs up claude's process group, but not children that ignore SIGHUP or left the group, nor a claude that ignores the hangup. Since O-7 the node keeps `procs.json` (pid and command line of what each claude started) and a `node.lock`, and ends leftovers before resuming.*
- [ ] **N-7** Workdir roots allowlist, git repository discovery (adapting `projects/discovery-service.ts`), and an optional worktree per session. *Partial: roots allowlist and workdir discovery (git repos first) are done; an optional worktree per session is not.*
- [ ] **N-8** Packaging: bundled CLI, macOS LaunchAgent and `systemd --user` unit, `fleet-node doctor` (checks `claude` version, node-pty, Keychain access, hook round trip). *Partial: only the `bin/` launchers exist; no LaunchAgent, systemd unit or `doctor` yet.*

### Phase 4: Hub and web UI
- [x] **H-1** Hub server: node registry, RPC routing, relay with sequence splicing and resync, SQLite store (`node:sqlite`) for events, sessions and audit. *Done in v0;*
- [x] **H-2** Auth v1 (D-6): tailnet bind or reverse proxy, node enrollment tokens, origin checks, WebSocket auth. *Done in v0; password cookie (HMAC, SameSite=Strict), node enrollment token, WebSocket origin check, login rate limit.*
- [x] **H-3** Policy engine: workdir roots, permission modes, and session caps per node and per account. *Done 2026-12-17: per-account caps through the hub's `FLEET_MAX_SESSIONS_PER_ACCOUNT` (`rules/caps.ts`, enforced in `Hub.rpc` for spawn, revive and handoff; every account pick skips a full one); tests in `packages/hub/src/api/caps.test.ts`, `rules/rules.test.ts`, `lysica/keep.test.ts`.*
- [x] **H-4** Web: fleet view (nodes, accounts and usage meters, session grid with thumbnails and state badges). *Done in v0;*
- [x] **H-5** Web: session view (xterm.js with WebGL or DOM fallback, Unicode 11, fit and scale policy, composer, key bar, permission buttons, driver lease indicator). *Done in v0; the supervisor grant selector stands in for the driver-lease indicator.*
- [x] **H-6** Web: account onboarding (guided TUI login) and account settings. *Done in v0;*
- [ ] **H-7** Web: event timeline, audit log, and optional asciicast replay. *Partial: event timeline and audit page are done; asciicast replay is not.*
- [ ] **H-8** Delete the old bridge frontend pages and backend domains once their parity items are done.

### Phase 5: Supervisor
- [x] **V-1** `@fleet/mcp`: the `fleet_*` tools from §4.5, with JSON schemas, timeouts and clear error text. *Done in v0; 13 tools.*
- [x] **V-2** Supervisor bootstrap: a Claude Code session on the hub's node with `--mcp-config` and an `--append-system-prompt` charter. *Done in v0; validated live with a real Haiku supervisor.*
- [x] **V-3** Driver lease and arbitration: humans preempt; the supervisor runs suggest-only unless granted (D-3). *Done in v0; observe grant turns prompts into suggestions; human typing returns 409; grants are owner-only.*
- [ ] **V-4** Action feed and audit in the UI, a per-supervisor budget and spawn caps. *Partial: action audit is done; per-supervisor budget and spawn caps are not.*
- [ ] **V-5** Evaluation: scripted scenarios such as "unstick a session waiting on permission", "fan a task out to three sessions on two nodes" and "pick the least-used account". Measure success and false actions. *Partial: scripted scenarios run in e2e (with fake-claude, plus one live). Success and false-action rates are not measured.*
- [x] **V-6** Lysica, the commander ([ADR-005](../decisions/ADR-005-lysica-the-commander.md)): the supervisor with a persona, a page to talk to her by text or voice, a living avatar and stickers, Gemini's studio (paint, edit, look, search) as MCP tools, and the owner's "Lysica drives every worker" switch. *Done 2026-12-12 in fake mode (`packages/e2e/tests/lysica.spec.ts`, a fake Gemini); not yet run live.*
- [x] **V-7** Lysica is the only supervisor and always awake ([ADR-008](../decisions/ADR-008-lysica-is-the-supervisor-and-always-awake.md)): the generic supervisor route and panel are gone; the hub's keeper revives her session (`session.revive`, her conversation kept), moves it to an account with headroom, or starts her, and retires a duplicate; her card heads the fleet page. *Done 2026-12-14 in fake mode (`lysica.spec.ts`); not yet run live.*

### Phase 6: Hardening and operations
- [ ] **O-1** Threat model document (the RCE gateway, node compromise, a malicious repository prompt-injecting the supervisor through screen text) and the mitigations.
- [ ] **O-2** Auth v2: passkeys on the hub, per-node keypairs, key rotation.
- [ ] **O-3** Claude Code version drift: compatibility matrix in CI (fixtures per version), plus a node startup probe that blocks unknown major versions.
- [ ] **O-4** Observability: hub metrics, per-node health, and latency for each session's relay.
- [ ] **O-5** Docs: architecture (`docs/arch/` one file per concern), operator guide (install node, enroll, add account, log in), and security guide. *Partial: there is a `README.md` operator quick start; the arch and security guides are not written.*
- [x] **O-6** Policy scope decided (D-2): single user with own accounts, rules P-1 to P-5. Re-open only if the single-user scope ever changes.
- [x] **O-9** Canary releases ([ADR-006](../decisions/ADR-006-canary-releases-through-fleet-keeper.md)): `fleet-keeper` runs the hub and the nodes from releases (commits built under the keeper's data dir), owns the hub's port and hands connections to the new hub only once it serves, rolls back a hub or node that fails its watch, and moves the nodes one at a time when their sessions are between turns. The owner releases from the dashboard; the supervisor (`fleet_release`) only once the owner allows it, and only the release branch. *Done 2026-12-12 in fake mode: `packages/e2e/tests/release.spec.ts` (a good release through the dashboard with no request dropped, a hub that will not start, a hub that dies after the switch, a node that fails its canary, the owner's switch and the supervisor's branch) and `packages/keeper/src/run/run.test.ts` (the keepers' state machines). Not yet run on the owner's own Fleet.*
- [x] **O-8** Engineering system for autonomous agent work: fractal component architecture as the standard, enforced by gates (`G-FCA`, `G-PACKAGE-SHAPE`, `G-FILE-SIZE`, `G-PRIVATE-DATA`, `G-DOCS-SYNC`, `G-AGENT-TOOLING`); local CI before main (`tools/ci-local.sh`, pre-push hook); agent hooks, `/auto-*` skills, agents and the autonomous lane (ADR-001 to ADR-004). *Done 2026-12-11: every package has its door and README; node, hub, web and fake-claude were split into components; the pure rules came out with tests (unit tests 38 → 62). The lane ships switched off.*
- [x] **O-7** Process hygiene and failure handling: a session that is stopped or exits takes everything it started with it (process group and descendants, SIGTERM then SIGKILL). A crashed node strands nothing (`procs.json`, leftover claude reaped before resume). One daemon per data dir (`node.lock`). Heartbeats on every socket. Graceful and forced shutdown for hub and node. Start failures are reported per session. A kill wins over a concurrent handoff. *Done 2026-12-10; `packages/e2e/tests/hygiene.spec.ts` (15 tests) and `packages/terminal/src/proctree.test.ts`. Limit: a process that leaves claude's process group in the instant between the last look and claude's death is not seen.*
