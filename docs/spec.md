# Fleet: implementation spec (v0.1)

This is the contract between the packages in `packages/`. The design rationale is in
[`docs/rfcs/001-fleet.md`](rfcs/001-fleet.md). The types live in
`packages/protocol/src/` (`model.ts`, `messages.ts`, `frames.ts`, `keys.ts`). **The protocol package
is the source of truth. If this file and the protocol disagree, the protocol wins.**

## Processes

| Process | Entry | Role |
|---|---|---|
| `fleet-hub` | `packages/hub/src/main.ts` | HTTP and WebSocket server: serves the web UI, REST API, `/ws` (browsers) and `/ws/node` (nodes); SQLite at `<dataDir>/fleet.db` |
| `fleet-node` | `packages/node/src/main.ts` | Runs on each computer and dials out to the hub; owns accounts (`<dataDir>/accounts/<id>` = `CLAUDE_CONFIG_DIR`) and sessions (PTYs running `claude`) |
| `fake-claude` | `packages/fake-claude/bin/fake-claude.mjs` | Scripted Claude Code TUI test double; the node uses it when `FLEET_CLAUDE_BIN` points at it |
| fleet MCP | `packages/mcp/src/main.ts` | stdio MCP server that the supervisor's Claude Code session loads; calls the hub REST API with a bearer token |

### Configuration (environment variables)

- **Hub**
  - `FLEET_HUB_PORT` (default 7300), `FLEET_HUB_HOST` (default 127.0.0.1), `FLEET_HUB_DATA`.
  - `FLEET_HUB_PASSWORD`: owner password. If unset, one is generated into `<data>/secrets.json` and printed.
  - `FLEET_NODE_TOKEN`, `FLEET_API_TOKEN` and `FLEET_OWNER_TOKEN`: generated into `secrets.json` if unset.
  - `FLEET_ALLOWED_PERMISSION_MODES`: default `default,acceptEdits,plan,auto,dontAsk`.
- **Node**
  - `FLEET_HUB_URL` (for example `ws://127.0.0.1:7300`), `FLEET_NODE_TOKEN`, `FLEET_NODE_NAME`, `FLEET_NODE_DATA`.
  - `FLEET_ROOTS`: comma-separated workdir roots; spawning is refused outside them.
  - `FLEET_CLAUDE_BIN` (default `claude`), `FLEET_MAX_SESSIONS` (default 8).

## Auth (single user, RFC §6.1 P-1)

- **Browser:** `POST /api/login {password}` sets the `fleet_session` cookie (HMAC-signed, HttpOnly, SameSite=Strict). This makes the actor `human`.
- **Supervisor (MCP):** `Authorization: Bearer <FLEET_API_TOKEN>`. The actor is always `supervisor`; no header changes it.
- **Owner scripts (and e2e):** `Authorization: Bearer <FLEET_OWNER_TOKEN>`. The actor is `human`. This token is never given to a session.
- **Human-only endpoints:** grant changes, autoRotate changes, accepting suggestions, account creation, removal and login. A supervisor bearer gets 403 on these.
- **Nodes:** connect to `/ws/node` with `Authorization: Bearer <FLEET_NODE_TOKEN>`. A wrong token gets 401 at upgrade.
- **Browser WebSocket** `/ws` requires the cookie (otherwise 401).

## REST API (hub)

All bodies are JSON. Errors are `{error: string}` with an HTTP status.

