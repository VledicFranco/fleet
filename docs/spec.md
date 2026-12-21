# Fleet: implementation spec (v0.1)

This is the contract between the packages in `packages/`. The decisions behind it are in
[`docs/decisions/`](decisions/README.md). The types live in
`packages/protocol/src/` (`model.ts`, `messages.ts`, `frames.ts`, `keys.ts`). **The protocol package
is the source of truth. If this file and the protocol disagree, the protocol wins.**

## Processes

| Process | Entry | Role |
|---|---|---|
| `fleet-hub` | `packages/hub/src/main.ts` | HTTP and WebSocket server: serves the web UI, REST API, `/ws` (browsers) and `/ws/node` (nodes); SQLite at `<dataDir>/fleet.db` |
| `fleet-node` | `packages/node/src/main.ts` | Runs on each computer and dials out to the hub; owns accounts (`<dataDir>/accounts/<id>` = `CLAUDE_CONFIG_DIR`) and sessions (PTYs running `claude`) |
| `fleet-keeper` | `packages/keeper/src/main.ts` | Optional. `fleet-keeper hub` owns the hub's port and runs the hub from a release; `fleet-keeper node` runs a node from one. Releases are canaried and rolled back (see «Releases») |
| `fake-claude` | `packages/fake-claude/bin/fake-claude.mjs` | Scripted Claude Code TUI test double; the node uses it when `FLEET_CLAUDE_BIN` points at it |
| fleet MCP | `packages/mcp/src/main.ts` | stdio MCP server that the supervisor's Claude Code session loads; calls the hub REST API with a bearer token |

**The web UI is an installable app.** The hub serves the built UI without a login: the page, `/manifest.webmanifest`
(`application/manifest+json`: standalone, Fleet's planet-and-moons logo as 192 and 512 px icons, maskable too) and `/sw.js`, the
service worker (scope `/`; network first, the app shell from its cache only when the hub cannot be reached: no answer,
or a proxy's 502/503/504; it never answers `/api/` or `/ws`). Those three are `cache-control: no-store`; everything else `max-age=300`. A path with no
file behind it gets the page if it has no extension (a route) and a 404 if it has one, so a removed worker can be
dropped. When `/api/me` fails with anything but a 401 (no answer, a proxy's 502), the page says "Can't reach the hub"
and retries every 3 s, one check at a time, each giving up after 5 s; the worker likewise waits at most 5 s for the
page's or a shell file's response to start (never cutting a download that has started). Only a 401 asks the hub for a new cookie (ADR-013); the hub's own 403 (`{error}`, at `/api/me` or that login: a name it does not answer to) or a cookie the browser will not keep says so on a «Fleet can't open here» card, until Try again. Browsers offer to install it only on a secure origin: HTTPS (for example `tailscale serve`, see the
README) or `localhost`. The page loads `/app.js?v=<content hash>` and `/app.css?v=<content hash>`, so a new page is
never paired with the build before's bundle from the browser's cache (the worker's cached shell matches them
without the query). Each build has an id, its code by content, written into `app.js` itself and into
`dist/build.json`, which the hub reads each time it sends `hub.web`. A page whose code's id is not `hub.web` (left
open through a release, or a rebuild and restart of the hub, as an installed app on a phone is) shows «Fleet was
updated» with Reload in the top bar once it has reconnected; when either id is unknown (a build or a hub from before
ids) it shows nothing. A release that leaves `app.js` and `app.css` as they were changes no id. The page never
reloads on its own: a half-typed prompt to a session or to Lysica survives a reload (kept in that browser, ADR-016), an open dialog does not.

### Configuration (environment variables)

- **Hub**
  - `FLEET_HUB_PORT` (default 7300), `FLEET_HUB_HOST` (default 127.0.0.1), `FLEET_HUB_DATA`.
  - `FLEET_NODE_TOKEN`, `FLEET_API_TOKEN` and `FLEET_OWNER_TOKEN`: generated into `secrets.json` if unset.
  - `FLEET_HUB_ALLOWED_HOSTS` (comma-separated, default none): more names a browser may call the hub by (see «Auth»), beyond any IP address, `localhost`, `*.ts.net` and the host of `FLEET_HUB_PUBLIC_URL`. A URL counts for its host, a Unicode name for its punycode; an entry naming no host is ignored with a warning at start.
  - `FLEET_ALLOWED_PERMISSION_MODES`: default `default,acceptEdits,plan,auto,dontAsk`.
  - `FLEET_MAX_SESSIONS_PER_ACCOUNT` (default unset: no cap per account; a whole number from 1 to 1000): how many worker and supervisor sessions one account may run at once (not exited; login and probe sessions do not count; starts the node has not answered yet do). A spawn, a revive or a handoff onto a full account is refused with 409 (`account <name> has reached its session cap (<n>)`); the hub's own pick (a spawn without an account, rotation, tasks, Lysica's keeper) skips full accounts. A rotation the cap blocked says so once in `rotation.unavailable` (`data.cap` is the cap; `data.reason` says it in words) and is tried once more when a place frees up on that node (a counted session exits, moves or is removed, or a start fails); a start that timed out or lost its link keeps its place 30 s, until its node can report it (one that makes a worktree: until 4 minutes after it was asked, or its session turns up). Each node's `FLEET_MAX_SESSIONS` still applies.
  - `FLEET_HUB_PUBLIC_URL` (the URL supervisors' MCP servers call), `FLEET_ROTATE_RESUME_PROMPT` (default `continue`), `FLEET_HUMAN_ACTIVE_MS` (default 10000).
  - `FLEET_HEARTBEAT_MS` (default 15000): the hub pings every node and browser socket this often and drops one that has not answered by the next ping.
  - `GEMINI_API_KEY`: the owner's Gemini key for Lysica's studio and voice (see «Lysica»). Unset: everything else works and those routes answer 503. `npm run hub` reads it from a gitignored `.env.local` at the repository root if the shell does not set it.
  - `FLEET_LYSICA_VOICE` (default `Leda`): the Gemini prebuilt voice Lysica speaks with. `FLEET_GEMINI_BASE_URL`: another Gemini endpoint (tests point it at a fake).
  - `FLEET_LYSICA_PERSONA` (default `<data>/persona.json`): the file that holds Lysica's persona (see «Lysica»). No file there: the built-in persona.
  - `FLEET_MEMORY` (default on; `off` disables): the hub's memory (see «Memory»), in `<data>/memory.db`. `FLEET_MEMORY_EMBED` (default `local`): how search by meaning gets its vectors: `local` runs EmbeddingGemma in a child process of the hub (`packages/embed`; the model, about 320 MB, is downloaded once from Hugging Face into `<data>/models`, and no text leaves the computer; the model is pinned to one Hugging Face commit; the child sees only the OS basics, proxy and `HF_*` variables (none
  whose name holds TOKEN, KEY or SECRET) and `FLEET_EMBED_CACHE`, set by the hub, never the hub's tokens or keys; it stops after 5 idle minutes, and
  after a failed load it is not started again for 10 minutes); `gemini` sends prompts and replies to Gemini's embedding model (needs `GEMINI_API_KEY`; the owner's choice); `off` searches by words only. `FLEET_MEMORY_DIMS` (default 256; `local` takes 768, 512, 256 or 128): the vectors' size; changing the model or size rebuilds every vector. `FLEET_MEMORY_DAYS` (default 180): episodes older than this are deleted daily. `FLEET_MEMORY_MIN_SIMILARITY` (default: the model's own floor, 0.5 for the local model, else 0.55): the cosine floor for a match by meaning.
  - `FLEET_SUPERVISOR_MAX_WORKERS`, `FLEET_SUPERVISOR_STARTS_PER_HOUR`, `FLEET_SUPERVISOR_STUDIO_PER_DAY` (each unset by default: that limit caps nothing; a whole number up to 1000 workers, 10000 starts and 100000 studio calls, `0` forbids; any other value warns and counts as `0`, so a typo never lifts a limit): the supervisor's budget (V-4, «Arbitration»). The owner is never limited.
  - `FLEET_SUPERVISOR_GATE` (default `shadow`; `off` disables): the supervisor's provenance gate (see «Arbitration»).
  - `FLEET_LYSICA_KEEP` (default on; `off` disables): the hub keeps Lysica awake (see «Lysica»). The e2e harness turns it off for every spec but Lysica's. `FLEET_LYSICA_MODEL`: her model (Claude Code's default when unset).
  - `FLEET_VAULT_KEY` (default `keychain`; `file`): where the vault's master key lives (see «Vault»): the OS keychain, or `<data>/vault.key` (mode 0600). Without a usable keychain the hub uses the file and says so.
  - `FLEET_MONGO_URL` (a `mongodb://` URL; the database is its path, `fleet` when it names none; a root user of the `mongo` image needs `?authSource=admin`) and `FLEET_PG_URL` (a `postgres://` URL to Postgres with pgvector): the master's datastores (see «Datastores»). Both optional; unset, `GET /api/datastores` says so. Never logged or returned.
- **Node**
  - `FLEET_HUB_URL` (for example `ws://127.0.0.1:7300`), `FLEET_NODE_TOKEN`, `FLEET_NODE_NAME`, `FLEET_NODE_DATA`.
  - `FLEET_ROOTS`: comma-separated workdir roots; spawning is refused outside them.
  - `FLEET_CLAUDE_BIN` (default `claude`; on Windows it must be Claude Code's `.exe`, or a name found as one on `PATH`: an npm `.cmd` or sh shim is refused, since cmd.exe would reparse the session's arguments), `FLEET_MAX_SESSIONS` (default 8), `FLEET_ACCOUNT_TEMPLATE` (a dir whose settings, CLAUDE.md, skills, agents, commands and output styles are copied into new accounts).
  - `FLEET_CLAUDE_MAJORS` (default none; comma-separated, such as `3`): major versions of Claude Code the owner accepts on this computer besides the ones this Fleet knows (see «Session lifecycle»). Anything that is not a whole number is ignored with a warning.
  - `FLEET_HEARTBEAT_MS` (default 15000): the node pings the hub this often; a link silent for two intervals is dropped and redialled.
  - `FLEET_BROWSER`: the browser a session's `@playwright/mcp` runs (its `--browser`: `chrome`, `msedge`, `chromium`, `firefox`, `webkit`); unset, Playwright MCP's default (Chrome).
  - Set by the node in the environment of a session granted vault secrets (see «Vault»), never read by Fleet: `FLEET_VAULT_URL` (the hub's `/api/vault/session` base, built by the node from `FLEET_HUB_URL`, so a session on another computer reaches the hub its node does) and `FLEET_VAULT_TOKEN` (that session's vault token).
- **Keeper** (`fleet-keeper hub` takes the hub's variables, `fleet-keeper node` the node's, and passes them on)
  - `FLEET_KEEPER_DATA` (default `~/.fleet/keeper`): `releases/<sha>/` and the state files (`hub.json`, `node-<name>.json`).
  - `FLEET_KEEPER_REPO` (default the checkout the keeper runs from): the git repository releases are built from.
  - `FLEET_KEEPER_WATCH_MS` (default 15000, at least 500): how long a new hub or node must stay healthy before its release is committed.
  - `FLEET_RELEASE_BRANCH` (default `origin/main`): what a release defaults to, and the only commits the supervisor may release. The hub reads it too, to show it.
  - Set by the keeper for what it runs, and removed from the environment before any session starts: `FLEET_KEEPER=1` (talk to the keeper over the IPC channel), `FLEET_RELEASE` (the release's commit; empty for the source checkout), `TSX_TSCONFIG_PATH` (the release's own `tsconfig.json`, which tsx would otherwise find above the keeper's working folder, the checkout) and, for a node release in its canary, `FLEET_KEEPER_CANARY=1` (until it is committed, a resumed session whose process dies stays saved as it was, so a rollback resumes it).
- **Docker** (`deploy/docker/`, ADR-012; read by the compose files and the image's entrypoint, never by Fleet's code)
  - `FLEET_REPO_URL` (default the public repository): the release repository's `origin`, set at every start. Refused by
    the image's build and at every start (exit 2, the value not printed; `deploy/docker/repo-url.sh`) when it is empty,
    has a user name over http(s), a password (also scp-style), a query or fragment, or any space or control character.
  - `FLEET_BIND` (default 127.0.0.1) and `FLEET_PORT` (default 7300): where the hub's port is published on the host. Not 80: a browser at a portless `http://` address is refused (see «Auth»); publish to the tailnet with `tailscale serve --https` instead.
  - `FLEET_WORK` (default `deploy/docker/work`): the host folder a node container mounts at `/work` (its `FLEET_ROOTS`).
  - `FLEET_SECCOMP` (default `deploy/docker/seccomp-chrome.json`): the node container's seccomp profile.
  - `FLEET_MASTER_NETWORK` (default `fleet-master`): the master's network, which `compose.node.local.yml` joins (a node
    on the master's computer dials `ws://hub:7300`; the hub's `FLEET_HUB_PUBLIC_URL` defaults to `http://hub:7300`).
  - `FLEET_MONGO_USER`, `FLEET_MONGO_PASSWORD`, `FLEET_PG_USER`, `FLEET_PG_PASSWORD`: the master's MongoDB and Postgres
    users, from which compose builds the hub's `FLEET_MONGO_URL` and `FLEET_PG_URL`; `FLEET_MONGO_PORT` and
    `FLEET_PG_PORT`: their loopback ports with `compose.master.dev.yml` (otherwise not published).

### Node data dir

- `state.json`: node id, accounts, resumable sessions with their launch extras (written atomically, mode 0600: it holds a supervisor's API token and sessions' vault tokens). Unreadable: the node refuses to start and says so.
- `outbox.json` (mode 0600): the events the node could not send (the hub is down), written about 0.1 s after each; sent and deleted on reconnect, or by the next start (ADR-016).
- `node.lock`: `{pid, command, keeper?}` of the running daemon (`keeper`: the pid of the fleet-keeper running it). A second daemon on the same data dir exits with code 2 (`another fleet-node ... is already running`) and writes nothing; with code 3 when the daemon holding it was run by a keeper that is gone (no longer its parent, or without `ps` no longer alive: it is stopping). A lock whose pid is dead or runs another command is stale and taken over.
- `procs.json` (mode 0600): per session, the processes its `claude` has started (pid and full command line), refreshed about 1.5 s after each state change and every 30 s. Used only after a crash (see "Stopping and cleanup").
- `accounts/<id>/` (each a `CLAUDE_CONFIG_DIR`), `sessions/<id>/` (settings, MCP config), `scratch/<account>/{login,probe}/`.
- `browser-profiles/<name>/`: a session browser's persistent profile (ADR-010); kept when sessions end, as sensitive as a password.

## Auth (single user, P-1)