```
POST   /api/login {password}            -> {ok:true} + cookie       (401 on wrong password)
POST   /api/logout                      -> {ok:true}
GET    /api/me                          -> {actor}                  (401 if not logged in)
GET    /api/fleet                       -> FleetState {nodes, accounts, sessions, events(last 200), suggestions(pending)}
GET    /api/workdirs?nodeId=&q=         -> {dirs: string[], items: WorkdirItem[]}  (git repos first, most recently touched first)
POST   /api/sessions/:id/trust          (human only) -> {ok}  answers the folder-trust gate with "Yes" (verified selection)
POST   /api/sessions {nodeId, accountId?, cwd, name?, model?, permissionMode?, prompt?, autoRotate?}
                                         -> SessionInfo. With no accountId the hub picks the ready account on that node
                                            with the most headroom; 409 if there is none.
GET    /api/sessions/:id                -> SessionInfo
DELETE /api/sessions/:id                -> {ok:true}  (kill)
POST   /api/sessions/:id/forget         -> {ok:true}  (remove an exited session)
POST   /api/sessions/:id/prompt {text}  -> {accepted:boolean} | 202 {suggestion} (supervisor without the drive grant)
POST   /api/sessions/:id/keys {keys?: string[], data?: string} -> {ok:true}
POST   /api/sessions/:id/interrupt      -> {ok:true}
POST   /api/sessions/:id/answer {choice:number} -> {ok:true}
GET    /api/sessions/:id/screen         -> {text}
GET    /api/sessions/:id/events?limit=  -> {events: FleetEvent[]}
POST   /api/sessions/:id/wait {until:'idle'|'permission'|'change'|'exited', timeoutMs?} -> {session, timedOut}
POST   /api/sessions/:id/handoff {accountId?}  -> SessionInfo (same node; picks the best other account if omitted)
POST   /api/sessions/:id/grant {grant:'observe'|'drive'}     (human only) -> SessionInfo
POST   /api/sessions/:id/auto-rotate {autoRotate:boolean}    (human only) -> SessionInfo
POST   /api/accounts {nodeId, name, adoptConfigDir?} (human only) -> AccountInfo (adoptConfigDir: use an existing, already logged-in CLAUDE_CONFIG_DIR such as ~/.claude; never deleted)
POST   /api/accounts/:id/login          (human only) -> SessionInfo (role 'login'; finish the login in its terminal)
POST   /api/accounts/:id/refresh        -> AccountInfo (re-runs `claude auth status`)
POST   /api/accounts/:id/probe          -> AccountInfo (runs the /usage probe)
DELETE /api/accounts/:id                (human only) -> {ok:true}
POST   /api/supervisor {nodeId, accountId?, model?, cwd?} (human only) -> SessionInfo (role 'supervisor', with the fleet MCP)
GET    /api/suggestions                 -> {suggestions}
POST   /api/suggestions/:id/accept      (human only) -> {ok:true}  (sends the text as a prompt)
POST   /api/suggestions/:id/dismiss     (human only) -> {ok:true}
GET    /api/audit?limit=                -> {events}  (events whose kind starts with "audit.")
```

### Arbitration (RFC §4.2)

- If a human typed into a session in the last 10 s, supervisor writes to it return 409 `human is typing`.
- Supervisor `prompt` on a session with grant `observe` creates a suggestion (202). Its `keys`, `interrupt`, `answer` and `kill` return 403.
- Supervisors cannot touch `login` or `probe` sessions.

## Browser WebSocket `/ws`

- **On connect** the hub sends `{t:'fleet', ...FleetState}`, then deltas: `node`, `account`, `account.removed`, `session`, `session.removed`, `event`, `suggestion` (see `HubToBrowser`).
- **Attach a terminal:** send `{t:'attach', sessionId}`.
  - The hub replies with `{t:'term.snapshot', sessionId, seq, cols, rows, data}`.
  - Then it streams **binary** frames (`decodeTermFrame`) with seq > snapshot.seq.
  - The client does `term.resize(cols, rows)` and `term.write(data)`, then writes the frames for that sessionId in order.
- **Input:** `{t:'input', sessionId, data}`. This marks human activity.
- **Resize:** `{t:'resize', sessionId, cols, rows}`, sent by the viewer that is driving.
- **Detach:** `{t:'detach', sessionId}`.

## Node <-> hub `/ws/node`