- **No password (ADR-013):** the hub runs only inside the owner's VPN; whoever reaches it is the owner. Never publish it beyond the VPN.
- **Browser:** `POST /api/login` (no body needed) sets the `fleet_session` cookie (HMAC-signed, HttpOnly, SameSite=Strict, 30 days). This makes the actor `human`. The page asks for it on its own when it has none or gets a 401; there is no login screen and no logout. The cookie, not the network, still makes a request the owner's.
- **A browser's request** (`/api/login`, any request with the cookie, any without a bearer token) gets 403 unless its `Host` is one the hub answers to (an IP address, `localhost`, `*.ts.net`, the public URL's host, `FLEET_HUB_ALLOWED_HOSTS`: against DNS rebinding), its `Origin`, when sent, matches `Host` (another port on the same computer is the same site to the cookie; http or https only, names compared in lower case without a trailing dot, ports equal with an unwritten Origin port taken as its scheme's default; a `Host` without a port matches only an `https` Origin without one, since that is `tailscale serve` and an http page on port 80 must not pass for it; a hub on plain port 80 is not supported), and a POST is `content-type: application/json` (no form). That 403 is `{error, refused: true}`. A request with a bearer token and no cookie is not checked.
- **Supervisor (MCP):** `Authorization: Bearer <FLEET_API_TOKEN>`. The actor is always `supervisor`; no header changes it.
- **Owner scripts (and e2e):** `Authorization: Bearer <FLEET_OWNER_TOKEN>`. The actor is `human`. This token is never given to a session.
- **Human-only endpoints:** grant changes, autoRotate changes, accepting suggestions, account creation, removal and login. A supervisor bearer gets 403 on these.
- **Nodes:** connect to `/ws/node` with `Authorization: Bearer <FLEET_NODE_TOKEN>`. A wrong token gets 401 at upgrade.
- **A session granted vault secrets:** `Authorization: Bearer <its vault token>` on `GET /api/vault/session/:name` only; it reads the names granted to that session while it exists, nothing else (every other route: 401).
- **Browser WebSocket** `/ws` requires the cookie and a `Host` the hub answers to, and an `Origin`, when sent (browsers always send one), matching it as above (otherwise 401).
- **The page** (every file the hub serves) is sent with `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`: never in a frame.

## REST API (hub)

All bodies are JSON. Errors are `{error: string}` with an HTTP status:
400 bad request or refused by the node; 401/403 auth; 404 no such session, account or node; 409 conflict with the
current state (no account with headroom, session still running, cap reached, human typing, session stopped during
a handoff); 503 node offline, disconnected mid-call or shutting down; 504 node did not answer in time; 500 a hub bug
(logged on the hub).

```
POST   /api/login {}                    -> {ok:true} + cookie       (no password: ADR-013; 403 for a browser request refused, see «Auth»)
GET    /api/me                          -> {actor}                  (401 if not logged in)
GET    /api/fleet                       -> FleetState {nodes, accounts, sessions, events(last 200), suggestions(pending or sending)}
GET    /api/workdirs?nodeId=&q=         -> {dirs: string[], items: WorkdirItem[]}  (git repos first, most recently touched first)
POST   /api/sessions/:id/trust          (human only) -> {ok}  answers the folder-trust gate with "Yes" (verified selection); in a git
                                            repository the answer covers all of it, worktrees included. Never once the session has started. After a
                                            handoff the node gives it by itself, to a session that had started on the account it left
POST   /api/sessions {nodeId, accountId?, cwd, name?, model?, permissionMode?, prompt?, autoRotate?, secrets?: name[], browser?: {profile: name|null}, worktree?: boolean}
                                         -> SessionInfo. With no accountId the hub picks the ready account on that node
                                            with the most headroom; 409 if there is none. secrets: vault secrets the session
                                            may read (400 unknown; 409 a tampered one; 403 for the supervisor one whose agents flag is off);
                                            browser: its Playwright browser (403 for the supervisor a named profile the owner
                                            has not opened to agents, or one the hub has no record of on that node; 409 the
                                            profile is in use by a live session on that node). worktree: true runs it in a new git
                                            worktree of the repository cwd is in («A session's own worktree»; 400 not a boolean, or the
                                            node cannot make one; 409 that node predates them). The supervisor: 429 past its
                                            budget, 503 (with a workers limit) while an online node has not reported (V-4, «Arbitration»).
GET    /api/sessions/:id                -> SessionInfo
DELETE /api/sessions/:id                -> {ok:true}  (kill)
POST   /api/sessions/:id/forget         -> {ok:true}  (remove an exited session; audited, with its worktree's folder and branch, which stay)
POST   /api/sessions/:id/prompt {text}  -> {accepted:boolean} | 202 {suggestion} (supervisor without the drive grant)
POST   /api/sessions/:id/keys {keys?: string[], data?: string} -> {ok:true}
POST   /api/sessions/:id/interrupt      -> {ok:true}
POST   /api/sessions/:id/answer {choice:number} -> {ok:true}
GET    /api/sessions/:id/screen         -> {text}
GET    /api/sessions/:id/events?limit=  -> {events: FleetEvent[]}  (limit: a positive whole number, else the default, 100)
POST   /api/sessions/:id/wait {until:'idle'|'permission'|'change'|'exited', timeoutMs?} -> {session, timedOut}  (at most 10 min, default 60 s; 400 when `until` is none of the four or `timeoutMs` is not a number (or a string of digits) of 0 or more; ends early if the caller hangs up, and with timedOut when the session is removed (its node forgets it or no longer lists it) or when the hub stops or hands over to a new release: the waits open then; one asked while the hub stops is answered at once, timedOut unless its condition holds, and one asked on standby waits as usual; `session` is the session as it is then, or, once removed, as it was when the wait began)
POST   /api/sessions/:id/handoff {accountId?}  -> SessionInfo (same node; picks the best other account if omitted; 409 one already under way; the supervisor: 403 a session holding a vault secret closed to agents, or on a browser profile closed to agents, see «Vault»; 429 restarting an exited session past its budget, 503 (with a workers limit) while an online node has not reported, «Arbitration»)
POST   /api/sessions/:id/grant {grant:'observe'|'drive'}     (human only) -> SessionInfo
POST   /api/sessions/:id/auto-rotate {autoRotate:boolean}    (human only) -> SessionInfo
POST   /api/accounts {nodeId, name, adoptConfigDir?} (human only) -> AccountInfo (adoptConfigDir: use an existing, already logged-in CLAUDE_CONFIG_DIR such as ~/.claude; never deleted)
POST   /api/accounts/:id/login          (human only) -> SessionInfo (role 'login'; finish the login in its terminal)
POST   /api/accounts/:id/refresh        -> AccountInfo (re-runs `claude auth status`)
POST   /api/accounts/:id/probe          -> AccountInfo (runs the /usage probe)
DELETE /api/accounts/:id                (human only) -> {ok:true}
GET    /api/suggestions                 -> {suggestions}
POST   /api/suggestions/:id/accept      (human only) -> {ok:true, accepted}  (sends the text as a prompt; the suggestion is `sending` meanwhile, then `accepted`; audited `suggestion.accept` at the claim, then its outcome: `suggestion.delivered` {accepted, withdrawn}; a submit the node refused or never got puts it back to `pending` (`suggestion.undelivered`), one that may have arrived (timeout, link lost) counts as accepted (`suggestion.unknown` {withdrawn}); a task that ends meanwhile withdraws it for good (dismissed: `suggestion.withdrawn` if refused, `delivered` with `withdrawn: true` if it was typed anyway); a hub restart settles a `sending` one as accepted; 404 unless pending)
POST   /api/suggestions/:id/dismiss     (human only) -> {ok:true}  (404 unless pending)
GET    /api/audit?limit=                -> {events}  (events whose kind starts with "audit."; default limit 200)
GET    /api/release                     -> HubInfo {release, keeper, releasing, branch, supervisor, rollout, web, changes}  (web: the id of the UI build it serves, or null; changes: {subjects, total, dropped}, what the release it runs brought over the one before, or null when not known)
POST   /api/release {ref}               -> 202 {release, current}  (503 no keeper; 409 one under way, or for the supervisor the nodes still moving or the owner typing; 400 not a commit; 403 supervisor not allowed, or off the release branch; 504 the keeper did not answer within 270 s, past its slowest answer of 248)
POST   /api/release/supervisor {allow:boolean} (human only) -> HubInfo  (the owner's switch: may the supervisor release; off by default)
GET    /api/lysica                      -> {name, session: SessionInfo|null, driveAll, gemini: boolean, voice, keeper: {enabled, state: 'awake'|'waking'|'waiting'|'asleep', reason, lastError, nextTryAt}, asleep, retired: [session id], allReported, budget: {workers, startsLastHour, studioLastDay: {used, cap: number|null}}}
POST   /api/lysica (human only) {fresh?} -> SessionInfo (the live one, or the keeper tries now: wakes her if asleep, skips its back-off; fresh: true retires her sessions and starts a new conversation) | 409 {error: why she cannot wake}
POST   /api/lysica/sleep (human only) -> keeper status (the owner's off switch: she stops and stays down until POST /api/lysica)
POST   /api/lysica/drive {drive:boolean} (human only) -> {driveAll}
POST   /api/lysica/images {prompt, aspectRatio?, size?, refs?: id[]} -> Picture  (Gemini paints; refs are picture ids)
POST   /api/lysica/images/:id/edit {change, refs?} -> Picture  (one change to picture :id)
POST   /api/lysica/look {ids: id[], question}      -> {text}
POST   /api/lysica/ask {question, search?}         -> {text, sources: {title, url}[]}  (grounded in Google Search unless search:false)
POST   /api/lysica/media {mimeType, data(base64), name?} -> Picture  (an uploaded picture: png, jpeg, webp, gif)
GET    /api/lysica/media?limit=         -> {items: Picture[]}  (newest first; default limit 60, at most 200)
GET    /api/lysica/media/:id            -> the picture's bytes
POST   /api/lysica/speech {text}        (human only) -> audio/wav  (her voice, at most 1500 characters)
POST   /api/lysica/transcribe {mimeType, audio(base64)} (human only) -> {text}  (webm, ogg, mp4, mpeg or wav)
GET    /api/lysica/persona              -> PersonaInfo: {persona: {name?, identity?, style?, voice?}, builtIn: {name, identity, style, voice}, problem: string|null}
PUT    /api/lysica/persona {persona} (human only) -> PersonaInfo  (replaces the whole persona, {} is the built-in one; keys this release does not know stay in the file; a file that could not be used is first copied beside it as `<file>.unusable`; 400 names what does not fit and nothing changes; 500 when the file cannot be read or written, and nothing changes; 503 while a new release takes the hub over)
GET    /api/memory/search?q=&limit=&session=&only=facts|episodes&since= -> {mode: 'hybrid'|'words', hits: Hit[]}  (default limit 8, at most 25)
GET    /api/memory/facts?kind=&subject=&closed=1&limit= -> {facts: Fact[]}  (default limit 100, at most 500)
POST   /api/memory/facts {subject, text, kind?, replaces?} -> {fact, replaced, existing}  (author from the credential)
POST   /api/memory/facts/:id/forget     -> {fact}  (closed and erased)
GET    /api/memory/stats                -> {enabled, episodes?, facts?, vectors?, pending?, embedder?, meaning?}
POST   /api/tasks {objective, output, nodeId, cwd, done, key?, accountId?, model?, deadlineMinutes?, maxAttempts?} -> {task: TaskInfo, existing}  (the supervisor: 429 past its budget, 503 (with a workers limit) while an online node has not reported, «Arbitration»)
GET    /api/tasks?active=1&limit=       -> {tasks: TaskInfo[]}  (newest first; default limit 50, at most 200)
GET    /api/tasks/:id                   -> TaskInfo
POST   /api/tasks/:id/cancel            -> TaskInfo  (stops tracking; the worker keeps running)
POST   /api/tasks/:id/confirm {ok}      (human only) -> TaskInfo  (the owner's word on a task whose check is the owner)
GET    /api/workstreams?closed=1&limit= -> {workstreams: Workstream[], total}  (open ones, or with closed=1 those that ended; the latest touched first; default limit 50, at most 200; total counts them all)
POST   /api/workstreams {objective, done, domain?, parent?} -> Workstream  (404 no such parent; 409 it is closed, or 100 are open already; 429 past 60 opened in a day)
GET    /api/workstreams/:id?limit=      -> {workstream, entries: WorkstreamEntry[], total}  (the latest entries, oldest first; default limit 50, at most 1,000)
POST   /api/workstreams/:id {next?, waits?, parent?} -> Workstream  (null clears; a new next replaces waits too; 409 closed, the parent would form a loop, or, for next and waits, 1,000 entries already)
POST   /api/workstreams/:id/entries {kind, text, task?, outside?} -> {entry}  (409 closed, or 1,000 entries already)
POST   /api/workstreams/:id/close {lesson} -> Workstream  (400 without what was learned; 409 closed, or naming the open ones under it)
POST   /api/workstreams/:id/reopen      -> Workstream  (409 open, its parent is closed, 100 are open already, or 1,000 entries already)
GET    /api/vault                       (human only) -> {key: 'keychain'|'file', secrets: VaultEntry[]}  (names and notes, never values;
                                            `tampered: true` on a row that does not open with the flag the file shows)
PUT    /api/vault/:name {value, note?, agents?} (human only) -> VaultEntry  (adds or replaces; a flag not given keeps the sealed one; 400 a bad name, an empty value, or a Claude credential)
POST   /api/vault/:name/reveal (human only) -> {value}  (404 none; Cache-Control: no-store)
DELETE /api/vault/:name                 (human only) -> {ok:true}  (404 none)
GET    /api/vault/agent                 -> {secrets: VaultEntry[]}  (the supervisor only, else 403: those with agents:true, not tampered)
GET    /api/vault/agent/:name           -> {value}  (the supervisor only, else 403; 403 its agents flag is off; 404 none)
GET    /api/vault/session/:name         -> {value}; with ?raw, the bare value as text/plain  (a session's vault token
                                            only: 401 a token of no live session; 503 its node has not reported in; 403 not granted; 404 none)
GET    /api/vault/profiles              -> {profiles: {nodeId, name, inUse: session id|null, agents}[]}  (browser profiles
                                            on record or that sessions have used; agents false without a record)
POST   /api/vault/profiles/:nodeId/:name {agents: boolean} (human only) -> {nodeId, name, agents}  (opens a browser
                                            profile to agents or closes it, recording it if new; 400 a bad name or body; 404 no such node)
GET    /api/state                       (human only) -> {values: {[key]: JSON}}  (what the page keeps on the hub, ADR-016)
PUT    /api/state/:key {value}          (human only) -> {ok:true}  (400 a bad key, no value, or one over 16 KiB; 409 at 200 keys; not audited: the page's own memory)
DELETE /api/state/:key                  (human only) -> {ok:true}
GET    /api/measure                     (human only) -> {thisWeek: 'YYYY-MM-DD', weeks: {week, since, seconds, cards, acts}[]}  (newest first; a week missing has no data; «The measure»)
POST   /api/measure/looked {seconds}    (human only) -> {ok:true}  (a page was looked at for the last `seconds`, at most 120 counted; 400 not a number over 0; not audited: the page's heartbeat)
GET    /api/datastores                  (human only) -> {mongo: {configured, ok, version?, error?}, postgres: {configured, ok, version?, vector?, error?}}
                                            (see «Datastores»; never a URL, user or password)
```

### Vault (ADR-010)

- Secrets are encrypted with AES-256-GCM (a random nonce per write, the name and the agents flag as additional data: a
  flag changed in the file makes the value unreadable) under a master key in the OS keychain (`@napi-rs/keyring`) or
  `<data>/vault.key`; ciphertext in `<data>/vault.db`. Notes are plain text. Once `vault.db` exists the hub never makes
  a new key: with the key missing the vault stays closed (its routes answer 503) and the hub says why. The OS keychain entry
  is service `fleet-vault`, account: the hub's data dir.
- Values and vault tokens are never in events, audit data, logs or error messages. Audited, by name: `vault.put`,
  `vault.delete`, `vault.reveal` (owner), `vault.read` (supervisor), `vault.use` (a session), `vault.grant` (at spawn,
  written after the spawn's own audit), `vault.profile` (the owner opens or closes a browser profile to agents).
- A value that looks like a Claude credential (starts with `sk-ant-`) is refused (RFC §6.1 P-3).
- A session's grant: the hub issues a random vault token at spawn (kept hashed), sends it in `SpawnParams.vault` with the
  hub's URL and the names, and drops it when the session is removed. The node keeps it with the session (for resumes),
  sets `FLEET_VAULT_URL` and `FLEET_VAULT_TOKEN` in its environment, and appends to its system prompt which secrets it
  has and how to read one into a shell variable in the command that uses it, never echoed
  (`NAME_VALUE=$(printf "Authorization: Bearer %s" "$FLEET_VAULT_TOKEN" | curl -sf -H @- "$FLEET_VAULT_URL/<name>?raw") && <the command>`;
  `-f` makes an error answer fail the read, and the paragraph says to stop then, never to use a failed read's output).
  A secret granted to a session is readable by whatever can read that session: its screen and transcript, the
  supervisor, and other sessions on the same node (the node's `state.json` holds the vault token). The token answers 503
  while its session's node has not reported in since the hub started or the link last dropped.
- A session browser: the node adds `playwright` to the session's MCP config (`@playwright/mcp`, `--user-data-dir
  <data>/browser-profiles/<key>` (the key: the name case-folded, a trailing dot dropped, `profileKey` in
  `@fleet/protocol`, so `Work` and `work` are one folder and one record; a folder made under the name before, on a
  case-sensitive file system, moves to its key at its next use in any case (the one named as asked, else the only one
  whose key matches; with several none moves) unless something is at the key; a case-variant folder left is named in the
  node log; something at the key that is no folder, such as a link to nothing, refuses the start by name) or `--isolated`, plus `--browser $FLEET_BROWSER` when set) and allows
  `mcp__playwright`. The browser is the session's child: stopping the session ends it.
- Browser profiles on record: the hub's `browser_profiles` table (node, name compared case-folded with a trailing dot
  ignored, `agents`, created at), a row made when a session first uses a profile, `agents` off. The supervisor may start
  a session with a named profile, or hand off (relaunch) one that has it, only when its row says `agents` (403
  otherwise, and for a name with no row); an isolated browser (`{profile: null}`) is always allowed. The owner sets it on the Vault page
  (`POST /api/vault/profiles/:nodeId/:name`). The hub records who chose each session's profile at spawn (`browser_choices`:
  session, node, `human` or `supervisor`; dropped with the session, or once its node's inventory no longer lists it,
  never by a hub on standby). A spawn with a named profile carries `SpawnParams.spawnId`, a random id the hub makes for
  that one spawn; the node keeps it in the session's `SessionInfo.spawnId` (state.json too) for the session's life. The
  chooser is written under that id before the node is asked (`browser_spawns`: spawn id, node, chooser, expiry 120 s
  on, 240 s more when it makes a worktree, as long as the profile stays held after an unanswered spawn), so a session from a spawn the node did not answer
  (a timeout, a link lost mid-call) takes it when it turns up carrying that id, on that node, in time. A spawn that
  never reached the node, or that the node refused (`unsent`), is settled at once: the profile is free again and its
  row goes. A session with a named profile and no chooser on record that matches no pending spawn (no id, an unknown
  one, one past its time: an older node sends none) is recorded as the supervisor's (fails closed). The table
  `browser_choosing` of an earlier build of this design is left unused in databases that have it, so a rollback still
  opens them; nothing reads it. `SpawnParams.vault` carries `{token, names}` only: no node release ever read a `url`
  there (the field existed only before ADR-010 reached `main`), so `PROTOCOL_VERSION` is unchanged. The hub's own
  relaunches keep a profile the owner chose; one the supervisor chose is not relaunched while the profile is closed to
  agents: a rotation leaves the session as it is and logs `rotation.unavailable` with the reason. The hub's own
  relaunches are a rotation's handoff and the keeper's move; a node restart resuming a session that was already running
  is not one (the session keeps running, with no new access). Closing a profile never stops a live session: the Vault
  page names the session that still holds it.
- A supervisor handoff of a session that holds a vault secret closed to agents (granted by the owner) is refused (403,
  naming it); with the vault closed it answers 503. The owner may hand it off.
- A row of `vault.db` whose agents flag does not match the one sealed with its value is listed with `tampered: true`
  and the sealed flag (false when the value opens under neither); it reads nothing (500) and is granted to no session (409) until the owner replaces it,
  and a replace starts from the sealed flag.
- **Lysica's tools:** `vault_list` (`GET /api/vault/agent`: names and notes, never values) and `vault_read`
  (`GET /api/vault/agent/:name`) (`packages/mcp/src/vault.ts`) call these routes as the supervisor (the owner's
  credential gets 403 there: the owner reveals); `fleet_spawn` takes
  `secrets` (names) and `browser` (`{profile}`) and passes them to `POST /api/sessions`, as it does `worktree`.

`Picture` is `{id, url, mime, kind: 'image'|'edit'|'upload', prompt, parent, createdAt, markdown}`; `markdown` shows it in
a chat (`![prompt](/api/lysica/media/<id>)`). A picture id is 16 hex characters and is the only thing a picture URL can
name. Bodies on `/api/lysica/*` may be up to 24 MiB, and are read only after the credential is checked.

### Datastores (ADR-012)

- **What:** the master's MongoDB and Postgres with pgvector, for the owner's and the agents' own work (nothing of Fleet
  moves to them; the hub keeps its SQLite files). The library is `@fleet/datastores` (`packages/datastores`): `openMongo`
  and `openVectorStore` (collections of `{id, embedding, content, metadata}`, exact or HNSW/IVFFlat search under cosine,
  L2 or inner product, metadata filters, hybrid full-text plus vector search fused by reciprocal rank); its README is the
  API's reference.
- **The hub** opens each store whose variable is set (`FLEET_MONGO_URL`, `FLEET_PG_URL`) in the background at start, and
  again on the next `GET /api/datastores` after a failure. Opening and each ping get 3 s; a store that is down, slow or
  misconfigured never stops the hub: the route says so. The log says only when a store goes up or down.
- `GET /api/datastores` (owner only) answers `{mongo: {configured, ok, version?, error?}, postgres: {configured, ok,
  version?, vector?, error?}}`: `configured` whether its variable is set, `ok` whether it answered a ping, `version` the
  server's, `vector` pgvector's (absent until a first collection creates the extension), `error` why not.
- **Never shown:** connection strings, user names and passwords are never logged, returned or put in an error: every
  error text has each URL replaced by `<scheme>://<redacted>` and both URLs' users and passwords (before the `@` or as
  `user`/`password` query parameters; raw and
  percent-encoded, 3 characters or more) by `<redacted>`.
- **Tests** against real servers run when `FLEET_TEST_PG_URL` and `FLEET_TEST_MONGO_URL` point at throwaway ones
  (`pgvector/pgvector:pg17`, `mongo:8`), and are skipped, saying so, otherwise.

### Arbitration

- If a human typed into a session in the last 10 s, supervisor writes to it return 409 `human is typing`.
- Supervisor `prompt` on a session with grant `observe` creates a suggestion (202). Its `keys`, `interrupt`, `answer`, `kill` and `forget` return 403.
- Supervisors cannot touch `login` or `probe` sessions.
- **Lysica drives every worker** (`POST /api/lysica/drive`, owner only, stored in the hub's `settings` table as
  `supervisor.driveAll`): while on, a supervisor acts on every `worker` session as if it had the drive grant. It never
  reaches a `supervisor`, `login` or `probe` session, and the owner typing still wins (409).
- **Provenance gate, shadow mode** (RFC 002 §2, `packages/hub/src/rules/supervisor-gate.ts`): before a supervisor write
  (`prompt`, `keys`, `interrupt`, `answer`, `kill`, `forget`, `handoff`, `spawn`, `memory.remember`,
  `memory.forget`), the hub reads how far the supervisor's *conversation* can be trusted from its own hook events: from
  where Claude Code last started it fresh (`SessionStart` from `startup` or `clear`; a prompt, a resume or a compaction
  does not reset it; Fleet's own note on a release counts as `untrusted`), the lowest integrity of every tool result since (a worker's screen or reply, `fleet_status`, memory
  search, web and Gemini search: `untrusted`; kept facts: the least trusted the hub served, recorded as a `memory.read`
  `{floor}` event on every running supervisor session when `GET /api/memory/facts` (or a `replaces` that returns the old
  fact) serves them, so forgetting a fact later changes nothing (the hub refuses to serve them to the supervisor, 503,
  while no supervisor session is on a computer that is online and has reported in, so a read is not served uncounted;
  two narrow gaps remain, in ADR-007 «The gate's known gaps»); fleet
  tools that only act, whose answers carry ids, states, usage numbers and Claude Code's own reset times only (`fleet_spawn`, `fleet_handoff`,
  `fleet_probe_usage` included): nothing; any other tool, another MCP server's or an unknown one: `untrusted`). It reads the session's last 1,000
  events; a start out of sight is `untrusted`, and with several supervisor sessions the least trusted counts. If
  @fleet/harness's rule would hold the write (it holds one made from an `untrusted` conversation), the hub audits
  `gate.shadow` `{action, taint, would, why}` and the write still goes ahead (memory writes are counted only once the store
  accepts them); a failure inside the gate is logged and
  changes nothing. `FLEET_SUPERVISOR_GATE=off` skips it. Enforcing is not built.
- **The supervisor's budget (V-4)**, `packages/hub/src/rules/budget.ts` and `fleet/budget.ts`. Three limits, each off
  until its variable is set: **workers at once** (`FLEET_SUPERVISOR_MAX_WORKERS`): live worker sessions started for the
  supervisor (its spawns, the workers of tasks it filed, sessions it started again by a handoff), whatever became of the
  task, plus one place for each of its active tasks still without a live worker, plus its spawns the node has not
  answered; **starts an hour** (`FLEET_SUPERVISOR_STARTS_PER_HOUR`): its spawns, task filings and handoffs of an exited
  session in any 60 minutes; **studio calls a day** (`FLEET_SUPERVISOR_STUDIO_PER_DAY`): its Gemini paint, edit, look
  and ask calls in any 24 hours, counted as each is sent to Gemini and given back only when Gemini billed nothing (a
  refusal before any work: 400, 402, 429; or unreachable or failing on its side, 502, which includes a connection lost
  after the call was sent, so such a call may have been billed and is still given back); a reply without what was asked (422) or a timeout (504)
  still counts. Past one, the spawn, filing,
  handoff or studio call is refused with 429 before the session is started or Gemini is asked (a windowed limit says
  when its next place frees); with a workers limit, a start waits (503) until every online node has reported its
  sessions. Where each of its workers runs, and whether it was live, is recorded as its node reports it, so after a
  restart or a release of the hub, or while a node's link is down, its workers there still count as last recorded,
  until that node's inventory says what runs there now; a node away for two days (counted from when its link closed,
  or, if no hub saw it close, from when the next hub began to serve) no longer holds its places, whatever hubs start meanwhile.
  A handoff counts as a restart when the hub sees the session exited; one that exited in the instant before its node
  said so is moved as if running, uncounted. Its spends are recorded in the hub's database apart from the events (never pruned with them; spends past two
  days go), whether a limit is set or not, so a restart, a release or a limit set later counts what came before. A
  worker is the supervisor's by the spawn id the node keeps with the session (`SpawnParams.spawnId`), recorded before
  the node is asked: one the node starts after a timeout or a lost link is still counted once its node reports it, and
  its place stays held meanwhile, recorded (so across a restart of the hub): until that node's next inventory (one it lists in `starting`: 4 minutes more, `WORKTREE_SPAWN_MS`), or for
  2 minutes while the node stays linked (a task's worker too); once that node's link then closes, it is let go. A handoff of an exited session works the same way: its
  start is taken back only when the node was never asked or refused it and the session is still exited (a node that
  fails a handoff may first restart the session on its own account). A worker is also recorded by its session id once
  the node answers, so one on a node too old to keep the spawn id still counts. A task it filed holds a worker's place from its filing, so a filing past the limit is refused
  and no filing past it waits holding a folder; a filing in flight holds its place too. A task it filed waits `queued`
  with reason `supervisor_budget`, uncharged, when its budget has no worker free at its start (a spawn of its own took
  the place, a limit was lowered, or a node has not reported yet), and holds its folder meanwhile, as a task waiting
  for an account does (the owner can cancel it). A task's retries start new workers without a new start. Not counted:
  Gemini embeddings when the owner chose `FLEET_MEMORY_EMBED=gemini` (memory searches and facts). `GET /api/lysica`
  shows `budget`.

## Lysica (ADR-005, ADR-008)

Lysica is the commander and the fleet's only supervisor: a supervisor session (role `supervisor`, name `Lysica`) that
the hub keeps awake. The API token is hers; there is no other way to start a supervisor.
- **The keeper** (`packages/hub/src/fleet/keeper.ts`, its decisions in `lysica/keep.ts`) acts whenever nodes, accounts or
  sessions change and every 5 s. With her running it does nothing. A new start, once it succeeded, judges each earlier
  session of hers on what its computer reported: one the owner is typing into stays for the duplicate rule; any other
  it reports (running untouched, exited, no longer listed) is retired, so an old conversation never comes back in the
  new one's place; one whose computer has not reported since it last connected (offline counts: a restarted hub loads
  every computer offline) waits (setting `lysica.superseding`, which survives a hub restart; "Start her afresh"
  retires those too). The new session is her current one at once. Should two run (a start that timed out but happened,
  or a superseded one the owner is typing into), the one the owner is typing into stays, else her current one, else
  the one at work, else the one used last; the others are listed as retired (setting `lysica.retired`, kept on their
  computers, never revived) and killed, `lysica.retire`. Only sessions on a computer that has reported since it
  connected count.
  When her session exited it starts it again on its own account with `session.revive` (`--resume`, her conversation
  kept), or hands it off to the account with the most headroom; otherwise it starts a new one where she last lived (or
  the first online node), on the account with the most headroom, in the node's first root, `autoRotate` on, her charter
  (`packages/hub/src/lysica/persona.ts`) as `--append-system-prompt`, and the fleet MCP server. It waits (event
  `lysica.waiting` with the reason) for 20 s after the hub starts while a known node has not reported its sessions,
  for a node whose inventory has not arrived, and 2 minutes for a computer that went offline with her on it (counted from the later of when it was last seen
  and when the hub started: a computer's saved last-seen time can predate a hub restart by days). A failed
  attempt (`lysica.wake.failed`) backs off 5 s doubling to 5 minutes, then the same session is tried again: **the keeper
  never gives up her conversation by itself.** Three starts inside a minute that Fleet did not ask to stop (the node's
  `session.exited` says `requested: false`) count as a failure; failures are forgotten once she has stayed up a minute.
  Only a node without `session.revive` makes it start her afresh (that session is retired). When her session exited and
  no account on her computer has headroom, she waits there (`lysica.waiting`); she starts on another computer only when
  hers has been offline for 2 minutes, or its Claude Code is blocked (O-3) and another can take her (a new conversation). **Only one conversation of hers continues:** a new one
  supersedes (retires) every earlier session of hers, and while her current session is known (setting `lysica.current`)
  only it is revived, so an older one never comes back in its place. Retired sessions are never her (`GET /api/lysica` lists them as `retired`), and are stopped first if they
  run (a stop that fails, `lysica.stop.failed`, does not hold her up and is retried after its own back-off); the list is never pruned (after a hub restart the
  hub knows only the sessions reported so far). Any handoff of her (the owner's, a rotation) is refused with 409 while
  she is asleep or for a retired session. "Start her afresh" waits (409, changing nothing) until every online computer
  has reported (`allReported`). The keeper remembers her running session (setting `lysica.current`), so after a hub
  restart a session on a computer that is away still gets the 2-minute wait and is retired by "start her afresh". When she keeps failing,
  her page offers the owner **Start her afresh** (`POST /api/lysica {fresh: true}`): her sessions are retired, not
  deleted, and a new conversation starts. Killing her from her terminal restarts her. **Sleep** (`POST /api/lysica/sleep`, owner only, setting
  `lysica.asleep`) is the off switch: she is killed and none starts until the owner wakes her (`POST /api/lysica`,
  audited `lysica.wake`). Its acts are audited as `system`: `lysica.start`, `lysica.revive`, `lysica.retire`, `lysica.rest` (stopped because she
  is asleep: not retired, she wakes into the same conversation), `lysica.trust`, `lysica.refresh` (below).
- **Her charter stays current:** the hub records what it last launched her session with (setting `lysica.launched`:
  the session id and a hash of her charter, MCP server and model). A session running with anything else (a node that
  restarted into a release resumes her with the charter it saved; a new charter after a hub release) is stopped
  between turns, audited `lysica.refresh`, and revived in the same conversation with the current launch. Only once
  she has sat idle for the typing window (`FLEET_HUMAN_ACTIVE_MS`, nobody typing into her), with no rotation's resume
  prompt waiting for her and her computer not updating, restarting into a release or blocked (its Claude Code a major
  without recorded screens, O-3: she could not be revived there, so she runs on as launched until it is let through). From the stop until she is idle
  again (3 minutes at most), a prompt to her (`POST /api/sessions/:id/prompt`, accepting a suggestion) answers 409
  with the reason, and a rotation's resume prompt waits for her. The record is written only once the revive or
  handoff that gives her the launch succeeded. Her computer counts as restarting (waited for past the 2-minute
  offline grace) only after it said so (`node.update.restarting`), for 5 minutes at most.
- **Her persona is configuration (V-10):** one JSON file (`FLEET_LYSICA_PERSONA`) is its only home, written by hand or by
  `PUT /api/lysica/persona`, for example `{"name": "Nova", "identity": "A calm lighthouse keeper.", "voice": "Kore"}`.
  It may set `name` (at most 40 characters, and not `Fleet` or `owner`, which sign their own words), `identity` (who she is) and `style` (how she speaks, at most 4000 each: they
  replace those two layers of her charter) and `voice` (her spoken replies; else `FLEET_LYSICA_VOICE`). What it leaves
  out is the built-in persona's, and without a file her charter is the built-in one unchanged.
  - **Never configurable:** the layers `scope`, `tools` (which also says how far to trust a prompt that begins with
    `[Fleet]`, and that a workstream takes other people's words only as a marked entry), `truth`, `never` and `final_check`. A persona naming one, or holding any layer's tag in a text (characters
    nobody sees, such as a zero-width space, are looked past), is refused with the key; when the owner gave her another name,
    identity or style, the charter opens by saying that the other layers outrank her identity and style. The supervisor
    may read the persona and never write it (403): a page she read could otherwise rewrite who she is for good.
  - **Every change is audited** (`lysica.persona`) with what it replaced: a `PUT` as the owner's, an edit of the file as
    `system` when the hub first reads it (so an edit nobody asked for shows, also one made while no hub ran). The last
    persona read is kept in the hub's state (`lysica.persona`, ADR-016).
  - **Her session is always named `Lysica`**, whatever she is called: the keeper finds her by that name, so a rename keeps
    her session and her conversation; under another name her charter tells her that session is her own, and so is what
    workstreams and facts sign `lysica`, except an entry marked as outside. `GET /api/lysica`
    gives the persona's `name` and `voice`; the page's own texts and the names of its switches still say Lysica.
  - **Not there yet (V-10 stays open):** the page's own texts and pictures, and a neutral built-in persona: without a file
    she is this repository's Lysica, unchanged on purpose so that a release changes nobody's commander.
  - **A change reaches her between turns**, by the refresh above (the file is read at every step, no watcher; on a blocked computer, once it is let through); a new voice
    at the next spoken reply, without a restart.
  - **A file that cannot be used** (broken JSON, not UTF-8, a key refused, over 64 KiB) stops nothing: she keeps the last
    persona that could be read, across hub restarts and releases too, and the owner is told once (event
    `lysica.persona.failed`), in the log and in `problem`. After going back to an older release that accepts less of
    it (shorter names, say), she keeps the fields that one accepts, and the newer release finds the rest again unless the
    owner changed her meanwhile.
  - **A `PUT` mends it:** the file it replaces is first copied, as it is, to `<file>.unusable` beside it (over an
    earlier copy), and the audit entry names the copy (`keptAs`). One that cannot even be read (an I/O error, a folder in
    its place) is not replaced: the `PUT` answers 500.
  - **A key this release does not know** is ignored and named in `problem` (a newer release may have written it), and a
    `PUT` leaves it in the file; asked for in a `PUT` it is refused. A `voice` that is not one of Gemini's prebuilt ones
    is used and named there too: if it is a typing mistake, her spoken replies fail.
- **She hears of releases:** when a release goes live (also one fleet-keeper starts without a canary), is taken back (a canary that failed after the switch, a committed
  release that kept dying or could not be started), or a computer's update to it fails, the hub types her one prompt that begins with
  `[Fleet]`: Fleet's own words, not the owner's, with the commit lines and reasons it quotes marked as data, with the version, what it changed («Releases»,
  Changes) or why it was taken back. Her page shows it as a note. It goes once she can hear it: idle with her current
  charter, nobody typing into her, no release in its canary, no unsent message in her terminal (any key of
  the owner's there may have begun one, until a prompt that an Enter of theirs or the hub sent goes in, or Claude Code starts anew, 24 h at most;
  the answer to a question is none; state `terminal.drafts` holds since when, never what), no resume prompt waiting, and her computer done with its own update. Until then it is
  kept on the hub (state `release.news`, at most 8, the newest), also while she sleeps or her computer is away. Audited
  `audit.prompt` as `system`, reason `release news`; a prompt sent to her meanwhile waits for it. One that was never typed (`lysica.news.failed`, `again: true`) is
  tried again after a minute; one she did not take, or whose answer was lost, is not repeated. `fleet_status` (`release.changes`) keeps what
  the live release changed, for when the owner asks.
- **Her base camp:** the first time, the owner answers Claude Code's folder question ("Let her in": the trust route).
  The hub remembers that answer for her (setting `lysica.trusted`: node and folder) and gives it again when it starts
  her there on another account, once per session it starts; the list only grows (delete the `lysica.trusted` row of
  the hub's `settings` table to forget it). She is found by role and name (`findLysica`).
- **Her tools** are the `fleet_*` tools plus the studio: `gemini_design_image`, `gemini_edit_image`, `gemini_look`,
  `gemini_search`, `gemini_gallery` (`packages/mcp/src/studio.ts`). They call the routes above as the supervisor; the
  Gemini key stays on the hub. A local reference must be an image file; `saveTo` writes a new image file and never
  overwrites one.
- **Talking to her**: the page sends the owner's words with `POST /api/sessions/:id/prompt` and builds the
  conversation from her session's hook events (`hook.UserPromptSubmit`, `hook.PreToolUse`, `hook.Stop`). Her replies are
  spoken through `/api/lysica/speech` (sentence by sentence); the owner's voice is recorded in the browser and turned
  into text by `/api/lysica/transcribe`, then sent as a prompt. Browsers open the microphone only on https or
  localhost: from another computer over plain http the page shows the mic disabled and says why.
- **Her art** is static, built by `scripts/lysica/build.py` into `packages/web/assets/lysica/` (with `manifest.json`)
  and served under `/lysica/`. Her mood and her stickers are picked by code (`packages/web/src/lysica/mood.ts`).

## Memory (RFC 002 §3)
- **What it holds** (`packages/memory`, wired by `packages/hub/src/memory/`): *episodes*, the prompts a worker or supervisor
  session took (`hook.UserPromptSubmit`; labelled `principal` for Lysica's, but `untrusted` for Fleet's own note on a release and `model` for a worker's, since Lysica may have
  typed it) and its replies (`hook.Stop`, labelled `untrusted`), cut into
  ~1,000-character fragments with a context line (session, computer and folder, day), secret-shaped text replaced by
  `[redacted]`; and *facts*, short statements (≤ 600 characters, subject ≤ 80) the owner or Lysica keep. Probe and login
  sessions are never remembered, and transcripts are never read. Forgetting a session (`POST /api/sessions/:id/forget`)
  deletes its episodes; episodes older than `FLEET_MEMORY_DAYS` are deleted daily.
- **Facts**: `Fact` is `{id, kind: preference|project|person|procedure|decision|note, subject, text, author: owner|lysica,
  integrity: untrusted|model|principal, validFrom, validTo, closed: null|replaced|forgotten, replacedBy, source}`. The credential
  decides the author (the owner's cookie or token → `owner`, `principal`; the API token → `lysica`, stored no more trusted
  than her conversation per the gate, so a fact kept after reading untrusted text is `untrusted`). A fact is never
  edited: `replaces` closes the old one (a writer may replace their own fact; another's only from at least its
  integrity, else 409 `outranked`) (kept, as what Fleet used to believe), forget closes it and erases its subject and
  words (the facts it replaced keep theirs). Lysica cannot replace
  or forget the owner's facts (409). Refusals answer 400 with a closed reason (`too_short`, `too_long`, `secret`, `cap`
  (500 standing per author), `daily_cap` (60 a day per author), `bad_kind`), 404 `unknown_fact`, 409 `outranked` or `closed`. Writes are audited
  (`audit.memory.remember`, `audit.memory.forget`); `FLEET_MEMORY=off` makes every route but stats answer 503.
- **Search**: words (FTS5 BM25, accents and case folded, a hit must hold half the query's words) and, with
  meaning unless `FLEET_MEMORY_EMBED=off` (cosine over EmbeddingGemma or `gemini-embedding-001` vectors at `FLEET_MEMORY_DIMS`, at or above the
  similarity floor), fused by reciprocal rank (k = 60). At most 8 hits (25 when asked), 3 from one session, 9,000
  characters. `Hit` is `{source: episode|fact, id, at, kind, title, context, text, integrity, sessionId, score, by:
  ['words'|'meaning']}`. Vectors are made in the background (a tick every 10 s and after each new episode); until a row
  has one it is found by words, and a query whose vector takes over 3 s is answered by words (`mode: 'words'`).
- **Lysica's tools**: `memory_search`, `memory_facts`, `memory_remember`, `memory_forget` (`packages/mcp/src/memory.ts`)
  call these routes as the supervisor.

## Workstreams (A-21)
A workstream is an objective the owner states once and Fleet holds until it ends. Code: `packages/hub/src/workstreams/`,
routes in `api/workstreams.ts`, shapes in `packages/protocol/src/workstreams.ts`. It groups tasks and other workstreams and
replaces neither: a linked task keeps its done-check, its lease and its one writer per folder.
- **What it holds:** `objective` and `done`, when it is finished (≤ 300 characters each), `domain` (≤ 40), `parent`, `next`
  `{step, by, at}` (≤ 300), `waits` `{kind: person|date|document, what, by, at}` (≤ 200; a date is a day, `YYYY-MM-DD`),
  `tasks` (ids), `last` (the latest thing that happened) and, while closed, `closed {lesson, by, at}`. Characters that print as
  nothing are dropped and secret-shaped text is refused (400), as for memory's facts. **`domain` is only a label:** it opens
  and closes nothing until domains are built (A-14).
- **The timeline only grows.** An entry is `{at, kind, source, text, outside?, task?}` (text ≤ 1,000), and no route changes or
  deletes one. The owner and Lysica add `note`, `event`, `decision` and `task_started` (which links the task it names); every change
  of the plan adds a `plan`, so a step that was replaced is not lost; a close adds a `closed` with its lesson, and a return a
  `reopened`; `task_finished` is the hub's alone, written when a linked task ends (or at once, if it had ended already), once, from the task's record: its
  status and closed reason. One that ended on a hub already replaced (ADR-006), while its workstream was closed, or while the
  database did not answer is written after the next pass of the task runner (every 5 s).
- **Whose words:** `source` (and `by`) is `owner`, `lysica` or `fleet`, from the credential or the hub itself; what the request says
  about it is ignored. `outside: true` marks the words of a worker, a page or another person, whoever added them. The
  request can only give that mark, so it can lower what its words count for and never raise it. Such an entry is data: it is
  never `last`, so the list never returns it. The record itself (objective, `done`, the plan, the lesson) is what the list returns and
  keeps no mark, so `outside: true` there is refused (400) and says where those words go; the tools pass it on.
- **Parents and the end:** a parent must exist, be open and not be the workstream itself or anything under it. Closing
  needs the lesson, four words or more, and is refused while one under it is open. A closed one stays readable and takes nothing more,
  until the owner or Lysica takes it up again (`reopen`): under the parent it had, which must be open, with its timeline and its tasks.
- **Bounds:** 100 open at once, 60 opened in a day, 1,000 entries each; past that only a linked task's end and the close are written.
- **Kept** through `db.state` (ADR-016): `workstreams`, one value each, and `workstream.<id>`, one value per entry. A hub on
  standby answers a write with 503.
- **Audited** by id, never with the words: `audit.workstream.open`, `.update`, `.entry`, `.close`, `.reopen`; Lysica's pass the provenance gate.
- **Lysica's tools** (`packages/mcp/src/workstreams.ts`): `fleet_workstreams` (the list), `fleet_workstream` (one with its timeline,
  outside entries marked), `fleet_workstream_open`, `fleet_workstream_add`, `fleet_workstream_next`,
  `fleet_workstream_close` and `fleet_workstream_reopen`. The last five answer with ids and states, and the gate counts them as acting only; the first two return words she may have written after
  reading something untrusted, so they count as `untrusted`.

## Tasks (RFC 002 §4, A-4)
A task is a brief the hub hands a new worker, with an outcome only its done-check can make `solved` (Mili's mailbox
and claims backstop, CreditComex's outcomes). Code: `packages/hub/src/tasks/`, rules in `rules/tasks.ts`, records
in `store/tasks.ts` (the hub's SQLite file).
- **Filing** (`POST /api/tasks`, the owner or Lysica; audited `audit.task`, Lysica's through the provenance gate):
  `objective` (≤ 4,000 characters, the worker's first prompt), `output` (≤ 500), `done` (`{kind: 'file', path,
  contains?}`: a file the worker leaves in its folder, holding `contains` when given; `{kind: 'owner'}`: the owner
  confirms; there is no command check), `nodeId`, `cwd`, `key` (the same key twice is the same task), `deadlineMinutes`
  (default 120, at most 1,440), `maxAttempts` (default 2, at most 5). Refused: 400 bad input, 404 no such node, 409 a
  task or a running worker already in that folder (one writer per folder: paths compared after normalising separators,
  `.`, `..` and a trailing slash), 429 more
  than 8 running or 60 a day. While a task is active (and not waiting for the owner), `POST /api/sessions` in its
  folder is refused with 409, and names starting with `task-` are refused there with 400: only the hub names a session
  for a task (the folder is resolved only when a task is active on that computer; a session with `worktree: true` is not refused: it never runs in that folder). Folders are compared as the computer resolves them (`workdirs.resolve {cwd}` → `{cwd}`: inside its
  roots, symlinks resolved; a computer without it leaves the path as given), case-insensitively on Windows and macOS.
- **Running:** a queued task is claimed when its computer is online and has reported: a worker session is spawned
  (`task-<id>`, `observe` grant, auto-rotate on) with the objective as its prompt and a charter stating the output, the
  check, and that saying «done» does not make it done; a live observed worker already named `task-<id>` in its folder (a spawn whose answer
  was lost) is adopted instead. Its lease (2 minutes) is renewed each tick (5 s) while the session lives; a session gone
  for a whole lease is replaced while attempts remain. While its computer is away, nothing lapses. A task waiting for
  the owner holds no lease: closing its worker changes nothing. Every write names the statuses it may change, so a
  step that read a task before another decided it never brings it back.
- **Deciding:** when the worker stops (Claude Code's `Stop` hook) the hub checks: a file check goes to the node
  (`session.check {sessionId, path, contains?, since?}` → `{exists, bytes, contains, fresh, refused}`: read-only,
  confined to the session's folder through symlinks, opened without following a link or blocking, 1 MB read for
  `contains`; the descriptor must be the very file approved; `since` is the task's first worker's start on that
  computer's clock, and a file not changed since then fails). Pass → `solved`, `verified:
  true`. Fail → the same worker is told why and sent back while attempts remain, else `residual`; the retry is
  arbitrated like any prompt from whoever filed the task (Lysica's on an observed worker becomes a suggestion; the owner
  typing makes it wait). A check that could not run, or a worker idle for a minute after the hub's last decision (claim,
  check or retry; renewing a lease is not one), is checked again on a tick; while a retry waits with the owner as a
  suggestion (`suggestionId`, pending or sending), any check, after a re-check or a stop, only reads the file (a pass
  solves the task; a failure spends nothing and adds nothing). Accepting the suggestion lets the task run on (the worker's next stop is checked); dismissing it ends
  the task `retry_dismissed` (seen on the next tick or stop, whichever comes first). A task that ends or loses its worker dismisses its pending suggestion. A verifying task
  whose worker is gone lapses instead of being re-checked. An owner check → `suspended` until `POST /api/tasks/:id/confirm` (the dashboard's Tasks panel
  offers Confirm and Reject). A worker's words never decide.
- **Statuses:** `queued`, `working`, `verifying`, `suspended`, then `solved`, `residual` or `canceled`, which never
  change. Residual reasons (closed): `check_failed`, `check_unavailable` (a node that predates `session.check`),
  `worker_exited`, `spawn_failed`, `deadline`, `owner_rejected`, `retry_dismissed`; noted while a task waits: `no_account`, `folder_busy`, `supervisor_budget` (a task Lysica filed, while her budget has no worker free; V-4).
- **Events:** `task.created`, `task.started`, `task.verifying`, `task.suspended`, `task.retried`, `task.requeued`,
  `task.solved`, `task.residual`, `task.canceled` (`{task, status, attempts, reason}`, actor `system`).
- **Lysica's tools:** `fleet_task_start`, `fleet_tasks`, `fleet_task`, `fleet_task_cancel` (`packages/mcp/src/tasks.ts`),
  answering with ids, states and the hub's own reasons only (`{id, check, nodeId, sessionId, status, attempts,
  maxAttempts, deadlineAt, reason, verified, finishedAt}`), never the words a task was filed with.

## The measure (roadmap B-3, ADR-020)
Per week: the owner's time on Fleet's pages, the cards asked of them, and the acts done without asking. Shown in one
line above the map (or the list). Code: `packages/hub/src/measure/`, rules in `rules/measure.ts`, the page's side in
`packages/web/src/measure/`. Nothing in the hub decides anything by these numbers.
- **A week** runs from Monday to Sunday and is named by its Monday, in the time zone of the hub's process: its
  computer's, or the standard `TZ` variable's (a container without it runs in UTC). A week's row is made when a hub first
  looks at what waits in that week; `since` is that day, so a week begun midway says so. A week with no row has no data, which is not
  a zero. A hub stopped in the middle of a week leaves no mark.
- **Time on Fleet's pages** (`seconds`): a page counts while it is visible and the owner gave it a sign (it came into
  view, a key, a touch, the wheel, the pointer moving) in the last 2 minutes; whoever walks away is counted 2 minutes
  more at most. The page reports every 30 s, and once more as it is hidden or closed, how long that was; it never says
  which page. The hub reads each report as the stretch that ends now and adds only the part nobody had counted, so two
  tabs, or a phone and a computer, count once; stretches a second apart or less are one. While the page is
  looked at, a report the hub did not take goes with the next one; the one sent as it is hidden, or after the 2 quiet
  minutes, is never repeated (only its answer may have been lost, and it would count twice). One report adds 2 minutes
  at most, so a longer outage is not counted, nor is a page that has no cookie or cannot reach the hub. A browser killed
  outright loses its last 30 s, and so may a page reloaded or left for another in a browser without service worker
  static routes (`sw.js` uses them to keep `/api/` out of the worker, which drops what a page sends as it is left).
- **Cards asked** (`cards`): one per question, counted by the hub, never by a page: a permission, a folder to trust, a
  setup screen, an account out of usage, a suggestion of Lysica's, a task whose check is the owner, a
  computer whose Claude Code is blocked (what the page draws as decision cards, and Lysica's own folder question). It counts when it has waited 30 s for the owner, or at once when the
  owner answers it sooner (on the page, or with a key that answers, in that session's terminal: a number, Enter, Esc,
  Shift+Tab or Ctrl+C); one that Lysica answers, or a rotation or Claude Code settles, before that was never the owner's,
  however long the command it allowed then runs. One she answered is hers even if her answer did not take, until
  the owner answers it on the page or it is shown again. Several permissions asked at once in a session are a card each: Claude Code's
  `PermissionRequest` hook says how many, they are shown one after the other, and each answer uses one up. One nobody
  answered that leaves the record and is back within 3 s is the same one (a subagent finished a tool meanwhile). One answer counts one question. It is
  judged only while its computer is linked and has reported; one whose computer goes away before it counted starts
  waiting again when it is back. Questions settled and still open are kept as hashes until they end (or their computer
  has been away for 30 days), so a restart or a release does not count them again.
- **Acts done without asking** (`acts`): one per recorded event that did something the owner would otherwise have done
  or been asked for. Lysica's (actor `supervisor`): `audit.spawn`, `kill`, `prompt`, `answer`, `interrupt`, `handoff`,
  `task`, `task.cancel`, `release`. Fleet's (actor `system`): `rotation.complete` and `audit.lysica.trust`. A `kill`,
  `answer`, `interrupt` or `handoff` is recorded before its computer is asked, so it counts once the computer says it did
  it. Not counted: an act that did not happen (a computer that refused or was away, a release refused, a prompt Claude
  did not take) or whose outcome never came back; what only reads or is her own (secrets,
  the web, pictures, usage, memory); keystrokes and `forget`; suggestions (they ask); keeping Lysica awake; a rotation's
  handoff and resume prompt (the rotation is the act); a task's worker (its filing is the act). Work the owner ordered by
  voice or text counts: it was done without a question.
- **Kept** (`db.state`, ADR-016): four values a week for 53 weeks (`measure.weeks`), the stretches of the last 2
  minutes already counted as looked at (`measure.looked`) and the hashes above (`measure.cards`). No page, visit, word or name. During a release the
  two hubs add to the same rows, each change in one step; a week another release wrote in a way this one cannot read is
  left as it is, and not counted in. Only the one whose computers are linked counts cards.
- **What it is not:** proof. A report takes the owner's credential, and a worker's shell can take the owner's cookie
  (ADR-013); it could add time, never more than the clock's own. Nor the owner's screen time: only Fleet's own pages are
  seen, and the page says so, because being sent to another screen is not a saving.

## Browser WebSocket `/ws`

- **On connect** the hub sends `{t:'fleet', ...FleetState}`, then deltas: `node`, `account`, `account.removed`, `session`, `session.removed`, `event`, `suggestion` (see `HubToBrowser`).
- **Attach a terminal:** send `{t:'attach', sessionId}`.
  - The hub replies with `{t:'term.snapshot', sessionId, seq, cols, rows, data}`.
  - Then it streams **binary** frames (`decodeTermFrame`) with seq > snapshot.seq.
  - The client does `term.resize(cols, rows)` and `term.write(data)`, then writes the frames for that sessionId in order.
- **Input:** `{t:'input', sessionId, data}`. This marks human activity. A message may be at most 1 MiB: a larger one closes the socket with 1009 (the hub stays up), so the web UI sends input in pieces of at most 32 KiB (`chunkInput`).
- **Resize:** `{t:'resize', sessionId, cols, rows}`, sent by the viewer that is driving.
- **Detach:** `{t:'detach', sessionId}`.
- **Keep-alive:** the hub pings every `FLEET_HEARTBEAT_MS`; browsers answer on their own. On hub shutdown sockets close with 1001.
- **Release:** `{t:'hub', hub: HubInfo}` when the release, a release under way or a rollout changes (`FleetState.hub` on connect; its `web` is read then, so a page learns of a rebuilt UI when it reconnects). A hub handing over to a new release closes sockets with 1012; the page redials after 100 ms.

## Node <-> hub `/ws/node`

1. The node sends `hello`, then `inventory` (its accounts and sessions, and in `starting` the `spawnId`s of spawns whose worktree git is still making; an older node sends none).
2. The hub replies `welcome {hubVersion, release}` (`release`: what it runs, null from a checkout), then sends `rpc` (see `RpcMethods`) and `term.sub` / `term.unsub`.
3. The node answers each `rpc` with `rpc.result` (same id).
4. While subscribed, the node streams binary term frames for that session.
5. Session and account changes go up as `session` / `account` messages, and the computer's Claude Code as `node.claude {version, blocked}` (right after `hello` and whenever it changes; `blocked`: why no session may start on it, or null; the hub keeps it in `NodeInfo.claudeVersion` and `NodeInfo.claudeBlocked`, and an older hub ignores the message).
6. Hook-derived and lifecycle events go up as `event`.
7. **Keep-alive:** both sides ping every `FLEET_HEARTBEAT_MS` (their own setting). The hub terminates a node that missed a pong for a whole interval, so its 'close' runs (node offline, pending RPCs fail with 503). The node terminates and redials a link that was silent for two intervals (laptop sleep, network change, a hung hub).
8. **Close codes:** 4400 no hello first, 4401 hello timeout, 4409 replaced by a newer connection with the same node id (a node still alive to see this waits the maximum backoff, 10 s, before redialling; the hub takes nothing more from the replaced link but answers; a node's waiting RPCs belong to the node, with ids unique across hub restarts (seeded from the clock), so a node's answer sent once its new link is up settles a call made before the reconnect and never another (one finished while it was offline is not queued; if the hub still holds the old link, the call waits for its deadline); they fail with 503 when its last link closes, else at their deadline: a daemon that restarted behind a half-open link never answers the old calls, which then wait for that deadline), 1001 hub or node shutting down, 1012 handed over to a new release of the hub (the node redials after 50 ms, and the backoff does not grow). `hello` carries `release`, `keeper` and `worktrees` (optional; an older node sends none). Reconnect backoff: 0.5 s doubling to 10 s, reset on open; the WebSocket handshake times out after 10 s.

## Releases (ADR-006)

Fleet changes itself without cutting anyone off: `fleet-keeper` runs the hub and every node from **releases**, which
are commits of `FLEET_KEEPER_REPO` built under `<FLEET_KEEPER_DATA>/releases/<sha>/`. A release holds the commit's files
(`git archive`), its `node_modules` (with the same `package-lock.json`: shared with a built release, each file a
copy-on-write clone or else a hard link, made read-only (ADR-011), or copied from the checkout, never linked to it; else `npm ci`), the built web UI and a `.fleet-release.json` marker. Its `node_modules/@fleet/*` workspace links must be
relative and stay inside the release: a tree whose links are absolute (npm's junctions on Windows) or leave it is not
cloned, and `npm ci` making such links fails the build. fleet-keeper refuses to start on Windows for that reason. It is built in a temp dir and renamed into place only when
complete. Cleanup keeps every release a state file names, and the three newest (preparing a release, built or
not, makes it the newest); it moves a release aside before deleting it, and a build replaces half a release (a
folder without its marker).
- **Asking:** `POST /api/release {ref}` (the owner, the page's «Release» button, or the supervisor's `fleet_release`).
  The repository is fetched first (best effort, never prompting) unless the ref is a full sha already there; a remote
  branch's commit is fetched from that branch's own remote (`upstream/main` too). A remote
  branch (`origin/main`, what the button sends) is read from the remote itself, for the owner too; offline, release a
  commit by its sha. The owner may release any commit. The supervisor may release only while the owner's switch is on (`POST
  /api/release/supervisor`, «Lysica may release» on the page; off by default), and only the current tip of
  `FLEET_RELEASE_BRANCH` (403 otherwise; never an older commit, which could undo a fix). A remote branch's tip
  (`origin/main`) is read from the remote itself, by its exact name, so moving the local ref does not help; an
  unreachable remote means no. It is read at the URL the remote had when the keeper started, from outside the
  repository (the owner's global git config still applies): a remote whose URL has changed since (`insteadOf`
  included) means no, for the owner's «Release» too, until the URL is back or the keeper restarts. A local branch is accepted only in a repository with no remote (any commit made there
  moves it). A ref that is not a branch, tag or commit name is refused with 400 before the keeper is
  asked. Every request and every change of the switch is audited (`audit.release`, `audit.release.supervisor`). A ref
  the hub already runs answers `current: true`, and the hub goes straight to the rollout. While the nodes are still
  moving, the owner may release again (nodes not yet moved go to the newer release); the supervisor gets 409. The
  supervisor also gets 409 while the owner is typing in a terminal (keystrokes, in the hub's `FLEET_HUMAN_ACTIVE_MS`
  window): a new hub closes every terminal for a moment. A prompt sent whole (the composer, the chat with Lysica,
  which is how the owner asks her) does not count.
- **Building:** git, tar, `npm ci` (with install scripts) and the web build run with an allowlisted environment (no
  credential variable; git ignores replace refs and grafts; only git gets the ssh agent), each in its own process
  group, ended on a timeout, once the tool exits (its leftovers), or when the keeper stops. The hub and the nodes a
  keeper runs get the keeper's environment minus `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and
  `CLAUDE_CODE_OAUTH_TOKEN` (they need their own settings, such as `FLEET_NODE_TOKEN` and `GEMINI_API_KEY`), plus
  `FLEET_KEEPER=1`, `FLEET_RELEASE` and `TSX_TSCONFIG_PATH` (their release's own tsconfig). What the check cannot stop: anything running as the owner's user can write to
  `releases/`, to the checkout (whose dependencies a first release clones) and to the keeper's own code.
- **The hub's canary:** the keeper owns the public port and passes each accepted connection, unread, to the active
  hub over the IPC channel. The hub also listens on a private `127.0.0.1` port, which the keeper probes.
  1. Build the release; start the new hub beside the running one; it must say `ready` within 30 s. Its private port
     must answer `GET /api/me` 401 and `GET /` 200 HTML. The running hub must answer its health check (it says which
     nodes it has that answer a ping within 2 s, for the watch: a computer that just went to sleep is still linked but
     is not waited for); if it does not, there is no switch.
  2. Switch: new connections go to the new hub. The old one goes to standby: it closes browser sockets with 1012, and
     each node link with 1012 once the RPCs in flight on it have their answers (5 s at most). It closes every
     connection after its response, ends long polls, and answers a WebSocket upgrade that reached it late with 1012 (and a node link's hello that came after the
     hand-over).
     Nodes and pages redial at once and land on the new hub. A hub on standby leaves Lysica (her keeper, ADR-008) and
     the tasks to the hub that has the port: they share the database, and two hubs acting at once could each start her.
     Supervisor writes in the first `FLEET_HUMAN_ACTIVE_MS`
     after a hub takes the port (a switch, or its start under the keeper) are refused as if the owner were typing:
     the new hub cannot know whether they were.
  3. Watch for `FLEET_KEEPER_WATCH_MS`: the new hub must stay alive and then have every node the old hub had (they
     get 10 s more to reconnect, 150 s if each one missing told either hub it is restarting into a release of its
     own). If the new hub dies before the rollback, connections go to the old one meanwhile, which serves them as
     on standby (each response closes its connection; a WebSocket gets 1012 and redials). A rotation under way keeps
     its resume prompt in the hub's database until it is sent: whichever hub has the port sends it once the session
     is idle on its new account (within 3 minutes of the handoff). Meanwhile no hub starts another rotation of it;
     once that time is up, a session still limited (its handoff failed) is rotated again. A hub on standby starts no
     rotation, nor reports one the hand-over cut short as failed; rolled back to, it rotates a session that ran out
     meanwhile and is still limited once its node's inventory says so (a link the hand-over had not closed yet: at
     once), so a session the other hub rotated is not rotated again.
  4. Commit (state file, old hub stopped) or roll back: the old hub takes the port back and the new one is stopped.
     A hub stopping ends its long polls at once (timedOut) and lets responses being sent finish (5 s at most,
     answering anything still arriving with `connection: close`).
     If the old hub died meanwhile, the new one keeps the port until the old release has started again.
     After the switch, an RPC to a known node waits up to 5 s for it to reconnect.
- **Changes:** during the watch the keeper reads what the release changes against the one it replaces from its
  repository: the subjects of the commits it adds, newest first, at most 30 (merge commits left out: what they bring is
  listed itself), how many it adds, and how many the one before had that it has not. Never a commit's body, a pull request
  or an issue. It sends them with `committed`; they are absent when the source checkout ran before or git cannot tell, which
  never holds a release up. The hub puts each on one line of at most 200 characters. The keeper is not released with the hub: until the
  keeper itself is updated and restarted, Lysica hears of a release without its changes, and nothing of a committed
  release that fleet-keeper gave up later.
- **The rollout:** after the hub commits, it updates the nodes one at a time with the `node.update {release}` RPC. The
  order is the node with the fewest live sessions first, and the supervisor's node last. Skipped: nodes on that
  release, offline nodes, nodes without a keeper. The rollout stops at the first node that fails. A hub replaced by a
  new release stops its rollout silently (the new hub runs its own); rolled back to, it starts it again once the
  nodes it still had to move have redialled it (5 s at most). A hub that
  crashed and was restarted, or a restarted keeper, does not pick a rollout up: release again (the hub already runs
  it, `current: true`) to move the nodes left.
- **A node's canary** (`node.update {release, humanActiveMs}`): the node has its keeper build the release, then waits
  up to an hour until no session is mid-turn, waiting for permission, starting, logging in, checking usage or typed
  in during the last `humanActiveMs` (the hub's `FLEET_HUMAN_ACTIVE_MS`). Nor switching accounts: in a handoff, at
  its new account's folder-trust question (which Fleet answers), or out of usage in the last minute with
  `autoRotate` on (the hub is about to hand it over). Nor in its first 3 s after a change of state (a prompt may be
  queued behind a turn that just ended); a newer `node.update` meanwhile replaces the
  release it waits for (the older one ends `node.update.failed`, stage `superseded`). Once it asks its keeper to
  switch, the release can no longer change: a `node.update` then is refused (`already restarting into …`). So does a hub that runs another
  release: its `welcome` (a new hub, or a rollback, which asks again if it wants one), or a `node.update` for the
  release the node runs (the owner went back to it). Then it asks its keeper to
  switch (`switch` → `switched`): not yet while the keeper still watches the release this node runs (its own canary;
  the node waits on), no if the release is no longer built here (stage `switch`). On yes it stops as on SIGTERM,
  with its sessions saved as running (an exit more than 60 s after the yes is a crash, not the switch). The keeper starts the new release, which resumes them. The new release must
  reach the hub within 60 s, stay up for the watch, and have every resumed session running (or stopped cleanly: killed,
  or exited 0 by itself; one killed by a signal records 128 + the signal, a crash); a health check that fails is asked
  again for 10 s (a hub handing over unlinks it a moment). Until it is committed, a resumed session whose process dies
  stays saved as it was when the trial began, or after a handoff during it, so the rollback resumes it (on its new
  account); one the trial's own stop ends is saved as it is. Otherwise the keeper stops it and starts
  the release before, which resumes the same sessions and is told why once it is up. The hub waits for word from each node it asks: 50 minutes for
  its build (a node waits 45 for its keeper, whose slowest build takes 37), then, once it says it is draining, 65
  minutes (it asks it to wait up to 60 for its turns; a node asked again while it drains says so again), then, once
  it says it is restarting, 5 minutes for the outcome. A supervisor's MCP server is re-pointed at the release it resumes in.
- **Crashes:** a hub or node that dies is restarted (1 s doubling to 30 s). A committed release that dies 3 times in
  2 minutes goes back once: to the release before it if it is built here, else the checkout, and never to the broken
  one again. At start the keeper tries the committed release, then the one before, then the checkout it runs from. A
  node that exits with code 2 (bad configuration, or another node, run by a live keeper or none, on its data dir) is
  not restarted. One that exits with code 3 (its data dir held by a node a keeper killed hard left behind, still
  stopping) is started again every 2 s for a minute from the first such exit, not counted as a crash; held still, the
  keeper stops.
- **Keeper channel** (Node IPC, `packages/protocol/src/keeper.ts`): the child sends `ready {port}` (hub), `up` (node,
  after the hub's welcome), `health {id, ok, detail, nodes?, restarting?}`, `release {id, ref, actor}`,
  `prepare {id, release}` and `switch {id, release}`. The keeper sends `conn` (with the socket), `active`, `standby`,
  `health? {id}`, `release.answer {id, ok, release?, current?, status?, error?}`, `release.event {kind, data}`,
  `prepared {id, ok, error?}`, `switched {id, ok, retry?, error?}`, `committed {release, previous, changes?}` and
  `rolled-back {release, reason}`.
  A child whose keeper goes away stops. A second signal to the keeper sends a second SIGTERM (a node then kills its
  sessions at once), then SIGKILLs the child's group 3 s later.
- **Events:**
  - `release.preparing`, `release.starting`, `release.switched {from}`, `release.failed {stage, error}`,
    `release.rolled-back {reason, to}` and `release.committed {previous}`.
  - `release.rollout.started {nodes, skipped}`, `release.rollout.done` and `release.rollout.failed {node, reason}`.
  - On the node: `node.update.preparing`, `node.update.draining {waitingFor}`, `node.update.restarting`,
    `node.update.done {from}` and `node.update.failed {stage: 'prepare'|'drain'|'switch'|'superseded'|'canary', reason,
    rolledBackTo?}`.
  - Every one carries `release`.
  - A node restarting into a release is `node.disconnected {name, update: true, reason}`, and the page shows no
    "went offline" alarm for it. A hub in standby records no node as offline: the node is handed over, not gone.
- **Running it:** `npm run hub:keeper` and `npm run node:keeper` instead of `npm run hub` and `npm run node`.
  `FLEET_HUB_DATA` and `FLEET_NODE_DATA` are unchanged, so an existing Fleet keeps its data. The first release moves
  it from the checkout to a release.
- **Docker** (`deploy/docker/README.md`, ADR-012): each container's main process is the keeper (`hub` or `node` target
  of one image, under tini, so `docker stop`'s SIGTERM reaches it). On first start the entrypoint clones the image's
  checkout (`/opt/fleet`, root's, the keeper's source: a clone of the committed HEAD it was built from) into `/data/repo`, the `FLEET_KEEPER_REPO`; at every start it
  sets that repository's `origin` to `FLEET_REPO_URL`, fetches it and the image's own commit into `refs/fleet/image` (git with
  no container variable), then runs the keeper with `FLEET_KEEPER_DATA=/data/keeper` and `FLEET_HUB_DATA=/data/hub`
  (`FLEET_HUB_HOST=0.0.0.0`, `FLEET_VAULT_KEY=file`) or `FLEET_NODE_DATA=/data/node`, all in the container's volume. A
  release is built inside the container, as on any computer; a new image is needed only for what a release cannot
  replace (the keeper, Node, Claude Code, the browser). The node image sets `FLEET_ROOTS=/work`,
  `PLAYWRIGHT_MCP_HEADLESS=true` and `PLAYWRIGHT_MCP_SANDBOX=true` (the browser's sandbox, whose user namespaces the
  node's seccomp profile allows); the node's entrypoint sets `FLEET_BROWSER`, unless it is set, to the browser the
  image installed (`/etc/fleet/browser`: `chrome` on amd64, `chromium` on arm64). Sessions and their `@playwright/mcp`
  inherit them. The node container runs with `no-new-privileges` and every capability dropped but `SYS_CHROOT` (Chrome's
  sandbox); MongoDB and Postgres are only on the master's internal `stores` network, with the hub, out of every node's
  reach (`tools/docker/compose.test.mjs` checks the compose files say so); `compose.master.dev.yml` on Docker Desktop
  is the exception: its loopback ports are reachable through `host.docker.internal` from every container there, node
  sessions included, so their passwords are the only guard.

## Session lifecycle (node)

**Spawning `claude`**
- Arguments: `--session-id <uuid> -n <name> --settings <file>`, plus `--model` / `--permission-mode` if given, plus `--mcp-config <file> --append-system-prompt <charter>` for supervisors.
- Resume: `--resume <uuid>` replaces `--session-id` (used after a node restart, a handoff, or `session.revive`: the hub
  starting an exited worker or supervisor session again on its own account, event `session.revived`; the charter, MCP
  server and model it sends replace what the session was first started with; `session.handoff` takes the same fields,
  and every handoff of Lysica (a rotation, the owner's, the keeper's move) carries them).
- Environment: `TERM=xterm-256color`, `COLORTERM=truecolor`, `CLAUDE_CONFIG_DIR=<account dir>`. `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT` and the hub's `GEMINI_API_KEY` are removed, and so are Fleet's own secrets: `FLEET_NODE_TOKEN`, `FLEET_API_TOKEN` (the supervisor's MCP server gets it in its own config), `FLEET_OWNER_TOKEN`, `FLEET_HUB_PASSWORD`, `FLEET_MONGO_URL` and `FLEET_PG_URL` (they carry passwords), and any inherited `FLEET_VAULT_URL`/`FLEET_VAULT_TOKEN` (a granted session gets its own).
  This strip guards against careless leaks (a printed environment, a log, a transcript), **not against a hostile
  session**: a session runs as the node's own uid, so it can read the node's token from the node's (or, in Docker,
  tini's `/proc/1/`) `environ`, the supervisor's API token from its fleet MCP server's, every account's login under the
  node's data dir, and the keeper's releases and repository. A session has the node's full rights; sessions under
  their own uid are tracked debt (ADR-012, Consequences).

**A session's own worktree** (N-7, `packages/node/src/workdirs/worktree.ts`), off unless the spawn says `worktree: true`
- Where: `<repository>/.claude/worktrees/<name>-<8 of the session id>`, on the new branch `fleet/<the same>`, from the
  commit checked out in `cwd` (a detached HEAD included: the branch starts at that commit). `cwd`'s uncommitted changes
  are not in it. The session runs in the same subfolder of it as `cwd` is of the repository. Asked from a linked
  worktree, the new one goes beside it, in the main checkout. `<name>` is the session's,
  reduced to `a-z0-9-` (of a name that is a path, its last part).
- `SessionInfo.worktree` is `{path, branch, base, repo}` (`base`: the commit; `repo`: the main checkout).
- Roots: the repository's main checkout must be inside the node's roots, and the worktrees' folder, links resolved, inside
  that checkout. A `.gitignore` there keeps the worktrees out of the shared folder's `git status`.
- Refused, with nothing started and never the shared folder instead: `cwd` in no repository (or in a bare one, or in
  `.git`), no commit yet, a subfolder the last commit does not have, the branch taken, git missing, or git past its time
  limit (90 s for the checkout), git older than 2.31. The hub waits 4 minutes for such a spawn (`WORKTREE_SPAWN_MS`), 30 s for any other.
- Git runs without a shell, on a fixed argument list, without the repository's hook scripts (a `post-checkout` that installs
  dependencies does not run; a hook the owner defined in git's configuration does) and without `GIT_*`, `FLEET_*` or
  Claude variables. Submodules are not checked out.
- While git works the spawn is under way: a node update waits for it. A git past its limit, or under way when the node
  stops, is ended with every process it started (not what a git that already failed left running: the error says so), and what it had half made is then taken away (60 s at most; 20 s when the node stops, and what is left then stays).
  Every such spawn carries a `spawnId`, which the node's inventory lists in `starting` until it settles. A hub replaced
  by a new release meanwhile answers 503 and the session still turns up once git is done, so look before asking again.
- **Fleet never deletes a worktree a session ran in**, nor merges its branch: not when the session ends, is forgotten,
  moves to another account or the node restarts; a resume, a revive and a handoff run in the same worktree. Once the
  session is forgotten, the audit log (`audit.forget`) says where it is. Deleting it is the owner's:
  `git worktree remove <path>`, then `git branch -d <branch>`, which refuse while work is uncommitted or unmerged. A
  session whose worktree was deleted does not start again (`working directory no longer exists`).
- If the start fails after git worked, the node takes the untouched worktree and its branch away; if git refuses
  because something in it changed, or git would not end or could not delete it in time, they stay and the error says
  where. A node that is killed or crashes in the middle can leave one too. One git never finished is locked by git itself:
  `git worktree remove --force --force <path>` deletes it, for a worktree no session ran in (if git says its `.git` does
  not exist, delete the folder first and run it again), then `git branch -d <branch>`.
- Older processes: the hub asks only a node whose `hello` has `worktrees` (409 otherwise: an older one would drop the
  field and use the shared folder), and `fleet_spawn` refuses when `GET /api/fleet` does not show it (an older hub).

**The generated settings file**
- `hooks` for UserPromptSubmit, PreToolUse, PostToolUse, PermissionRequest, Stop, StopFailure and Notification: `{type:'http', url:'http://127.0.0.1:<port>/hook/<sid>', headers:{Authorization:'Bearer <secret>'}}`.
- SessionStart and SessionEnd: `{type:'command', command:'<node> <relay> <url> <secret>'}`. Real Claude Code does not call HTTP hooks for SessionStart.
- `statusLine`: `{type:'command', command:'<node> <statusline-relay> <url> <secret>'}`.

**State transitions**
- `spawning` → (screen classifier) `gate` → SessionStart or idle prompt box → `idle`.
- `UserPromptSubmit` → `busy`; `PermissionRequest` → `awaiting-permission`; `PostToolUse` → `busy`; `Stop` → `idle` (sets `lastMessage`).
- A limit notice on screen or a rate-limit `StopFailure` → `limited` (also marks the account `depleted`).
- PTY exit → `exited`.

**Starting can fail** (checked before node-pty, which would only report "exited 1"): the working directory no
longer exists, or `FLEET_CLAUDE_BIN` is not an executable (`claude binary not found: …`).
- On spawn: the RPC fails with that message and no session is left behind.
- On resume after a node restart, or on a handoff: the session becomes `exited` with event
  `session.start.failed {reason, error}`; the other sessions still resume and the node still starts.
- If `claude auth status` cannot run or prints nothing readable, the account keeps its status and the node emits
  `account.refresh.failed {error}`: a broken binary never makes a logged-in account look logged out.

**A Claude Code this Fleet does not know** (O-3, `packages/claude/src/version.ts`, `packages/node/src/daemon/claude-gate.ts`)
- Fleet knows a major version once the screens it needs were recorded from a real run of a version of it
  (`packages/claude/fixtures/<version>/`; today 2, by 2.1.341). A new minor or patch starts as usual; the node's log says its screens are not recorded.
- On any other major version the node stays online and starts no `claude`: `session.spawn`, `session.revive`,
  `session.handoff`, `account.login` and `account.probe` fail with `Claude Code <version> is blocked: …`, which says what
  to do, before anything is stopped or made (a version that changed while git made a spawn's worktree is refused too, and
  the worktree taken away). Sessions already running go on. The page shows it under «Needs you», on the
  computer's row and on the map; the New session dialog says it before Start; `fleet_status` gives it to Lysica (`blocked`).
- What needs that computer waits: Lysica starts on another one if it can take her (a new conversation), else she waits for
  it; a task there waits with its attempts kept (its deadline still counts).
- The sessions a start would resume become `exited` (event `session.start.failed`) and wait: `state.json` keeps them as
  they were, marked `waiting`. They are revived once a version that may run was read, at once or at a later start, after
  the other sessions and under a revive's checks (a place under `FLEET_MAX_SESSIONS`, its browser profile free, its
  account logged in: the logins are read again first); one that is refused is tried again every 15 s. Running, killing or
  forgetting one ends its wait. Known limit: the hub's own rules are not asked again, so the worker of a task that was
  given to another worker meanwhile comes back too, untracked, and may pass its account's session cap.
- The way out: a Fleet release that knows the version, `FLEET_CLAUDE_MAJORS=<major>` and a restart of the node, or
  `FLEET_CLAUDE_BIN` pointed at a version it knows.
- The version is read at the node's start, and again when the program behind `claude` changed (its resolved path, size,
  time or inode: Claude Code updates itself), looked at every 15 s and before each start the hub asks for. A wrapper
  script that stays the same while what it runs changes is noticed only at the node's next start.
- A version that cannot be read (`claude --version` fails, takes over 10 s or names none) blocks nothing: what was known
  stands, and it is read again every 15 s.
- A release (ADR-006): sessions the version block stops count as down in the canary, so a release that would block what
  the one before ran is rolled back. One that finds them already waiting is not held to it. If Claude Code itself updated
  while they ran, the release before is blocked too: after the rollback they wait.
- Events: `node.claude.blocked {version, from, reason}`, `node.claude.changed {version, from}`.

**Stopping and cleanup** (`stopPty`, `terminateTree` in `packages/terminal`)
- Stop = SIGHUP to `claude` (what a closing terminal sends), up to 4 s for it to exit (it runs SessionEnd hooks), then
  SIGKILL. Then everything it started is ended too: its process group (the PTY child leads its own) and every
  descendant seen before the stop and again before a SIGKILL, including ones that moved to their own process group:
  SIGTERM, then SIGKILL after 1 s. A remembered process is signalled only if the same pid still runs the same command
  line. Fleet never signals its own process, its ancestors or its own process group.
- On Windows (outside v1's scope, `docs/hosting.md`) there are no signals: the stop closes the console, which every
  process in it sees as a SIGHUP, and after the same 4 s ends `claude`. Windows tells them one after another, the newest
  first, so a child slow to exit takes its time out of `claude`'s 4 s and can leave none for the SessionEnd hooks.
  Others in the console can live some seconds longer than the stop. Before Windows 11 24H2 closing the console would
  block the node, so there the stop ends `claude` alone, at once. What `claude` started outside its console is not ended.
  Sessions stopped together start their stops 150 ms apart: node-pty can crash when several end at the same moment.
- When `claude` exits by itself (`/exit`, a crash), its process group and the processes the last scan saw are ended
  the same way: the session is over and nothing can reach them.
- Stop is idempotent. A kill (owner or supervisor) always wins over a handoff or node shutdown already under way: the
  session ends `exited` and the handoff fails with 409 `the session was stopped during the handoff`.
- One handoff of a session at a time: a second one meanwhile (asked by another hub during a release, say) fails with
  409 `a handoff of this session is already under way`.
- While the node shuts down it refuses spawn, handoff, login and probe (`node is shutting down`, 503).

**Node process** (`packages/node/src/main.ts`)
- SIGINT, SIGTERM, SIGHUP (terminal closed): stop every session as above, keep them "running" in `state.json` so the
  next start resumes them, release the lock, exit 0. A second signal, or a stop still running after 20 s, SIGKILLs
  every session's process group at once and exits.
- An uncaught exception takes the same graceful path and exits 1. An unhandled promise rejection is logged and the
  node keeps running.
- After a crash or SIGKILL of the previous daemon, before resuming anything: a `claude` from the last run that is still
  alive (it ignored the hangup, or is still shutting down) is ended with its tree, if its command line still names
  the session id; processes listed in `procs.json` that still run the recorded command line are ended. Event
  `session.orphan.reaped {pids}`. Limit: a process that leaves claude's process group in the moment between the last
  look and claude's death is not seen.

**Hub process**: SIGINT, SIGTERM, SIGHUP close every socket (1001), the HTTP server and the database, then exit.
`EADDRINUSE` is reported plainly. An uncaught exception is logged and exits 1; nodes keep their sessions and redial.

## fake-claude test switches

- A prompt `env NAME` answers `env NAME=<value>` (or `(unset)`): what reached the session's environment.
- `FAKE_CLAUDE_DELAY_MS` (turn delay), `FAKE_CLAUDE_PCT_PER_PROMPT` (usage per prompt), `FAKE_CLAUDE_LOG` (debug log); `<configDir>/.fake-usage.json` sets usage.
- `FAKE_CLAUDE_LINGER=1`: start two helpers that do not exit with fake-claude (one in its process group that ignores SIGHUP and SIGTERM, one detached in its own session) and write `{claude, sessionId, helpers}` to `<cwd>/.fake-claude-procs.json`.
- `FAKE_CLAUDE_VERSION=3.0.0`: play another version (default `2.1.999`): `--version`, the header and the statusline show it.
- `FAKE_CLAUDE_CHROME=1`: ask the Claude in Chrome question at every start, before the main screen and `SessionStart`.
- `FAKE_CLAUDE_STUCK=1`: ignore SIGHUP, SIGTERM and a closed terminal (a claude hung while shutting down).
- Processes started by these switches exit on their own after 120 s.

## Screens fake-claude must reproduce

Most are from the real 2.1.341 spike (`docs/spikes/tui-web/results`). The classifier in `packages/claude` matches these
strings, so keep them verbatim; the screens it is tested against are in `packages/claude/fixtures/<version>/`, where
`expected.json` says what each one's evidence is. That package's README says how to add a version.

- **Trust:** `Quick safety check: Is this a project you created or one you trust?`, with options `❯ No, exit` and `Yes, I trust this folder`, and footer `enter to confirm · esc to cancel`. The default selection is "No, exit"; Down then Enter trusts. In a git repository 2.1.353 asks `Trust this repository?` instead, names the main checkout, and offers `Yes, I trust this repository`, same keys; the answer covers the repository's worktrees.
- **Onboarding:** `Let's get started.` and `Choose the text style that looks best with your terminal`, with the theme list; Enter continues.
- **Login:** `Select login method:` with `❯ 1. Claude account with subscription · Individual, Team, or Enterprise`, `2. Anthropic Console account · API usage billing` and `3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI`.
  - After choosing 1: `Browse to the following URL to sign in:` plus a URL, then `Paste code here if prompted >`.
  - Entering a code (fake: any non-empty code) shows `Login successful. Press Enter to continue…`.
- **Claude in Chrome** (seen on 2.1.353, Windows, with that extension installed; typed over from a cut screenshot, so incomplete): `Claude in Chrome extension detected`, with options `❯ No, keep browser tools off` and `Yes, use my browser`, and footer `enter to confirm · esc to keep browser tools off`. The session waits in gate `onboarding` until someone answers it in the terminal; Fleet does not answer it by itself.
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