1. The node sends `hello`, then `inventory`.
2. The hub replies `welcome`, then sends `rpc` (see `RpcMethods`) and `term.sub` / `term.unsub`.
3. The node answers each `rpc` with `rpc.result` (same id).
4. While subscribed, the node streams binary term frames for that session.
5. Session and account changes go up as `session` / `account` messages.
6. Hook-derived and lifecycle events go up as `event`.

## Session lifecycle (node)

**Spawning `claude`**
- Arguments: `--session-id <uuid> -n <name> --settings <file>`, plus `--model` / `--permission-mode` if given, plus `--mcp-config <file> --append-system-prompt <charter>` for supervisors.
- Resume: `--resume <uuid>` replaces `--session-id` (used after a node restart or a handoff).
- Environment: `TERM=xterm-256color`, `COLORTERM=truecolor`, `CLAUDE_CONFIG_DIR=<account dir>`. `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT` are removed.

**The generated settings file**
- `hooks` for UserPromptSubmit, PreToolUse, PostToolUse, PermissionRequest, Stop, StopFailure and Notification: `{type:'http', url:'http://127.0.0.1:<port>/hook/<sid>', headers:{Authorization:'Bearer <secret>'}}`.
- SessionStart and SessionEnd: `{type:'command', command:'<node> <relay> <url> <secret>'}`. Real Claude Code does not call HTTP hooks for SessionStart.
- `statusLine`: `{type:'command', command:'<node> <statusline-relay> <url> <secret>'}`.

**State transitions**
- `spawning` → (screen classifier) `gate` → SessionStart or idle prompt box → `idle`.
- `UserPromptSubmit` → `busy`; `PermissionRequest` → `awaiting-permission`; `PostToolUse` → `busy`; `Stop` → `idle` (sets `lastMessage`).
- A limit notice on screen or a rate-limit `StopFailure` → `limited` (also marks the account `depleted`).
- PTY exit → `exited`.

## Screens fake-claude must reproduce

These are taken from the real 2.1.341 spike (`docs/spikes/tui-web/results`). The
classifier in `packages/claude` matches these strings, so keep them verbatim.

- **Trust:** `Quick safety check: Is this a project you created or one you trust?`, with options `❯ No, exit` and `Yes, I trust this folder`, and footer `enter to confirm · esc to cancel`. The default selection is "No, exit"; Down then Enter trusts.
- **Onboarding:** `Let's get started.` and `Choose the text style that looks best with your terminal`, with the theme list; Enter continues.
- **Login:** `Select login method:` with `❯ 1. Claude account with subscription · Individual, Team, or Enterprise`, `2. Anthropic Console account · API usage billing` and `3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI`.
  - After choosing 1: `Browse to the following URL to sign in:` plus a URL, then `Paste code here if prompted >`.
  - Entering a code (fake: any non-empty code) shows `Login successful. Press Enter to continue…`.
- **Main:** header `Claude Code v<ver>`, `<Model> · Claude Max`, `<cwd>`; a prompt box between two `─` rules starting `❯ `; footer `  ⏵⏵ <mode> mode on (shift+tab to cycle)`.
- **Turns**
  - Busy: `✻ Thinking… (esc to interrupt)`.
  - User line: `❯ <prompt>`.
  - Answer: `⏺ <text>`; done line: `✻ Baked for 1s`.
- **Permission:** `Do you want to create <file>?` with options `❯ 1. Yes`, `2. Yes, and switch to accept edits…` and `3. No`.
- **Limit reached:** `You've hit your weekly limit · resets Dec 16 at 10pm`.
- **`/usage`**
  - Tabs line `Settings  Status   Config   Usage   Stats`.
  - `Current session`, then a bar line `<bar>  <n>% used`, then `Resets 3pm (Etc/UTC)`.
  - `Current week (all models)`, then `<bar>  <n>% used`, then `Resets Dec 16 at 10pm (Etc/UTC)`.
  - Footer `←/→ to switch · esc to close`.
