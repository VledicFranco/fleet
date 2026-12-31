# Fleet: implementation spec (v0.1)

This is the contract between the packages in `packages/`. The decisions behind it are in
[`docs/decisions/`](decisions/README.md). The types live in
`packages/protocol/src/` (`model.ts`, `messages.ts`, `plugin.ts`, `frames.ts`, `keys.ts`). **The protocol package
is the source of truth. If this file and the protocol disagree, the protocol wins.**

## Processes

| Process | Entry | Role |
|---|---|---|
| `fleet-hub` | `packages/hub/src/main.ts` | HTTP and WebSocket server: serves the web UI, REST API, `/ws` (browsers) and `/ws/node` (nodes); SQLite at `<dataDir>/fleet.db` |
| `fleet-node` | `packages/node/src/main.ts` | Runs on each computer and dials out to the hub; owns accounts (`<dataDir>/accounts/<id>` = `CLAUDE_CONFIG_DIR`) and sessions (PTYs running `claude`) |
| `fleet-keeper` | `packages/keeper/src/main.ts` | Optional. `fleet-keeper hub` owns the hub's port and runs the hub from a release; `fleet-keeper node` runs a node from one. Releases are canaried and rolled back (see «Releases») |
| `fake-claude` | `packages/fake-claude/bin/fake-claude.mjs` | Scripted Claude Code TUI test double; the node uses it when `FLEET_CLAUDE_BIN` points at it |
| `fake-providers` | `packages/fake-providers/bin/fake-providers.mjs` | Test double for every service a plugin reads, on 127.0.0.1 (port 7390 unless given another); the hub uses it when `FLEET_PLUGIN_UPSTREAM` points at it (see «Plugins») |
| fleet MCP | `packages/mcp/src/main.ts` | stdio MCP server that the supervisor's Claude Code session loads; calls the hub REST API with a bearer token |

**The web UI is an installable app.** The hub serves the built UI without a login: the page, `/manifest.webmanifest`
(`application/manifest+json`: standalone, Fleet's planet-and-moons logo as 192 and 512 px icons, maskable too) and `/sw.js`, the
service worker (scope `/`; network first, the app shell from its cache only when the hub cannot be reached: no answer,
or a proxy's 502/503/504; it never answers `/api/` or `/ws`). Those three are `cache-control: no-store`; everything else `max-age=300`, or `no-store` from a hub on standby («Releases»). A path with no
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

A number is read by one rule in every process (`packages/protocol/src/env.ts`): empty is unset, and one that is no number or outside its
range is said in the log and its default holds. Where a typo must not lift a limit, it stops what is new instead; those say so below.

- **Hub**
  - `FLEET_HUB_PORT` (default 7300), `FLEET_HUB_HOST` (default 127.0.0.1, also when it is empty), `FLEET_HUB_DATA`.
  - `FLEET_DOMAINS` (default `<FLEET_HUB_DATA>/domains.json`, which may be missing): the file that describes the owner's domains (see «Domains»). Set, the file must be there. A mistake in it stops the start.
  - `<FLEET_HUB_DATA>/time-place.json` (no variable; may be missing): the owner's time zone, schedules, place and weather thresholds (see «Time and weather»). Read again as it changes; a mistake in it never stops the hub.
  - `FLEET_NODE_TOKEN`, `FLEET_API_TOKEN` and `FLEET_OWNER_TOKEN`: generated into `secrets.json` if unset.
  - `FLEET_HUB_ALLOWED_HOSTS` (comma-separated, default none): more names a browser may call the hub by (see «Auth»), beyond any IP address, `localhost`, `*.ts.net` and the host of `FLEET_HUB_PUBLIC_URL`. A URL counts for its host, a Unicode name for its punycode; an entry naming no host is ignored with a warning at start.
  - `FLEET_ALLOWED_PERMISSION_MODES`: default `default,acceptEdits,plan,auto,dontAsk`.
  - `FLEET_MAX_SESSIONS_PER_ACCOUNT` (default unset: no cap per account; a whole number from 1 to 1000; any other value leaves no cap until it is fixed, and the log says so): how many worker and supervisor sessions one account may run at once (not exited; login and probe sessions do not count; starts the node has not answered yet do). A spawn, a revive or a handoff onto a full account is refused with 409 (`account <name> has reached its session cap (<n>)`); the hub's own pick (a spawn without an account, rotation, tasks, Lysica's keeper) skips full accounts. A rotation the cap blocked says so once in `rotation.unavailable` (`data.cap` is the cap; `data.reason` says it in words) and is tried once more when a place frees up on that node (a counted session exits, moves or is removed, or a start fails); a start that timed out or lost its link keeps its place 30 s, until its node can report it (one that makes a worktree: until 4 minutes after it was asked, or its session turns up). Each node's `FLEET_MAX_SESSIONS` still applies.
  - `FLEET_HUB_PUBLIC_URL` (the URL supervisors' MCP servers call), `FLEET_ROTATE_RESUME_PROMPT` (default `continue`: what has a session go on after a rotation; empty, Fleet types nothing by itself to have one go on, and asks you after a restart that cut its work, «Work a restart cut»), `FLEET_HUMAN_ACTIVE_MS` (default 10000; 0 to 86400000).
  - `FLEET_HEARTBEAT_MS` (default 15000; 100 to 3600000): the hub pings every node and browser socket this often and drops one that has not answered by the next ping.
  - `GEMINI_API_KEY`: the owner's Gemini key for Lysica's studio and voice (see «Lysica»). Unset: everything else works and those routes answer 503. `npm run hub` reads it from a gitignored `.env.local` at the repository root if the shell does not set it.
  - `FLEET_LYSICA_VOICE` (default `Leda`): the Gemini prebuilt voice Lysica speaks with. `FLEET_GEMINI_BASE_URL`: another Gemini endpoint (tests point it at a fake).
  - `FLEET_LYSICA_PERSONA` (default `<data>/persona.json`): the file that holds which persona commands, and the owner's own (see «Lysica»). No file in its folder: nobody chose, and the built-in Lysica commands until someone does; no folder either (its drive is not connected): a file that cannot be used.
  - `FLEET_MEMORY` (default on; `off` disables): the hub's memory (see «Memory»), in `<data>/memory.db`. `FLEET_MEMORY_EMBED` (default `local`): how search by meaning gets its vectors: `local` runs EmbeddingGemma in a child process of the hub (`packages/embed`; the model, about 320 MB, is downloaded once from Hugging Face into `<data>/models`, and no text leaves the computer; the model is pinned to one Hugging Face commit; the child sees only the OS basics, proxy and `HF_*` variables (none
  whose name holds TOKEN, KEY or SECRET) and `FLEET_EMBED_CACHE`, set by the hub, never the hub's tokens or keys; it stops after 5 idle minutes, and
  after a failed load it is not started again for 10 minutes); `gemini` sends prompts and replies to Gemini's embedding model (needs `GEMINI_API_KEY`; the owner's choice); `off` searches by words only. `FLEET_MEMORY_DIMS` (default 256; `local` takes 768, 512, 256 or 128): the vectors' size; changing the model or size rebuilds every vector. `FLEET_MEMORY_DAYS` (default 180): episodes older than this are deleted daily. `FLEET_MEMORY_MIN_SIMILARITY` (default: the model's own floor, 0.5 for the local model, else 0.55): the cosine floor for a match by meaning.
  - `FLEET_SUPERVISOR_MAX_WORKERS`, `FLEET_SUPERVISOR_STARTS_PER_HOUR`, `FLEET_SUPERVISOR_STUDIO_PER_DAY` (each unset by default: that limit caps nothing; a whole number up to 1000 workers, 10000 starts and 100000 studio calls, `0` forbids; any other value warns and counts as `0`, so a typo never lifts a limit): the supervisor's budget (V-4, «Arbitration»). The owner is never limited. Production sets the last two, and no limit on her workers at once (`deploy/helm/fleet/values-prod.yaml` says why).
  - `FLEET_SUPERVISOR_GATE` (default `shadow`; `off` disables): the supervisor's provenance gate (see «Arbitration»).
  - `FLEET_LYSICA_KEEP` (default on; `off` disables): the hub keeps Lysica awake (see «Lysica»). The e2e harness turns it off for every spec but Lysica's. `FLEET_LYSICA_MODEL`: her model (Claude Code's default when unset).
  - `FLEET_VAULT_KEY` (default `keychain`; `file`): where the vault's master key lives (see «Vault»): the OS keychain, or `<data>/vault.key` (mode 0600). Without a usable keychain the hub uses the file and says so.
  - `FLEET_MONGO_URL` (a `mongodb://` URL; the database is its path, `fleet` when it names none; a root user of the `mongo` image needs `?authSource=admin`) and `FLEET_PG_URL` (a `postgres://` URL to Postgres with pgvector): the master's datastores (see «Datastores»). Both optional; unset, `GET /api/datastores` says so. Never logged or returned.
  - `FLEET_PLUGINS` (default on; `off` disables): the plugins (see «Plugins»). Off, none is listed or runs, and their other routes answer 503.
  - `FLEET_READER_MODEL` (default `haiku`): the model of the reader that writes a plugin's summaries (see «Plugins»).
  - `FLEET_PLUGIN_UPSTREAM` (tests only): the address of `fake-providers`, which every request and child process of a plugin then goes to instead of its provider, keys included. Its host must be `127.0.0.1` or `localhost`: with any other the hub runs without plugins and says so.
- **Node**
  - `FLEET_HUB_URL` (for example `ws://127.0.0.1:7300`), `FLEET_NODE_TOKEN`, `FLEET_NODE_NAME`, `FLEET_NODE_DATA`.
  - `FLEET_ROOTS`: comma-separated workdir roots; spawning is refused outside them.
  - `FLEET_CLAUDE_BIN` (default `claude`; on Windows it must be Claude Code's `.exe`, or a name found as one on `PATH`: an npm `.cmd` or sh shim is refused, since cmd.exe would reparse the session's arguments), `FLEET_ACCOUNT_TEMPLATE` (a dir whose settings, CLAUDE.md, skills, agents, commands and output styles are copied into new accounts).
  - `FLEET_MAX_SESSIONS` (default 8; a whole number from 0 to 1000): how many sessions this node runs at once (see «What sessions take»). Any other value is said in the log and refuses new work until it is fixed; 8 holds meanwhile for Lysica, who is not new work.
  - `FLEET_MAX_MEMORY_MB` (default unset: no limit; a whole number of MB from 1 to 1000000): the most memory this node's sessions may take together before it refuses new work (see «What sessions take»). Any other value is said in the log and refuses new work until it is fixed: a typo never lifts a limit.
  - `FLEET_HEARTBEAT_MS` (default 15000; 100 to 3600000): the node pings the hub this often; a link silent for two intervals is dropped and redialled.
  - `FLEET_FIRST_PROMPT_MS` (default 300000; 1000 to 3600000): how long a spawn's first prompt waits for its session to be idle, and then again for its prompt box to take it («A spawn's first prompt»).
  - `FLEET_USAGE_CHECK_MS` (default 900000, which is 15 minutes; 3000 to 3600000, or `0`: never): how often the node reads each account's usage by itself («An account's usage»).
  - `FLEET_BROWSER`: the browser a session's `@playwright/mcp` runs (its `--browser`: `chrome`, `msedge`, `chromium`, `firefox`, `webkit`); unset, Playwright MCP's default (Chrome).
  - `FLEET_SESSION_BROWSER`: `off` turns off the browser every worker and the supervisor get by themselves (W-1, ADR-040); a session asked with a browser still has it. Unset, or anything else: every such session has one, from its next start.
  - No variable: `<FLEET_NODE_DATA>/presence.json`, the owner's own file of what to look out for on this computer (see «What a computer is used for»). Nothing in Fleet writes it.
  - Set by the node in the environment of a session granted vault secrets (see «Vault»), never read by Fleet: `FLEET_VAULT_URL` (the hub's `/api/vault/session` base, built by the node from `FLEET_HUB_URL`, so a session on another computer reaches the hub its node does) and `FLEET_VAULT_TOKEN` (that session's vault token).
- **Keeper** (`fleet-keeper hub` takes the hub's variables, `fleet-keeper node` the node's, and passes them on)
  - `FLEET_KEEPER_DATA` (default `~/.fleet/keeper`): `releases/<sha>/` and the state files (`hub.json`, `node-<name>.json`).
  - `FLEET_KEEPER_REPO` (default the checkout the keeper runs from): the git repository releases are built from.
  - `FLEET_KEEPER_WATCH_MS` (default 15000; 500 to 3600000): how long a new hub or node must stay healthy before its release is committed.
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
- **The cluster's commands** (`tools/k8s/`, ADR-015; never read by Fleet's code)
  - `FLEET_BACKUP_DIR` (default unset): the folder `prod backup` copies production's data to when it is given none, and `prod release` and `prod deploy` before they change production; a whole path, outside any git repository, and on Windows at most 215 letters long. Unset, those two say that they took no backup (`docs/standards/kubernetes.md`, «Back up and restore»).
  - `FLEET_PROD_ALLOWED` (default unset; never set by hand): a person's yes to changing production with `npm run k8s -- kubectl …` or `… helm …`, a random value that `prod allow` prints once they typed the namespace's name at a terminal. It holds in the shell that has it until 15 minutes after the last command it let through (after its start, when Ctrl-C ended it); the tool keeps its SHA-256 and that time in `~/.kube/fleet-prod-allowed/`. Without it those two only read production, no Secret of it (`docs/standards/kubernetes.md`, «By hand»).

### Node data dir

- `state.json`: node id, accounts, the last check of each one's usage (when, as whose login, how many failed in a row, and what it was told to wait for), resumable sessions with their launch extras, what the node's end would cut of their work, the last 50 usage limits each had gone on after and the conversations of Claude Code's it was in («The conversation a session is in»), without an open question and without the preview of a screen (written atomically, mode 0600: it holds a supervisor's API token and sessions' vault tokens). Unreadable: the node refuses to start and says so.
- `outbox.json` (mode 0600): the events the node could not send (the hub is down, or did not take this node in), written about 0.1 s after each; sent and deleted once a hub welcomes it, or by the next start (ADR-016).
- `node.lock`: `{pid, command, keeper?}` of the running daemon (`keeper`: the pid of the fleet-keeper running it). A second daemon on the same data dir exits with code 2 (`another fleet-node ... is already running`) and writes nothing; with code 3 when the daemon holding it was run by a keeper that is gone (no longer its parent, or without `ps` no longer alive: it is stopping). A lock whose pid is dead or runs another command is stale and taken over.
- `removing.json` (mode 0600): removed sessions' own worktrees not yet said (session, account, folder, branch, its last commit, and `phase`: `deciding`, written as the session is removed, before anything of it is read; `decided`, before the forget is answered `removing`; then `removing` once anything of it is deleted); each dropped once its `session.worktree` is sent or written down in `outbox.json`, and said and dropped at the next start when a stop or a kill cut one short («A session's own worktree»). Absent while none is under way.
- `procs.json` (mode 0600): per session, the processes its `claude` has started (pid and full command line), refreshed about 1.5 s after each state change and every 30 s. Used only after a crash (see "Stopping and cleanup").
- `accounts/<id>/` (each a `CLAUDE_CONFIG_DIR`), `sessions/<id>/` (settings, MCP config, and `marks.json`, mode 0600: the marks of the owner's messages of the last 7 days, older ones until the next such message comes, and what became of each, never their words, and since when one of them may be missing, «A message sent twice»; and `pictures/`, mode 0700 with files of 0600: the images the owner sent it, «Images with a message»), `scratch/<account>/{login,probe,reader}/`.
- `browser-profiles/<name>/`: a session browser's persistent profile (ADR-010); kept when sessions end, as sensitive as a password.
- `presence.json`: the owner's own, only read («What a computer is used for»).
- `pw/` (0700; not on Windows): the socket files the sessions' running browsers answer on (ADR-040, «Every session has one»).

## Auth (single user, P-1)

- **No password (ADR-013):** the hub runs only inside the owner's VPN; whoever reaches it is the owner. Never publish it beyond the VPN.
- **Browser:** `POST /api/login` (no body needed) sets the `fleet_session` cookie (HMAC-signed, HttpOnly, SameSite=Strict, 30 days). This makes the actor `human`. The page asks for it on its own when it has none or gets a 401; there is no login screen and no logout. The cookie, not the network, still makes a request the owner's.
- **A browser's request** (`/api/login`, any request with the cookie, any without a bearer token) gets 403 unless its `Host` is one the hub answers to (an IP address, `localhost`, `*.ts.net`, the public URL's host, `FLEET_HUB_ALLOWED_HOSTS`: against DNS rebinding), its `Origin`, when sent, matches `Host` (another port on the same computer is the same site to the cookie; http or https only, names compared in lower case without a trailing dot, ports equal with an unwritten Origin port taken as its scheme's default; a `Host` without a port matches only an `https` Origin without one, since that is `tailscale serve` and an http page on port 80 must not pass for it; a hub on plain port 80 is not supported), and a POST is `content-type: application/json` (no form). That 403 is `{error, refused: true}`. A request with a bearer token and no cookie is not checked.
- **Supervisor (MCP):** `Authorization: Bearer <FLEET_API_TOKEN>`. The actor is always `supervisor`; no header changes it. Her `fleet` MCP server also sends `x-fleet-mcp: states-only` (A-3): it says that server answers states only. It widens nothing: without it, the fleet's state the hub serves her counts as a read of outside text, and each `gate.shadow` audit says whether the write carried it («Provenance gate, shadow mode»).
- **Owner scripts (and e2e):** `Authorization: Bearer <FLEET_OWNER_TOKEN>`. The actor is `human`. This token is never given to a session.
- **Human-only endpoints:** grant changes, autoRotate changes, accepting suggestions, account creation, removal and login, answering a decision card. A supervisor bearer gets 403 on these.
- **Nodes:** connect to `/ws/node` with `Authorization: Bearer <FLEET_NODE_TOKEN>`. A wrong token gets 401 at upgrade.
- **A session granted vault secrets:** `Authorization: Bearer <its vault token>` on `GET /api/vault/session/:name` only; it reads the names granted to that session while it exists, nothing else (every other route: 401).
- **A sender of outside events:** the signature of its own request (Standard Webhooks, ADR-020), on `POST /api/webhooks/:origin` only. It makes the caller nobody: its event is kept, nothing else (every other route: 401), and no Fleet credential takes its place there. The check on a browser's request above applies to it too, so a sender calls the hub by a `Host` it answers to, with `content-type: application/json`.
- **Browser WebSocket** `/ws` requires the cookie and a `Host` the hub answers to, and an `Origin`, when sent (browsers always send one), matching it as above (otherwise 401).
- **The page** (every file the hub serves) is sent with `X-Frame-Options: DENY` and `Content-Security-Policy: script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`: never in a frame, and no script runs in it but the page's own files.

## REST API (hub)

All bodies are JSON. Errors are `{error: string}` with an HTTP status:
400 bad request or refused by the node; 401/403 auth; 404 no such session, account or node; 409 conflict with the
current state (no account with headroom, session still running, cap reached, human typing, session stopped during
a handoff); 503 node offline, disconnected mid-call or shutting down; 504 node did not answer in time; 500 a hub bug
(logged on the hub).

```
POST   /api/login {}                    -> {ok:true} + cookie       (no password: ADR-013; 403 for a browser request refused, see «Auth»)
GET    /api/me                          -> {actor}                  (401 if not logged in)
GET    /api/fleet                       -> FleetState {nodes, accounts, sessions, events(last 200), suggestions(pending or sending), domains: {id, name}[]}
GET    /api/resources                   -> {nodes: NodeResources[]}  (each online node's last reading: {nodeId, at, tookMs, node, sessions}; see «What sessions take»)
GET    /api/domains                     (human only) -> DomainsReport {file: path|null, domains: Domain[], warnings: string[]}  (what the hub took from
                                            the domains file, and what is not right about it now; see «Domains»)
DELETE /api/sessions/:id/domain         (human only) -> SessionInfo  (takes back the domain recorded for a worker: the file decides again; 409 not
                                            a worker; 503 a new release of the hub is taking over; audited `domain {from, to}`, both or neither written; see «Domains»)
GET    /api/workdirs?nodeId=&q=         -> {dirs: string[], items: WorkdirItem[]}  (git repos first, most recently touched first)
POST   /api/sessions/:id/trust {mark?}  (human only) -> {ok}  (mark: «An answer sent twice») answers a start's question whether to trust its folder with "Yes" (verified selection), read on its
                                            screen in that moment; 409, with nothing typed, when it is not asked, when another folder is asked about (`otherFolder`), and
                                            when a yes was given less than 5 s ago or is on its way: pressed twice, one goes in, and only that one is audited `trust` (the page's buttons stay off for 7 s after one)
POST   /api/sessions {nodeId, accountId?, cwd, name?, model?, permissionMode?, prompt?, autoRotate?, secrets?: name[], browser?: {profile: name|null, join?: session id}, worktree?: boolean, spawnId?: string}
                                         -> SessionInfo. With no accountId the hub picks the ready account on that node
                                            with the most headroom; 409 if there is none. spawnId: the page's own id for this start, which is done once
                                            however often it is sent («A start sent twice»; 409 with another body or when a session has it already, 400 not a text of 1 to 64 characters,
                                            403 for the supervisor). secrets: vault secrets the session
                                            may read (400 unknown; 409 a tampered one; 403 one kept for a plugin, and for the supervisor one whose agents flag is off);
                                            browser: its Playwright browser (403 for the supervisor a named profile the owner
                                            has not opened to agents, or one the hub has no record of on that node; 409 the
                                            profile is in use by a live session on that node); with `join` (and `profile: null`: 400 with a name) it gets none of
                                            its own and works in that session's browser (ADR-040, «Browser WebSocket `/ws`»: 404 no such session; 409 one on
                                            another node, one that ended, one without a browser, one that itself joined another's, or a node from before it;
                                            403 for the supervisor a browser whose profile the owner has not opened to agents, or an isolated one the owner has held since it opened: `browsing.touched`; for anyone but the owner also 403 a `join` into a session they may only observe (the supervisor's own excepted) or into a browser in which a session holds a vault secret closed to agents, 409 while the owner is at work in that session (in the supervisor's own their words to her are the order and do not count; hers is isolated as the hub starts her, so a hold of theirs closes it with `touched`, 403, until she is started again), 503 when secrets are held there and the vault is not open, or when the hub can no longer read what that session's node tells of it). worktree: true runs it in a new git
                                            worktree of the repository cwd is in («A session's own worktree»; 400 given and not a boolean (null is no), or the
                                            node cannot make one, with its reason: Fleet's words, and for the owner git's own line too, which the
                                            supervisor never reads (her refused try is audited `spawn` {failed, worktree: true} with it, and her token reads that record without it, `GET /api/audit`); 409 that node predates them, or its git cannot make
                                            one, with the node's reason: `NodeInfo.worktreesRefusal`). The supervisor: 429 past its
                                            budget, 503 (with a workers limit) while an online node has not reported (V-4, «Arbitration»);
                                            400 for a `name` that is not a letter, then letters, digits, `_`, `.` or `-`, at most 64
                                            (`NAME_BY_SUPERVISOR`: her status shows it as trusted, A-3, ADR-024; the owner's names are free);
                                            409 for a `prompt` that starts with `!`, also behind what is taken out on the way. Hers is typed only into a drawn prompt box («What of the supervisor's goes in»).
GET    /api/sessions/:id                -> SessionInfo
DELETE /api/sessions/:id                -> {ok:true}  (kill)
POST   /api/sessions/:id/start-again {mark?} (human only) -> SessionInfo  (mark: «An answer sent twice»; an ended worker, in its conversation on its account; what it had
                                            started is not brought back; 400 not a worker, or its computer refuses it (its account logged out, no room, its browser profile in use); 409 it runs already, or
                                            a task is at work in its folder: other workers there are no reason, as for a new session of the owner's; audited `start-again`, with
                                            `failed` when its computer refused it or did not answer)
POST   /api/sessions/:id/forget         -> {ok:true, worktree?: WorktreeFate}  (remove an exited session; audited `forget` with its worktree's folder and
                                            branch, and with `failed` when the node did not do it, as a kill is; one whose answer was lost (a timeout, a link lost)
                                            after the node's `session.removed` came went through: `{ok:true}`, audited without `failed`; worktree: for a session that had
                                            one, `removing` (git removes it after this answer) or `kept` with the reason (`removed`: its folder was already gone), «A session's own worktree»;
                                            409, and the node is not asked, while a task is active where that worktree or its repository lies in the task's
                                            folder or holds it, «Tasks»: the session stays, and Remove works once the task ends;
                                            400 `could not remove its files from its computer (EPERM)` where the system does not let one of them go, as while another
                                            program holds it: its files go first, so the session stays and can be removed again. Which folder it is in is in the node's own log alone)
POST   /api/sessions/:id/pictures {data: base64} (human only) -> {id, type, bytes}  (one image for a worker, at most 10 MiB: PNG, JPEG, WebP or GIF by its bytes, or 415; 413 a larger one; 409 no worker, or `the Fleet on that computer is too old to take images: …`; 502 its computer got no further with it; 503 as many wait for that computer as may, or it is away; 504 it is away and this hub started less than 20 s ago: to be sent again. Audited `picture {type, bytes}`: «Images with a message»)
POST   /api/sessions/:id/prompt {text} | {words, mark, age?} | {pictures: id[], mark, caption?, age?}  -> {accepted:boolean, queued?:true, cut?:true, reason?:string, mark?} | 202 {suggestion} (supervisor without the drive grant)  (`queued`: not to be sent again: typed while Claude works, which reads it when it is done, or a question opened before its Enter, which then waits for the answer, as the Enter of the supervisor's words does where its box shows them in shell mode, until they are cleared there (the event `session.submit.undelivered {reason}` if it could never be pressed, if the box came back without the words, or if somebody typed into the box before it), or somebody typed behind the supervisor's words and sent both while Claude works; `cut`: to be sent again, as a handoff to another account took the claude that had it away («A handoff and prompts»); neither: typed, and nothing says Claude took it; `reason`: why Fleet pressed no further Enter: somebody typed into the box behind the supervisor's words, and nothing says that Claude has them, or, of anybody's words, an offer of Claude Code's own came over the box as they were pasted, and the box does not show them: the page puts the owner's back in its prompt box («Submitting a prompt»); absent from an older node. 409, and nothing is typed, while the session asks for a permission or a folder's trust, stands at a setup screen or has any other menu open, or a question whose options have no numbers («Submitting a prompt»): its Enter would answer that; or while its prompt box is in shell mode, where it would run as a command. Also 409, with nothing typed, when a note of Fleet's or another prompt of Fleet's is still on its way into the session once it waited the 10 s it waits for them, so the answer can come those 10 s later (the supervisor's waits for none: at once, and sent again it is judged again, a suggestion once the owner took her grant back), when keys came into its terminal while it waited («Submitting a prompt»), and while the session is handed to another account («A handoff and prompts»). The screen of a login that asks for its code takes it. The supervisor's: 409, with nothing typed, wherever the session shows no prompt box, a login and a start included, where words that are not hers stand in that box, and where it starts with `!`, before it can become a suggestion too («What of the supervisor's goes in»). Audited `prompt` with its first 2,000 characters; never the words sent to a login session (`{login:true}`) nor those sent at a gate (`{gate, reason, accepted}`): «Who sent a prompt». One refused with nothing typed after those checks (its computer refused it or never got it, or a note of Fleet's went in first) is audited too, with `refused` its reason in the place of the answer and `waitedMs` how long its sender waited, from its request on: the page that sent it may be gone by then; its 409 is then `{error, refusedEvent}`, the id of that record. With a `mark` it goes in once however often it is sent, and each time the answer is the first one's: «A message sent twice». The page sends every message of the owner's so, and again until it has the answer. `pictures`, the owner's alone (403), at most 10: «Images with a message»)
POST   /api/sessions/:id/keys {keys?: string[], data?: string} -> {ok:true}  (audited by the names of the keys; anything else typed is `[text]` or `[raw]`. The supervisor's: Esc alone always; at a permission any others are held to the read her answer's yes is, below (A-3); and everywhere what the session shows decides which go: 409, nothing typed, for the rest, and for a call sent beside another of hers («What of the supervisor's goes in»). One can take some seconds to answer, as it waits for what was typed before it to show. The owner's go as they are sent, at once)
POST   /api/sessions/:id/interrupt      -> {ok:true}
POST   /api/sessions/:id/answer {choice:number, asked?: {tool, summary, brief?, at?, always?}, mark?} -> {ok:true}  (mark: «An answer sent twice»; asked: the pendingPermission this answers, as the page showed it; 409 when
                                            the session asks something else by now, or nothing; audited with the question's `brief` in place of its `summary`, and its `always`, before it is
                                            typed; one its computer refused or never got is on record behind that as `answer.refused {answer, choice, refused}`: `answer` the id of that record, `refused` why.
                                            a question of Claude's own, whose options are its answers (`AskUserQuestion`, «A question of Claude's own»): 1 and 2 are refused with nothing typed, 3 is always Esc, sent as `session.interrupt` to a node whose hello has no `dismissesQuestions`.
                                            Of any other: choice 1: the menu's yes to this call alone; 2: its yes that also allows what comes after; 3: its no, or Esc where it has
                                            none: found by the options' words, never by their place, an option that a narrow screen broke over several lines read as one: an option starts only where the numbers stand, so what an option quotes (a folder's name, which
                                            whoever made it chose) is never read as one, whatever it looks like. With the top of the dialog out of the screen and more than one list on it, a yes is refused and a no is Esc. Also 409, with nothing typed, when the menu has no such yes, when
                                            the prompt box still stands 2 s later, when that question was answered less than 5 s ago, when the screen asks whether to trust a folder, and when it shows
                                            another question or does not tell which of several it shows. It can take 5 s: «A question can be asked anew». The supervisor's yes (any choice but 3), while the hub holds
                                            the question the session asks: 409, with nothing typed, unless a read that counts last served her this very one (its
                                            tool, words and `at`): her status tells that one waits, never its words (A-3, ADR-024). Her no is always taken; her
                                            yes to a question the hub holds no words of never is (409, A-23). Her yes is sent to the node with the question the hub judged
                                            it by, so the node refuses it if another took its place meanwhile. The reads: `GET /api/sessions/:id/asks`, and
                                            `GET /api/fleet` or `POST /api/sessions/:id/wait` without `x-fleet-mcp: states-only` (an MCP from before A-3: its
                                            status showed the question whole, but each of its tools that names a session makes that read to find it, so with one
                                            no yes of hers is refused as unread). Kept in the hub's memory (`packages/hub/src/api/shown.ts`): forgotten when a
                                            supervisor session starts fresh (`startup`, `clear`), resumes after a `clear` (also with a `startup` between them), or resumes when this hub never
                                            heard it start, once an answer was typed (or keys of hers with an Enter, a digit, shift-tab or Esc alone), once the
                                            session no longer asks it, when the session is removed, when the hub takes the port and when it restarts)
GET    /api/sessions/:id/asks           -> {asks: {tool, summary, brief?, at?, always?} | null}  (the question it asks, whole: `fleet_last_message`'s, fenced. Served
                                            to the supervisor, it is the one her yes may answer, by an answer or by keys, until another read serves her another)
GET    /api/sessions/:id/screen         -> {text}
POST   /api/sessions/:id/browser/hold {on:boolean}     (human only) -> {held}  (the owner takes the browser the session works in, or hands it back: «Browser WebSocket `/ws`»;
                                            400 `on` no boolean; 409 a session without a browser, or on a node from before it; audited `browser.hold` with `{on}` alone)
GET    /api/sessions/:id/browser        -> {open, url?, title?, text?, cut?, tabs?}  (what the tab in front of its browser holds, as text: `fleet_browser_look`'s, fenced. 409 as above;
                                            403 for the supervisor where that browser's profile is not open to agents, or it is an isolated one the owner has held since it opened; 503 for the supervisor where the hub cannot tell what became of
                                            that browser since it last read of it (its node has not reported since it last linked, or tells of that session, or of the one it joined, known to the hub from before or not, in a way the hub cannot read: its node is not asked); a read its node fails is answered in the hub's own
                                            fixed words under the status of that failure (400 a page that could not be read), never in the node's: those can quote the page; audited `browser.look` with the profile's name and the session it joined, never a word of the page)
GET    /api/sessions/:id/events?limit=  -> {events: FleetEvent[]}  (limit: a positive whole number, else the default, 100)
POST   /api/sessions/:id/wait {until:'idle'|'permission'|'change'|'exited', timeoutMs?} -> {session, timedOut}  (at most 10 min, default 60 s; 400 when `until` is none of the four or `timeoutMs` is not a number (or a string of digits) of 0 or more; ends early if the caller hangs up, and with timedOut when the session is removed (its node forgets it or no longer lists it) or when the hub stops or hands over to a new release: the waits open then; one asked while the hub stops is answered at once, timedOut unless its condition holds, and one asked on standby is sent on to the new hub, or waits as usual if the keeper routed it there («Releases»); `session` is the session as it is then, or, once removed, as it was when the wait began)
POST   /api/sessions/:id/handoff {accountId?, mark?}  -> SessionInfo (mark: «An answer sent twice»; same node; picks the best other account if omitted; 409 one already under way; the new account can ask again whether to trust the folder: «A handoff and trust»; the supervisor: 409 a session not known to be past that question on a node whose hello has no `guardsTrust`; 403 a session holding a vault secret closed to agents, or on a browser profile closed to agents, see «Vault»; one that had joined another's browser counts as on that browser's profile, and an ended one is judged as that start would be now too, 403, 409 or 503: «Every session has one»; 429 restarting an exited session past its budget, 503 (with a workers limit) while an online node has not reported, «Arbitration»)
POST   /api/sessions/:id/grant {grant:'observe'|'drive'}     (human only) -> SessionInfo
POST   /api/sessions/:id/auto-rotate {autoRotate:boolean}    (human only) -> SessionInfo
POST   /api/accounts {nodeId, name, adoptConfigDir?} (human only) -> AccountInfo (adoptConfigDir: use an existing, already logged-in CLAUDE_CONFIG_DIR such as ~/.claude; never deleted)
POST   /api/accounts/:id/login          (human only) -> SessionInfo (role 'login'; finish the login in its terminal)
POST   /api/accounts/:id/refresh        -> AccountInfo (re-runs `claude auth status`)
POST   /api/accounts/:id/probe          -> AccountInfo (runs the /usage probe)
DELETE /api/accounts/:id                (human only) -> {ok:true}  (409, and the node is not asked, while a task holds back the removal of one of its
                                            sessions' worktrees, as a forget is held back; 400 `could not remove its files from its computer (EPERM)`, and the
                                            account stays, until no file of its sessions is held)
GET    /api/suggestions                 -> {suggestions}
POST   /api/suggestions/:id/accept {mark?} (human only) -> {ok:true, accepted, queued?, cut?, reason?}  (mark: «An answer sent twice»; sends the text as a prompt, refused as one of the supervisor's is (409, still `pending`) while the session asks something, shows no prompt box or has words of somebody else's in it: they are her words («What of the supervisor's goes in»); the suggestion is `sending` meanwhile, then `accepted`; audited `suggestion.accept` at the claim, then its outcome: `suggestion.delivered` {accepted, queued?, cut?, reason?, withdrawn}, and a `reason` is said on the page that accepted it too, as its card is gone by then; a submit the node refused or never got puts it back to `pending` (`suggestion.undelivered`), one that may have arrived (timeout, link lost) counts as accepted (`suggestion.unknown` {withdrawn}); a task that ends meanwhile withdraws it for good (dismissed: `suggestion.withdrawn` if refused, `delivered` with `withdrawn: true` if it was typed anyway); a hub restart settles a `sending` one as accepted; 404 unless pending)
POST   /api/suggestions/:id/dismiss {mark?} (human only) -> {ok:true}  (mark: «An answer sent twice»; 404 unless pending)
GET    /api/audit?limit=                -> {events}  (events whose kind starts with "audit."; default limit 200. For the supervisor, here and in `GET /api/fleet`, a refused `audit.spawn`'s
                                            `failed` is only `the reason is on the owner's page`: it can be git's own line, or a folder git named)
GET    /api/release                     -> HubInfo {release, keeper, releasing, branch, supervisor, rollout, web, changes}  (web: the id of the UI build it serves, or null; changes: {subjects, total, dropped}, what the release it runs brought over the one before, or null when not known)
POST   /api/release {ref}               -> 202 {release, current}  (503 no keeper; 409 one under way, or for the supervisor the nodes still moving or the owner typing; 400 not a commit; 403 supervisor not allowed, or off the release branch; 504 the keeper did not answer within 270 s, past its slowest answer of 248)
POST   /api/release/supervisor {allow:boolean} (human only) -> HubInfo  (the owner's switch: may the supervisor release; off by default)
GET    /api/lysica                      -> {name, look, chosen: string|null, session: SessionInfo|null, driveAll, gemini: boolean, voice, keeper: {enabled, state: 'awake'|'waking'|'waiting'|'asleep', reason, lastError, nextTryAt}, asleep, retired: [session id], allReported, budget: {workers, startsLastHour, studioLastDay: {used, cap: number|null}}, lastReply: {id, at, text}|null, endedWork: {id, at, text, tasks: [task id]}[]}  (lastReply: her current session's newest answer in words, from the database; endedWork: what she said to each note that work of hers ended, while the owner has not seen it: «Tasks»)
POST   /api/lysica (human only) {fresh?} -> SessionInfo (the live one, or the keeper tries now: wakes her if asleep, skips its back-off; fresh: true retires her sessions and starts a new conversation) | 409 {error: why she cannot wake}
POST   /api/lysica/sleep (human only) -> keeper status (the owner's off switch: she stops and stays down until POST /api/lysica)
POST   /api/lysica/drive {drive:boolean} (human only) -> {driveAll}
POST   /api/lysica/writing (human only) -> {ok: true}  (the owner writes or speaks to her on a page now: for 10 s Fleet's note about outside events waits, and nothing else does; not audited; «Outside events»)
POST   /api/lysica/images {prompt, aspectRatio?, size?, refs?: id[]} -> Picture  (Gemini paints; refs are picture ids)
POST   /api/lysica/images/:id/edit {change, refs?} -> Picture  (one change to picture :id)
POST   /api/lysica/look {ids: id[], question}      -> {text}
POST   /api/lysica/ask {question, search?}         -> {text, sources: {title, url}[]}  (grounded in Google Search unless search:false)
POST   /api/lysica/media {mimeType, data(base64), name?} -> Picture  (an uploaded picture: png, jpeg, webp, gif)
GET    /api/lysica/media?limit=         -> {items: Picture[]}  (newest first; default limit 60, at most 200)
GET    /api/lysica/media/:id            -> the picture's bytes
POST   /api/lysica/speech {text}        (human only) -> audio/wav  (her voice, at most 1500 characters)
POST   /api/lysica/transcribe {mimeType, audio(base64)} (human only) -> {text}  (webm, ogg, mp4, mpeg or wav)
GET    /api/lysica/persona              -> PersonaInfo: {persona: {name?, identity?, style?, voice?}, builtIn: {name, identity, style, voice}, problem: string|null}  (the persona in force: what it sets itself, and the built-in persona it starts from)
GET    /api/lysica/personas             -> PersonasInfo: {chosen: string|null, inForce, personas: [{id, builtIn, base, look, name, identity, style, voice, own}], problem: string|null}  (the built-in personas first, then the owner's; chosen null: nobody chose yet)
POST   /api/lysica/personas/choose {id} (human only) -> PersonasInfo  (404: no persona has that id)
POST   /api/lysica/personas {persona: {base?, name?, identity?, style?, voice?}, choose?} (human only) -> PersonasInfo & {id}  (saves a new one of the owner's; its id comes from its name; choose: it commands now)
PUT    /api/lysica/personas/:id {persona} (human only) -> PersonasInfo  (saves one of the owner's again, whole; 400 for a built-in one, 404 for none)
DELETE /api/lysica/personas/:id (human only) -> PersonasInfo  (409 while it commands: choose another first; 400 for a built-in one; 404 for none)
  (every change: keys this release does not know stay in the file; a file that could not be used is first copied beside it as `<file>.unusable`; 400 names what does not fit and nothing changes; 500 when the file cannot be read or written, and nothing changes; 503 while a new release takes the hub over)
GET    /api/lysica/digest               -> {text}  (where things stand, from the hub's records, «Her working memory»; the supervisor's reading counts for the provenance gate, 503 when it could not be counted)
GET    /api/memory/search?q=&limit=&session=&only=facts|episodes|owner&since=&domain= -> {mode: 'hybrid'|'words'|'newest', hits: Hit[]}  (default limit 8, at most 25; without `q` the newest first; `owner`: only what the owner said to Lysica; `domain`: only what is kept from it and the facts marked general, 400 for an id the domains file does not have)
GET    /api/memory/facts?id=&kind=&subject=&closed=1&limit= -> {facts: Fact[]}  (default limit 100, at most 500; `id`: that one alone, also one that was replaced; 400 when it is not a number)
POST   /api/memory/facts {subject, text, kind?, replaces?, source?, quote?} -> {fact, replaced, existing, nearest?}  (`nearest`: to the supervisor alone; author from the credential, domain from the source: «Memory»; 404 for a session, task or workstream there is not; 403 for the supervisor's `general`)
PUT    /api/memory/facts/:id/general {general: boolean} -> {fact}  (owner only: true in every domain, or no longer)
POST   /api/memory/facts/:id/forget     -> {fact, also, stillKept}  (closed and erased; `also`: the ids of the older versions erased with it; `stillKept`: `{id, author, integrity, closed}` of what is left of it, never its words: «Memory»)
GET    /api/memory/stats                -> {enabled, episodes?, facts?, vectors?, pending?, embedder?, meaning?}
POST   /api/tasks {objective, output, nodeId, cwd, done, key?, accountId?, model?, deadlineMinutes?, maxAttempts?} -> {task: TaskInfo, existing}  (the supervisor: 429 past its budget, 503 (with a workers limit) while an online node has not reported, «Arbitration»)
GET    /api/tasks?active=1&unseen=1&limit= -> {tasks: TaskInfo[]}  (newest first; default limit 50, at most 200; unseen: those whose end the owner has yet to see, «Tasks»; with active both, and those that go on come first, so the limit leaves none of them out for one that ended; each with its `domain`, `default` for none, «Tasks»)
GET    /api/tasks/:id                   -> TaskInfo  (with its `domain`, as in the list)
POST   /api/tasks/:id/cancel            -> TaskInfo  (its worker is stopped within 30 s, or left running: «Tasks»)
POST   /api/tasks/:id/confirm {ok, mark?} (human only) -> TaskInfo  (the owner's word on a task whose check is the owner; mark: «An answer sent twice»)
GET    /api/cards                       -> {cards: DecisionCard[]}  (every card kept, the newest first: those that wait, and how the others ended and
                                            whether their asker heard; see «Decision cards»)
GET    /api/cards/:id                   -> DecisionCard  (404 none; Lysica's `fleet_card`; to the supervisor's token with `forYou`: whether it
                                            is a card of hers, or was asked for the session that is Lysica now, by its id)
POST   /api/cards {what, why, options, recommend, undo, until?, outside?, workstreams?, sessionId?} -> DecisionCard  (asks the owner; the owner's credential with
                                            `sessionId` for that worker or supervisor, which is told the answer (404 no such session, 400 a login
                                            or probe session, 409 it has ended); 400 with all that is missing or wrong at once; 403 `money`; of `workstreams`, 404 one is not there, 409 one is closed, and 409 a card
                                            about one waits already, each such card named with what it is about; 429
                                            five wait from that asker, or twenty in all; 503 on standby; audited `card.create`.
                                            The supervisor's token (Lysica's `fleet_card_ask`) makes a card of her own, and gets it with `already: true`
                                            where she asks that question already, and `differs`, the names of the fields that are not as in this request; 403 with a `sessionId`; 409 no session of hers runs.
                                            Hers may name the `act` it asks leave for, and with it the `rule` she drafts («Standing rules»): then the answer is
                                            `DoneUnderRule` where a rule of the owner's covers it, and there is no card, or the card with `rule` and `uncovered`; 400 for
                                            an act or a rule that is none, or from the owner's credential; 404 no such worker; 409 it has
                                            ended, or a rule is ending it already)
POST   /api/cards/:id/answer {option}   (human only) -> DecisionCard  (the first answer counts and the same one again changes nothing; 400 no
                                            such option; 404 no such card; 409 answered otherwise, taken back or over; 503 on standby; audited
                                            `card.answer` {option, label})
POST   /api/cards/:id/rule {grant, words?, mark?} (human only) -> Rules  (mark: «An answer sent twice»; `grant: true` with the very words offered, or `false`: not now; 409 none is offered on
                                            this card, or it reads otherwise now; 400 no `grant`; 503 on standby; audited `rule.grant` or `rule.decline`)
GET    /api/idle?brief=1                -> IdleList {standing, held?, notes, workers: StandingWorker[], preferences}  (Lysica's `fleet_idle`, «Workers that stand still»; counted as she reads it; with `brief` only how many, why none is told of now and the notes of the last hour and day)
POST   /api/idle/:id/leave {hours, reason} -> {session, until}  (`fleet_idle_leave`: 1 to 24 hours; reason `owner-goes-on`, `waits-for-other-work` or `still-running`; 400 for others; 404 no such session; 409 it does not stand still; 503 on standby; audited `idle.leave`)
GET    /api/idle/page                   (human only) -> WorkersPage {on, notes, preferences, offers, noMemory?}  (what her page shows)
PUT    /api/idle/switch {on}            (human only) -> WorkersPage  (whether she is told at all; audited `idle.switch`)
POST   /api/idle/preferences {text, replaces?} (human only) -> WorkersPage  (counts at once; at most 200 characters and 20 that stand; audited `preference.keep` {fact, replaces?: the id of the one that went})
POST   /api/idle/preferences/:id/take-back (human only) -> WorkersPage  (404 none that counts; audited `preference.take-back`)
POST   /api/idle/offers/:id {count: boolean, text, instead?} (human only) -> WorkersPage  (the owner's tap on one that waits: `true` it counts from now on, `false` not now; `text` and `instead` are the words they read of it and of the one it would take the place of: 409 where either reads otherwise now; 404 no such; audited `preference.confirm` {offer, fact, replaces?} or `preference.decline` {offer})
GET    /api/rules                       -> Rules {rules: StandingRule[], offers: RuleOffer[]}  (Lysica's `fleet_rules`, without the words)
POST   /api/rules/:id/take-back {mark?} -> {rule, takenBack: true, underWay}  (mark, the owner's alone: «An answer sent twice»; owner or supervisor; again it changes nothing; 404 no such rule; audited `rule.take-back`)
GET    /api/workstreams?closed=1&limit= -> {workstreams: Workstream[], total}  (open ones, or with closed=1 those that ended; the latest touched first; default limit 50, at most 200; total counts them all)
POST   /api/workstreams {objective, done, domain?, parent?, waits?, todo?} -> Workstream  (todo: `owner` or `lysica`, it is a to-do and who does it; 400 for one with a day that is over; domain: the id of one of the owner's; null, an empty one or `default` for none; 400 for another; without a domains file any label; waits.on: `source:<id>`, a source of outside events set up here (400 for another form, 404 for one that is not there, with those that are); 404 no such parent; 409 it is closed, or 100 are open already; 429 past 60 opened in a day)
GET    /api/workstreams/:id?limit=      -> {workstream, entries: WorkstreamEntry[], total}  (the latest entries, oldest first; default limit 50, at most 1,000)
POST   /api/workstreams/:id {next?, waits?, parent?, domain?, todo?} -> Workstream  (null clears; a new next replaces waits too, but the day of a to-do; waits.on: as above; todo: as above, null makes it a workstream; 400 for a to-do given, or handed over with, a day that is over; domain: as above, or the one it has, and without a domains file that one alone; 409 closed, the parent would form a loop, or, for next, waits and another domain, 1,000 entries already)
POST   /api/workstreams/:id/entries {kind, text, task?, outside?} -> {entry}  (409 closed, or 1,000 entries already)
POST   /api/workstreams/:id/close {lesson} -> Workstream  (400 without what was learned; 409 closed, or naming the open ones under it)
POST   /api/workstreams/:id/reopen      -> Workstream  (409 open, its parent is closed, 100 are open already, or 1,000 entries already)
GET    /api/vault                       (human only) -> {key: 'keychain'|'file', secrets: VaultEntry[]}  (names and notes, never values;
                                            `tampered: true` on a row that does not open with the flag the file shows)
PUT    /api/vault/:name {value, note?, agents?} (human only) -> VaultEntry  (adds or replaces; a flag not given keeps the sealed one; 400 a bad name, one kept for a plugin (`plugin.…`, `plugin-key.…`: changed in Plugins), an empty value, or a Claude credential)
POST   /api/vault/:name/reveal (human only) -> {value}  (404 none; Cache-Control: no-store)
DELETE /api/vault/:name                 (human only) -> {ok:true}  (404 none)
GET    /api/vault/agent                 -> {secrets: VaultEntry[]}  (the supervisor only, else 403: those with agents:true, not tampered)
GET    /api/vault/agent/:name           -> {value}  (the supervisor only, else 403; 403 its agents flag is off; 404 none)
GET    /api/vault/session/:name         -> {value}; with ?raw, the bare value as text/plain  (a session's vault token
                                            only: 401 a token of no live session; 503 its node has not reported in, or lists it unreadably; 403 not granted; 404 none)
GET    /api/vault/profiles              -> {profiles: {nodeId, name, inUse: session id|null, agents}[]}  (browser profiles
                                            on record or that sessions have used; agents false without a record)
POST   /api/vault/profiles/:nodeId/:name {agents: boolean} (human only) -> {nodeId, name, agents}  (opens a browser
                                            profile to agents or closes it, recording it if new; 400 a bad name or body; 404 no such node)
GET    /api/state                       (human only) -> {values: {[key]: JSON}}  (what the page keeps on the hub, ADR-016)
PUT    /api/state/:key {value}          (human only) -> {ok:true}  (400 a bad key, no value, or one over 16 KiB; 409 at 200 keys; not audited: the page's own memory. `lysica.seen`, the newest reply of hers the owner saw, only moves forward and not past the newest event: a lower number changes nothing, one that is no whole number from 0 is a 400)
DELETE /api/state/:key                  (human only) -> {ok:true}
GET    /api/measure                     (human only) -> {week: MeasuredWeek, before: MeasuredWeek}  (this week and last: {from, seconds, pages: {[page]: seconds}, asked, answered, acts, uncarded}; see «The owner's week»)
POST   /api/measure {zone, looked: {page, from, to}[]} (human only) -> {ok:true}  (what a page was looked at, in ms since 1970, and the owner's time zone; at most 1,000 stretches of at most an hour; the same again changes nothing; 400 otherwise; not audited)
GET    /api/observe?days=&until=        -> Counted {today, since, days: {day, calls, failures, tools}[]}  (what failed, what was refused and the supervisor's tools, in numbers by day,
                                            the newest first: `days` 1 to 90, default 7, up to the day `until`, default today; 400 otherwise; see «What fails, in numbers»)
GET    /api/observe/health?days=&until= -> FleetHealth {today, since, now: {nodeId, online, since, answersMs}[], days: {day, toPage, computers, sessions}[]}  (how the computers are now, how
                                            often each dropped out, and how long typed keys took, by day; `days` and `until` as above; up to 2 s, while each linked computer is asked for an answer; see «How the computers hold up»)
GET    /api/connections?domain=         -> ConnectionList {connections, noDomain, left}  (the owner's accounts outside Fleet, whatever keeps each, all of them
                                            or one domain's; `default`: those in none; see «Connections»; 400 no such domain in the file)
POST   /api/connections {title, kind, purpose, nodeId, profile, domain?} (human only) -> {id}  (an account used in a browser; 400 a text
                                            missing, too long, with a character Lysica is never shown or shaped like a secret, no such kind or domain, or a bad profile name; 404 no such computer; 409
                                            that browser has an account of another domain, or 40 already; 503 on standby; without `domain`, that of the accounts in that browser)
POST   /api/connections/:id {title?, kind?, domain?, purpose?} (human only) -> {ok:true}  (of an account in a browser: only what is sent changes; a new
                                            domain, or null for none, takes the other accounts in that browser along; 400 as above; 404 none; 503 on standby)
DELETE /api/connections/:id             (human only) -> {ok:true}  (any account, whatever keeps it; 404 none; 503 on standby, or not found while some
                                            accounts cannot be listed)
GET    /api/plugins                     (human only) -> {plugins: PluginState[], problem?}  (every plugin with its connections and cards, never a
                                            secret; without plugins the list is empty and problem says why)
GET    /api/plugins/tools               -> {tools: PluginTool[]}  (what Lysica can call now: the tools of the plugins with a connection that is on and set up)
POST   /api/plugins/tools/:tool {input?} -> {result: string}  (404 no such tool; 400 the input does not fit; 409 nothing connected there, or no
                                            running connection of that name; 429 her summaries of the day are used up; 502 it failed)
POST   /api/plugins/connections {plugin, title?, values?, domain?, purpose?} (human only) -> {id}  (connects an account; 400 a value that does not fit the plugin's
                                            form, values that do not fit together, one the vault refuses, no such domain in the file, a purpose that is too long or has a character Lysica is never shown, or a title or a purpose shaped like a secret; 404 no such plugin; 409 a plugin with one connection that is always there, or 40 already)
POST   /api/plugins/connections/:id {title?, enabled?, words?: 'kept'|'summary'|'lysica', values?, domain?, purpose?} (human only) -> {ok:true}  (only what is sent
                                            changes; an empty secret keeps the one that is set; null takes the domain or the purpose away; enabled or values start it again; 400 as above; 404 none)
DELETE /api/plugins/connections/:id     (human only) -> {ok:true}  (404 none; 409 one that is always there)
POST   /api/plugins/connections/:id/again (human only) -> {ok:true}  (starts it again, so it reads within 3 s whatever it was waiting for; 404 none)
POST   /api/plugins/connections/:id/login {page} (human only) -> {url: string|null}  (the provider's login page, null when it has none; page: the
                                            address Fleet is open at; 400 one this request was not sent to; 404 none; 409 a page neither https nor on this computer)
POST   /api/plugins/login {state, code} (human only) -> {id}  (finishes that login, once; 409 none is waiting for it; 502 the provider refused)
POST   /api/plugins/act/:plugin {card, action, instance?, item?, at?, mark?} (human only) -> {message?, undo?}  (mark: «An answer sent twice»; a button of a card, or of one of its items;
                                            undo: a name that takes it back, for a minute; 404 no such plugin; 409 the card no longer offers it, or its connection cannot do it
                                            now; 501 the plugin draws it and has nothing behind it; 502 it failed)
POST   /api/plugins/undo/:name {mark?}  (human only) -> {ok:true}  (mark: «An answer sent twice»; takes back what that press did, once; 409 it is too late; 502 it failed)
PUT    /api/plugins/zone {zone}         (human only) -> {ok:true}  (the owner's time zone, an IANA name, which the page sends when it opens; 400 no
                                            such zone; not audited)
                                            (503: every plugin route but the first two when the hub runs without plugins; every route about a
                                            connection, a tool and act while the vault is closed; and, but for the first and zone, every one of them while this hub does not
                                            run the connections yet, or no longer: her MCP server then keeps the tools it has)
GET    /api/datastores                  (human only) -> {mongo: {configured, ok, version?, error?}, postgres: {configured, ok, version?, vector?, error?}}
                                            (see «Datastores»; never a URL, user or password)
GET    /api/events?state=&source=&limit=  -> OutsideEventList {waiting, sources, events}  (those that wait, oldest first, or another `state`, latest decided
                                            first; without payloads; at most 50, and limit=0 for the count alone; 400 no such state; one that waits with `workstreams`, the open
                                            ones that wait for its source)
GET    /api/events/:id                  -> WholeOutsideEvent  (with its payload, and `workstreams` as above; 404 none)
POST   /api/events/:id/triage {outcome, ref?} -> TriagedEvent {id, source, state, decided}  (400 no such outcome, attached, started or carded
                                            without a ref, or attached to no workstream; 404 no such event or workstream; 409 Lysica
                                            on one the owner decided, or attached to a closed workstream or one with 1,000 entries; attached, it is written on
                                            that timeline, once, audited `workstream.entry` too; 503 on standby)
POST   /api/webhooks/:origin            (a sender's signature only) -> {ok:true}  (see «Outside events»; 401 not accepted, 413 past 64 KiB, 400 not a
                                            JSON object, 429 too many wait, with Retry-After, 503 on standby)
```

### A start sent twice
A browser sends a request again by itself when its line is cut before any answer, and a page that got none cannot tell whether
its session runs. So the page gives each start a random id of its own, `spawnId` in `POST /api/sessions`:
- **At most one session starts for an id.** The same request sent again while the first is under way waits for the same answer.
  Later it gets the session as it is by then, or the first one's refusal, status and words, though it might go through by now. A
  computer lost over a start (503, 504) may still begin it: sent again, that answer stands until the session turns up. With
  another body the id is refused, 409, and so is one that a session has though the hub remembers no start by it.
- **The session carries it** (`SessionInfo.spawnId`, for its life): by that alone the page knows a session it asked for, whenever it appears.
- **Kept for 30 days**, through `db.state('sessions.starts')` (ADR-016): a hash of the body, never its words, when it came, and how it
  ended if not with a session. It is written before anything is started, so it holds through a restart and a release: a hub that
  finds an id with no end waits up to 10 s for the hub before it, then answers 504. So it does for a session removed since, and
  for a refusal that a full disk kept it from writing down (the first request had that refusal all the same).
- A hub of an older release takes no notice of it. The supervisor may not give one (403): her starts carry the hub's own, by which
  her budget knows them («Arbitration»). A request without one is a start each time it comes.
- A message to a session has such an id too, its `mark`; what is kept of that one, how long, and what it is told is its own («A message sent twice»). So has an answer (below).

### An answer sent twice
By the time a browser sends an answer again by itself, what it answered is over: the hub would refuse it, and the page say that an answer that counted did not go through, or it would
move a session on to a third account. So the page gives each answer a random id of its own, `mark`, in `POST /api/sessions/:id/answer`, `…/trust`, `…/handoff`, `…/start-again`, `/api/tasks/:id/confirm`,
`/api/cards/:id/rule` (a rule granted, or «Not now»), `/api/rules/:id/take-back`, `/api/suggestions/:id/accept` and `…/dismiss`, `/api/plugins/act/:plugin` and `/api/plugins/undo/:name` (`packages/hub/src/api/answers.ts`):
- **It is given once**, and audited once. The same request sent again while the first is under way waits for the same reply. Later it gets that it counted (of a move or a start again the session, of a task the task, of a rule
  the rules, as they are by then: a rule that Lysica took back in between is granted no second time; of a plugin's button and an accepted suggestion the very reply of the first, with the name its undo goes by, from the hub that gave it and among its last 50 answers, else that it counted and no more), or the first one's refusal, status and words, though it might count by now. With another body, or on another route, the mark is refused, 409.
- **Kept for 7 days**, through `db.state('answers.marks')` (ADR-016): a hash of what was sent, never its words, when it came, and how it ended. It is written before anything is done: where it cannot be, 507, and nothing is done. A
  hub that finds a mark with no end waits up to 10 s for the hub before it, then answers 504 (`what became of this is not known: look at how it stands before you do it again`), which the page takes as no reply: it looks whether it is still asked, of a start again whether the worker is still ended, of a rule taken back whether it still stands, and of a yes to a rule whether one in those words stands. Of a move chosen in a session's own settings, where
  nothing was asked, it shows those words, as it does of a suggestion and of a button of a plugin's card (under «Your answer may not have arrived»). So the hub does where a full disk kept the end from being written down.
- A hub that serves no more, or not yet, refuses a rule granted, declined or taken back (503 `another hub serves now: ask again`), and a button of a plugin's card and its undo (503 `the hub is taking over: try again in a few seconds`), before the mark is written down, so the hub that serves answers the same request itself: a rule and a button count there, an undo does not (409 `it is too late to undo that`). Only the hub that gave an undo its name can do it, and that one can again if a rollback has it serve within the minute.
- A hub of an older release takes no notice of it. The supervisor gives none (403), and an answer without one is given each time it comes. A decision card's needs none: the same one again changes nothing.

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
  while its session's node has not reported in since the hub started or the link last dropped, or lists the session in a way
  the hub cannot read («Node <-> hub» 10).
- A session browser: the node adds `playwright` to the session's MCP config (`@playwright/mcp`, `--user-data-dir
  <data>/browser-profiles/<key>` (the key: the name case-folded, a trailing dot dropped, `profileKey` in
  `@fleet/protocol`, so `Work` and `work` are one folder and one record; a folder made under the name before, on a
  case-sensitive file system, moves to its key at its next use in any case (the one named as asked, else the only one
  whose key matches; with several none moves) unless something is at the key; a case-variant folder left is named in the
  node log; something at the key that is no folder, such as a link to nothing, refuses the start by name) or `--isolated --headless` (no window), plus `--browser $FLEET_BROWSER` when set) and, for a browser the session
  was started with by request (a profile, an isolated one asked for, another session's), allows `mcp__playwright`. The browser is the session's child: stopping the session ends it.
- **Every session has one** (W-1, ADR-040; `packages/node/src/browser/`): at each start a worker or the supervisor with no browser saved gets an isolated one (never a login, a usage check or a reader), unless the node runs with
  `FLEET_SESSION_BROWSER=off`; it is decided anew at each start and never saved, so a session from before has one at its next start, and `SessionInfo.browser` says `{profile: null}`. Its tools are not allowed ahead (no `--allowedTools mcp__playwright`): a browser is a way out to any site and in to the computer's own ports, so the first use
  is asked as the session's permission mode says, as any other tool's is, and shows as that session's question does. The page reaches the model as text
  (Playwright MCP's snapshot of its structure): no start asks for its vision tools. Each is started with `--bind fleet-<session id>` and, in the server's own `env`, `PWTEST_SERVER_REGISTRY=<data>/sessions/<id>/browser` (0700, emptied
  at each start), where Playwright writes a file once the browser runs, which is at the session's first browser tool, naming the pipe (Windows) or socket file it answers on. Elsewhere than on Windows the server's `env` also has `PWTEST_SOCKETS_DIR=<data>/pw` (0700, made by the node; a folder that is there and is not the node user's
  refuses a start that asked for a browser), so that the socket file lies in `<data>/pw/browser/` and never under a name anyone can guess in a shared temp folder; where the data dir is so long that a socket's path (103 bytes) would not fit, the folder is
  `<tmp>/fleet-pw-<8 hex of the data dir's hash>`, made and checked the same way. What a server writes by itself (the page as text after each step, its console's lines, a download, a screenshot without a path) goes where Playwright MCP puts it, `.playwright-mcp/` in the session's working folder with a `.gitignore` of `*`: the session reads it there without a question (where that folder cannot be written, Playwright MCP writes to `.playwright-mcp` in the system's temp folder). Fleet deletes none of it: a session's own worktree is kept for those files, as for any file git ignores («A session's own worktree», reason 5). A page names its downloads, so every session's settings hold `claudeMdExcludes` for that folder (`packages/claude/src/launch.ts`): no `CLAUDE.md` there is taken for the project's instructions. A browser nobody asked for that cannot be made ready (a folder that would not empty, a refused socket folder) does not stop the start: the session starts without it and reports `browser: null`; one that was asked for refuses the start. An isolated browser is started with `--idle-timeout 0` and closed by the node instead (`browser/idle.ts`): after an hour with no browser tool called in it by any session, no hold and no watcher; the next tool starts a new one.
- **The node beside it:** for each running session with a browser of its own the node looks into that folder every 2 s (nothing more while no browser runs), and attaches to the one bound to the session's name with Playwright's own
  client, the copy `@playwright/mcp` brings; only a named pipe (Windows) or a socket file inside the node's own folder for them (above) is taken from the file, never an address on a network or a socket elsewhere; a file there is read only if it is a plain file of at most
  64 kB (a pipe or a link is not opened). It follows the tabs: the one opened or moved last is **the tab in front**, except under the owner's hold (below).
  `SessionInfo.browsing` is `{site, held, touched?}` while the browser runs (`siteOf` of the tab in front, null for a blank tab; `touched: true` once the owner has held it, until its session ends or starts again, also where the node lost the browser and found it or another; sent when it changes) and null otherwise, for a
  session that joined it only while that session runs. While the hub watches (`view.sub`) the tab in front is pictured, 1280x800 at
  most, each picture a binary frame, at most one in 100 ms (of those between, the newest goes when the time is up); while more than 512 kB wait on the link none is sent and the newest is held back and tried again each 100 ms, so that a page that stands still is shown once there is room; one past `VIEW_FRAME_MAX` is never sent; `view.state` (address cut at 2048, title at 300, the count of tabs) is sent at
  `view.sub` (again for one repeated) and as it changes, a title that changes by itself at the next look. Nobody watching, nothing is pictured. When the link to the hub closes every watch is forgotten. A session's pictures are numbered (`seq`) upwards for as long as the node process lives, across tabs, watches, links and
  browsers that start again; when a browser closes its watchers are sent `view.state {open: false}` before any picture of a next one.
- **The owner's hold** (`browser.hold`): refused while no browser runs. While held, the tab in front is the one that was in front as the hold began, whatever another tab does (one that loads again by itself does not come in front): it changes only to a tab
  that tab's own page opened, or, when it closes, back to the tab whose page opened it, and `view.state` says which. Where it closed and no open tab opened it, or no tab was open as the hold began, the newest tab is shown and no `view.input` is obeyed but a `down`, which makes that tab the one held. `view.input` is obeyed in that tab (a place is a share of the page as its last picture measured it; ignored when not held; one
  on its way when the hold ended or the tab changed is dropped), each one keeping the hold. A key that Playwright has no name for (it knows a US keyboard) is typed as its character when it is one, and its release is nothing; a letter released in the other case than it went down in (`sameKey`) is released as it went down; a key
  still down when the hold ends, or the tab changes, is released. The hold ends when handed back, `VIEW_HOLD_IDLE_MS` (3 min) after the owner's last move, when the browser closes or its session ends. Meanwhile the session's own browser tools wait: a session with a browser has a second
  `PreToolUse` hook, `{matcher: '^mcp__playwright__.*', hooks: [{type: 'http', url: 'http://127.0.0.1:<port>/hold/<sid>', timeout: 210}]}`, which the node answers `{}` at once while nobody holds the browser, else when the hold ends;
  a call that waited 3 min under a hold that goes on is answered `permissionDecision: 'deny'` with the reason for the model (the owner uses the browser, call again shortly). The hook's limit is 30 s past that wait, because Claude Code
  lets a tool run whose hook was cut off at its limit (<https://code.claude.com/docs/en/hooks>, read 2026-12-26: an HTTP hook's default limit is 600 s; a timeout is a non-blocking error). A hold lost with the node (a restart) is gone.
- **The page as text** (`browser.look`): `{open: false}` while no browser runs; else the tab in front's address, title and the page's own `ariaSnapshot`, cut at 20,000 characters (`cut: true`), and the count of tabs. A page that cannot be read is an error in the node's
  own fixed words, never Playwright's, which can quote the page.
- **A session in another's browser** (`SpawnParams.browser = {profile: null, join: <session id>}`): refused in plain words unless that session is on the same node, runs, and has a browser of its own (not one it joined
  itself); a revive or a handoff of the joiner starts it all the same, with no browser until that session runs again (below). The joiner starts no browser and is refused the close tool of that one (its tabs it shares): its server is
  `@playwright/mcp --endpoint fleet-<that id> --shared-browser-context` (the server then refuses `browser_close`) with a folder of its own as `PWTEST_SERVER_REGISTRY` (`<data>/sessions/<joiner's id>/browser`, 0700, emptied at each start), never that session's: Playwright's lookup loads the code and
  connects to the address a file there names, so the node alone writes the one file in it (`packages/node/src/browser/join.ts`), with its own Playwright as the code and, of that session's own file, only the pipe or socket and the
  browser's kind, each as judged above; it writes it as that session's browser appears (at the joiner's start, else within 2 s), removes it as it goes, and clears anything else from the folder at each look. The server looks the
  browser up by its name at each tool call, so it works once that session opened a page, and again after that browser was closed and opened, with nothing started anew; before that a tool answers `connect ENOENT fleet-<id>`, and the joiner's charter has a paragraph that says whose browser it works in and to ask for a page to be opened there, and to work in a new tab where a page answers that it crashed (nothing is healed: the owner's view keeps the last picture of a dead page until a session acts). It reports
  `browser: {profile: <that browser's>, join}`, holds no profile, and its `browsing`, a watch, a hold (it waits too), `view.input` and `browser.look` are that browser's, each under the joiner's own id.
- Browser profiles on record: the hub's `browser_profiles` table (node, name compared case-folded with a trailing dot
  ignored, `agents`, created at, and `used`: 0 when the owner's switch made the row and no session had the profile since),
  a row made when a session first uses a profile, `agents` off. The supervisor may start
  a session with a named profile, or hand off (relaunch) one that has it, only when its row says `agents` (403
  otherwise, and for a name with no row); an isolated browser (`{profile: null}`) is always allowed, and never on record: the one every session gets by itself (ADR-040), Lysica's too, is no profile, has no chooser and holds nothing against another session. A session that joined another's browser
  (`SessionInfo.browser.join`) reports that browser's profile and holds none: the one it joined does (a second joiner, and a handoff of either, is not refused for a profile «in use»). Who started it into a named profile is on record as a chooser is,
  and it keeps its `join`. A relaunch of it (the supervisor's handoff, the hub's own rotation) is judged by the profile of the browser it works in as one of any session on that profile is, running or ended (the profile it reports, else the joined session's; none where the joined session is gone, its node having reported and no longer listing it, for then it starts with no browser; ADR-010 §7: 403, and a rotation is left with `rotation.unavailable`). Nothing else in that browser holds back one that runs: it is in it already and stays there. The supervisor starting an ended one again (a handoff) is judged again as its start would be now, where the session it joined has ended or reports no browser too (her grant there and the secrets held in that browser; not `touched`, which ended with that browser); 503 where the hub cannot read what that session's node tells of it now, known from before or not, or where that node has not reported since it last linked (a hub that just started, a link that broke); a report counts from the moment the hub has taken its list, before any session in it reacts. Where the session it joined has ended or is gone it starts with no browser until that one runs again (only a new start is refused a browser that is not there). The owner sets it on the Vault page, or on the
  Plugins page for one an account of theirs is in («Connections»): both by `POST /api/vault/profiles/:nodeId/:name`. The hub records who chose each session's profile at spawn (`browser_choices`:
  session, node, `human` or `supervisor`; dropped with the session, or once its node's inventory no longer lists it,
  never by a hub on standby). A spawn with a named profile carries `SpawnParams.spawnId`, a random id for that one
  spawn, the page's or else the hub's own; the node keeps it in the session's `SessionInfo.spawnId` (state.json too) for the session's life. The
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

### Domains (A-14, ADR-021)

- **What:** a domain is one of the owner's lives (a job, a side business, the home). The owner describes them in one JSON
  file, `FLEET_DOMAINS`; [`packages/hub/domains.example.json`](../packages/hub/domains.example.json) is one with made-up domains. Nothing in
  Fleet writes it and no request changes it. The hub reads it once, when it starts: a change takes effect at the next start.
  Putting it in place: [in the cluster](standards/kubernetes.md), [with Docker Compose](../deploy/docker/README.md).
- **The file:** `{"domains": [{id, name, folders?, accounts?, secrets?, tools?, channels?, quietDays?}]}`. `id`: lowercase letters,
  digits and `-`, starting with a letter, at most 32 long, never `default`; everything refers to a domain by it, so it
  stays when the `name` changes, and is never given to another life. `folders`: `{path, node?}`, a full path without `~`,
  `..` or `*` (on Windows `C:\code`, `C:/code` or `\\server\share`; a path that starts with `//` is refused; a folder on a
  mapped drive by its drive, `Z:\work`, when `FLEET_ROOTS` has it so), on the computer named `node` (its `FLEET_NODE_NAME`) or, without it, on every computer that has the path.
  `accounts`: names of Claude accounts. `secrets`: names of vault secrets. `tools` and `channels`: names, kept and not
  checked yet. A list left out is empty: what a domain does not list it does not have. Only a folder belongs to one domain.
  `quietDays`, 1 to 90: the domain's own patience (V-17), after how many whole days without a word one of its workstreams comes back to Lysica («Workstreams»);
  left out, after 3. **A hub of a release from before V-17 does not know this key and does not start with it:** write it once the release that reads it has stayed, and take it out before you go back to one from before.
- **Refused:** text that is not JSON (no comments, no trailing commas, UTF-8, a `\` inside quotes written `\\`), a key
  written twice or not listed above, two domains with one id, and one folder in two domains (also written in another case,
  or when only one of them names the computer). The hub says every problem on stderr as `<file>:<line>: <what>` (a mistake
  of JSON hides what comes after it), opens neither its port nor its database, and exits with code 2
  (`HUB_EXIT_REFUSED`; what its keeper does: «Releases»).
- **Warned of, never refused:** the name of a computer, an account or a secret that Fleet does not have; a secret whose name is
  kept for a plugin (`plugin.…`, `plugin-key.…`), which no session is ever given; a folder that a
  connected computer runs no session in (one with a root of that computer inside it is right: its sessions are below the root), or that has another path there (a link, a Windows short name such as
  `BAKERY~1`, or other capitals on a computer that reports Linux: the file names the real one); a folder written as no
  computer of Fleet writes one, connected or not (`/c/code` when all run Windows); a folder a computer is still looking for
  5 s after it was asked, such as one on a server that is off (it is asked about one at a time, those on a server last, and
  about no other until it answers); a computer so slow that the report's 30 s were up before it was asked about all of them;
  and each session whose recorded domain is not the one the file gives its folder now.
  `GET /api/domains` has them all as of now; the log has the computers and accounts when the hub starts to serve.
- **A session's domain** (`SessionInfo.domain`, an id): the hub's word, written over whatever a computer reports; no
  request can name one. It is the domain with the deepest folder around the session's, links followed. Letter case is
  ignored on a computer that reports Windows or macOS; on any other a session's folder has the spelling the disk lists, however
  it was asked for, also in a container that has it mounted from Windows or macOS. In no domain's folder it is `default`,
  which is in no list of domains; without a file every worker is there. Only a worker has one: Lysica works for every domain, and login and probe sessions for none.
- **It stays:** the first time its computer reports a session in a domain of the file, the hub records it (`session.domain
  {domain}`) and keeps it for as long as the session is listed, whatever the file says later: through a handoff, a revive, a
  restart of its computer or of the hub, and a release. One in `default` joins a domain when the file first lists its folder;
  while its computer is away that is shown and not recorded. A session keeps the id of a domain the file no longer has. A
  new session, a task's next worker included, follows the file.
- **The way back from a mistake in the file:** put the file right, start the hub again, and for each session that
  `GET /api/domains` names, `DELETE /api/sessions/:id/domain` (the owner's only): what was recorded goes, and the file
  decides as for a new session. The conversation goes on, with all it has read. Nobody names a domain by hand.
- **Shown:** `domains` and each session's `domain` in `GET /api/fleet` and `/ws`; to Lysica, in `fleet_status` and
  `fleet_list_sessions`, once there are domains. The page, once there are domains, says a worker's domain by its `name` on
  its card, its row in the list and its own panel: «No domain» for `default`, and the id itself for one `domains` does not
  have. Without domains it shows nothing of them. It does not show the warnings and the way back yet; the events
  `session.domain` and `audit.domain` have words there.
  **Not enforced yet:** a domain is a label until the walls (A-15).

### Connections (E-5, ADR-031)
- **What:** the owner's accounts outside Fleet as one list, `ConnectionInfo` in `packages/protocol/src/connections.ts`: `{id, title,
  kind, domain, purpose, reach}`, never a secret. `kind`: `mail`, `calendar`, `chat`, `code`, `files`, `bank`, `shop`, `utility` or `other`,
  a list that only grows. `domain`: the id of one of the owner's («Domains»), as the account's own record has it, or null.
  `purpose`: what it is for, in the owner's words, at most 160 characters; for a plugin's account without one, the plugin's summary.
- **`reach` says how Fleet gets there.** `by: plugin` («Plugins»): `plugin`, `health`, `words` (who may read the words in it) and `tools`, by
  the names Lysica calls. `by: browser`: `nodeId`, `node` (its name, null when the hub does not know it), `profile` (the browser profile
  that keeps the login), `agents` (the owner opened that profile to Lysica: «Vault») and `state`, the first that applies: `gone` (its computer is not in Fleet),
  `unused` (no session ever had that profile), `closed` (to her), `away` (its computer is offline), `busy` (a session has it) or `ready`. None says that
  anybody is logged in. A saved workflow (W-3) will be a third `by`: a reader that does not know one says «another way».
- **Who keeps what** (`packages/hub/src/connections/` lists over them and keeps nothing itself): a plugin's account is its connection, whose row
  has the `domain` and the `purpose`, with its secrets in the vault. One in a browser is a row of `db.state('connections.browser')` (`{id, title,
  kind, purpose, domain?, nodeId, profile, createdAt}`, at most 40); its login lies in the profile's folder on that computer, which Fleet never reads.
  A plugin that is always there (`board`) is nobody's account and is not listed.
- **A browser is one domain's:** whoever gets a profile is logged in to everything in it, so the accounts in one are all in the
  same domain, or all in none. One added beside others takes theirs, also when the file dropped it. The grant is the profile's switch,
  read where it is kept, and it opens all of them: the pages ask first, with the name of each, before they open one that has accounts
  or add an account to one that is open. The hub does not: whoever has the owner's cookie switches it with one call.
- **The domain of a browser is not enforced yet:** a domain is a label («Domains») until A-15 and W-7. Once a browser is open to her, a
  start of Lysica's with it in a folder of any domain is answered 200, with that domain in the answer. That she keeps an account's login
  to workers of its domain is an instruction in her tool's text, and nothing else holds her to it.
- **No secret in a name or a purpose:** the owner's routes refuse (400) a text that the memory would redact (`redact` in
  `packages/memory/src/text.ts`): the shapes of known keys, and `password: …` and its like. A password written with no such word is not seen.
- **The list:** `noDomain` counts the accounts in none of the file's domains, also when one domain was asked for; one whose domain the file dropped is
  among them, with the id it has. `left`: why some cannot be listed now, `vault-closed` or `plugins-off`. Then an id that is not found is a
  503, never «no such account».
- **Removing one:** a plugin's ends all Fleet has of it, as in «Plugins». One in a browser: its row goes, and, when no other account is in
  that profile, its switch is closed: Lysica can start, restart or move no session there. A session that has the profile then keeps it, logged in, until it is
  stopped, and does what it is asked; the page names it before the yes and after. With another account in it the profile stays as it
  was, this login in it too. The login stays on that computer until the owner signs out there.
- **Lysica finds one by what it is for:** `fleet_connections {domain?}` (`packages/mcp/src/connections.ts`) gives her the whole list, or one
  domain's, as states («Her tools»): a name or a purpose the guard withholds is null. The owner's routes refuse such a text as it is written, but for the name of
  a plugin's account, which may have been given before. For a browser she starts a session with that computer and profile, in a folder of the account's domain. Only the owner adds, changes or removes one.
- **Audited** by ids, kind and domain: `connection.add`, `connection.update` (`changed`: which of `title`, `kind`, `domain` and `purpose` are
  different now, left out when none is; `moved`: the accounts that went along), `connection.remove`, and
  `plugin.remove` or `vault.profile` for what a removal ends there. Never a name or a purpose.

### Arbitration

- If a human typed into a session in the last 10 s, or holds the browser it works in (`browsing.held` on it, on the session it joined or on one that joined it: ADR-040), supervisor writes to it return 409 `human is typing`. While that browser is held, a yes to a pending permission question of a `mcp__playwright__*` tool is refused for every actor (409 on `answer` and on `keys` that can answer; the node refuses it again, and one whose tool it knows from the screen alone too), a node update waits for the hold to end, a session that runs out is rotated only once it ends (if `autoRotate` is still on then), and a stop owed on a task's worker is asked for then. The owner's own keys in that session's terminal (`/ws`) are not held back. What xterm sends by itself over
  its terminal (focus, the mouse, its answers to the program's questions, of which the page sends almost none: «Browser WebSocket», Input) is no typing, here and wherever the owner's typing holds something back.
- Supervisor `prompt` on a session with grant `observe` creates a suggestion (202). Its `keys`, `interrupt`, `answer`, `kill` and `forget` return 403. The worker of a
  task it filed is Fleet's to stop when the task ends, its cancel included; its cancel of a task the owner filed stops that worker only where its
  `kill` would be allowed (A-24, «Tasks»; `packages/hub/src/rules/arbitration.ts` `cancelStops`).
- Supervisors cannot touch `login` or `probe` sessions.
- **A session's browser** (W-2, ADR-040; `packages/hub/src/rules/views.ts`): only the owner watches it and moves in it (the page socket `/ws` takes their cookie alone, and its
  `view.input` is passed on only while they hold the browser), and only the owner holds it (`POST /api/sessions/:id/browser/hold`: 403 for the supervisor). The supervisor reads what it shows
  (`GET /api/sessions/:id/browser`) and starts a session into it (`browser.join`) only where she could have been given that browser: an isolated one that the owner has not held since it opened
  (`browsing.touched`: they may have logged in there by hand), or a profile the owner opened to agents (403 otherwise; for a session that joined another's, the joined browser decides), and for `browser.join` only of a session she may act on (her own without a grant, and there the owner's prompt to her is not them at work; their hold closes it, isolated as it is, with `touched`: 403 until she is started again) in whose browser no session holds a secret closed to agents. The owner joins any. Her read is outside text: the provenance gate counts a conversation that called
  `fleet_browser_look` untrusted, as one that read a worker's screen.
- **What of the supervisor's goes in** (A-23, ADR-029; the table is `packages/protocol/src/hers.ts`): by what the session shows. The hub reads it with
  the state its node last told (`packages/hub/src/rules/asked.ts`), the node with its screen, in the same step as it types
  (`packages/node/src/session/hers.ts`). The rest is a 409 that says why, with nothing typed. The owner's keys are held to none of it.

  | It shows | Her keys | Her prompt |
  |---|---|---|
  | its prompt box, empty or with words of hers alone | text without a `!`, and named keys but up and down; Enter only as the last key, behind text of hers in the same call; a ctrl-c alone in its call | goes, unless it starts with `!`, also behind what is known to be taken out on the way: spaces, control characters and others that show nothing, control strings (U+0090, U+0098 and U+009D to U+009F, up to their end), and lines that end as an image's path does (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`). Its Enter waits until the box shows its words, 2 s at most, and is held where that is not the prompt box, as in shell mode; none is pressed once somebody typed a key into that box |
  | its prompt box with words in it that are not hers, such as half a sentence of the owner's | refused | refused |
  | its prompt box in shell mode («!» where its mark was) | refused | refused |
  | a permission | up or down, then at most one Enter or digit; only to the question a read showed her, its dialog on the screen | refused |
  | a login, the text style | up or down, then at most one Enter or digit; another 5 s later | refused |
  | whether to trust a folder or a repository (a start's question, or the one `/cd` or `/add-dir` opens) | refused | refused |
  | a start, an exited session, a menu, a question whose options have no numbers, or a screen Fleet cannot name | refused | refused |

  Words in the box are hers where they went, by her keys or her prompt, into an empty one or behind her own, and since then nobody else typed a key while that box was drawn (in shell mode too), nor anybody an Esc or a ctrl-c
  there (but an Esc of hers behind words of hers that show, in a session at rest, as «An offer of Claude Code's own over the prompt box» has it, with no prompt on its way in: it closes what a `/` opened; once a turn was stopped, or ended with a no, not before the next one has ended), which stop a turn and can bring words of the owner's back into it (a message that waited in Claude Code's queue; of ctrl-c not tried on a real one); any others are somebody else's, whoever's and since whenever: the owner's, those of a prompt of theirs or of Fleet's, words from before the node started.
  Up and down are no keys of hers at the box: she could neither send what they bring back nor take it away again. In an empty box whatever she types is hers.
  Grey text that begins with a letter, a digit or a quote, all of it drawn alike but the letter under a caret that Claude Code draws at its start, holds nothing back though Fleet does not know it for a hint of Claude Code's, with that caret or with none (with the terminal's own cursor shown there it is words, unless it is a hint Fleet knows), on one line or broken into
  lines that stand right under its first letter: a new hint would else stop all that is hers. Grey text that begins with a sign (`/compact`, `@src/a.ts`, `#…`, `[Image #1]`) is words, with a caret or none. So, with no caret drawn, as where the terminal lost focus, words that are typed, drawn all in one colour of their own and begin with a letter would
  pass for a hint: 2.1.353 draws what is typed in the terminal's own colour. A box still being drawn 2 s on, or whose words show later than 2 s after the last key, holds nothing back either.
  A question is one of trust by Claude Code's own words alone: not by a path, a call written out, or anything under the title of a permission Fleet knows: one of a tool with a
  dialog of its own, «Tool use», a skill's, «Read file», «Monitor» or «Network request outside of sandbox» (`packages/claude/src/classify.ts`). A permission under any other title is
  taken for one if the words in it, a worker's among them, speak of trust and of a folder or a repository: it gets no card, and is answered in its terminal.
  Esc alone goes everywhere, at once. Any other keys of hers wait until what was last typed there, by whoever (keys, a prompt's Enter, the Esc of an interrupt,
  an answer), had 2 s to show, one call at a time: a second one, or one beside a prompt on its way in, is refused at once, and hers are refused if the owner types while they
  wait. Keys she sent for a question (`asked`) go to that one alone. Hers are also a suggestion of hers that the owner accepts, a first prompt she gives
  a spawn, and what Fleet sends the worker of a task she filed: a suggestion stays `pending`, a retry waits with no attempt spent. Where the screen shows neither a
  prompt box nor anything else in this table that Fleet can name, or a box in shell mode, the refusal comes with the event `session.screen.unknown`, once a start.
- **Lysica drives every worker** (`POST /api/lysica/drive`, owner only, stored in the hub's `settings` table as
  `supervisor.driveAll`): while on, a supervisor acts on every `worker` session as if it had the drive grant. It never
  reaches a `supervisor`, `login` or `probe` session, and the owner typing still wins (409).
- **Provenance gate, shadow mode** (RFC 002 §2, `packages/hub/src/rules/supervisor-gate.ts`): before a supervisor write
  (`prompt`, `keys`, `interrupt`, `answer`, `kill`, `forget`, `handoff`, `spawn`, `memory.remember`,
  `memory.forget`, a plugin's tool that writes, by its name), the hub reads how far the supervisor's *conversation* can be trusted from its own hook events: from
  where Claude Code last started it fresh (`SessionStart` from `startup`, or from `clear` with no `resume` after it: a resume may be of
  the conversation from before a `/clear` (a `/resume` typed in her terminal, a `/clear` that was a background copy's, a node of an older release) and the hook does not say, so the gate reads on past it, and past a `startup` that began the `/clear`'s own conversation anew; a prompt or a compaction resets nothing), the lowest
  integrity of every prompt («Who sent a prompt», below; Fleet's own note on a release, any prompt that holds `[Fleet]` wherever it stands,
  counts as `untrusted`, whoever sent it) and of what every tool called since returns (from its `PreToolUse`, and its `PostToolUse` or `PostToolUseFailure`: one that fails
  has no `PostToolUse`, and she reads its output all the same; a worker's screen or reply (`fleet_read_screen`,
  `fleet_last_message`), memory search, web and Gemini search: `untrusted`; kept facts: the least trusted the hub served, recorded as a `memory.read`
  `{floor}` event on every running supervisor session when `GET /api/memory/facts` (or the answer to a fact she keeps: the
  one it replaced, the three nearest, «Memory») serves them, so forgetting a fact later changes nothing (the hub refuses to serve them to the supervisor, 503, or leaves the nearest out of an answer,
  while no running supervisor session but one the keeper replaced is on a computer that is online and has reported in, so a read is not served uncounted;
  its `error` says which: none of those runs (`…until <her name> runs again…`), or their computer is reconnecting;
  the digest counts the same way, as the least trusted words in it, never under `model`: «Her working memory»;
  the gaps that remain are in ADR-007 «The gate's known gaps»); fleet
  tools that only act, whose answers carry ids, states, usage numbers and reset times only (`fleet_spawn`, `fleet_handoff`,
  `fleet_probe_usage` included), and the status tools (`fleet_status`, `fleet_list_sessions`, `fleet_wait`), whose answers
  hold states, counts and identifiers only, a name or folder through one guard (A-3, ADR-024: `STATES_ONLY_TOOLS` and
  `asIdentifier` in `@fleet/protocol`, «Her tools»; they count by their names, so when `GET /api/fleet` or
  `POST /api/sessions/:id/wait`, whose answers hold workers' words, serves the supervisor without `x-fleet-mcp: states-only` (her
  MCP server from before A-3 sends none, and quoted those words), the hub records a `fleet.read.unfiltered` `{route, checkout?}` event (`checkout: true` where her computer runs Fleet from a checkout: no release, so only the owner updates her MCP) on every
  running supervisor session whose conversation does not count `untrusted` already, which counts `untrusted`: once a conversation; it never refuses, and a failure to record it fails the route; each question it serves her then is one a yes of hers may answer: `POST /api/sessions/:id/answer` in «REST API (hub)»), `board_pin` and `board_unpin`: nothing, and so Claude Code's own that write her own checklist (`TaskCreate`, `TaskUpdate`, `TodoWrite`); any
  other tool, a plugin's, another MCP server's or an unknown one: `untrusted`, `ToolSearch` and `WaitForMcpServers` included: they answer with other servers'
  definitions and errors, and her Fleet tools never need them, for they load with her conversation: «Spawning `claude`»). It reads the session's last 1,000
  events; a start out of sight is `untrusted`, and with several supervisor sessions the least trusted counts. While any running supervisor
  session's computer is offline or has not reported in, it is `untrusted`: that computer holds her hooks until it is back, while her tools
  reach the hub over HTTP. A session of hers the keeper replaced (`lysica.retired`, or superseded by a start and in `lysica.superseding`)
  counts only while its computer is online and has reported in, until the keeper has stopped it: once her computer was away long enough
  for the keeper to start her on another one, what she writes there is as trusted as her new conversation. If
  @fleet/harness's rule would hold the write (it holds one made from an `untrusted` conversation), the hub audits
  `gate.shadow` `{action, taint, would, why, mcp}` and the write still goes ahead (`mcp`: `states-only` when the request carried
  `x-fleet-mcp: states-only`, else null, an MCP server from before A-3 whose status still quoted workers: so which server wrote
  is on record, ADR-007 «Her MCP may be older than the hub») (memory writes are counted only once the store
  accepts them; a write its route refuses with nothing done, such as a yes of hers to a question no read served her or an
  answer to a question asked no longer, is no write and is not counted); a failure inside the gate is logged and
  changes nothing. `FLEET_SUPERVISOR_GATE=off` skips it. Enforcing is not built.
- **Who sent a prompt (A-17)**, `packages/hub/src/fleet/prompts.ts`: Claude Code's `UserPromptSubmit` hook gives a prompt's words and
  never its sender, and it also fires for a background agent's report, another session's message and a scheduled task
  (<https://code.claude.com/docs/en/hooks>). So the hub keeps what is sent to a supervisor session through `POST /api/sessions/:id/prompt` (the
  page's message box, her own page, the API), and what it types there itself, until it takes a prompt of those words, and puts `sentBy` on that prompt's event, whatever the node
  wrote there: `human` (the owner's credential), `supervisor` (hers, by the same route), `system` (the prompt after a rotation, a note of Fleet's
  by `session.note`) or `null`. To memory,
  the digest and the gate, `human` is `principal`, `system` is `model`, and the other two are `untrusted`: what she wrote herself (an accepted
  suggestion, which is `null`, too) and text from outside. Whoever sent it, a prompt that holds `[Fleet]` anywhere is `untrusted`: Fleet's own
  note on a release quotes commit subjects and what a failed build printed, and keys typed as it went in may stand before it or after it
  (then its words are more than were sent, and it is `null`).
  - **What is typed in her terminal has no sender** (`session.input`, the owner's keys included): keys say neither what they leave in her box nor
    which screen they answer, and the hub keeps none of them. Her conversation then counts as `untrusted` until its next fresh start (ADR-022, Consequences).
  - **The words count, not how Claude Code passes them on:** spaces, characters that print as nothing and the lines it puts around a long paste
    (`<pasted_content id="3f9a">`: four hexadecimal digits and nothing else) do not; several sent prompts taken as one (one per line) are the least
    trusted sender's; of the same words sent by two, the least trusted one's are taken first; one word more than was sent, in another tag too, makes it nobody's.
    The rule is one, `promptWords` and `promptMadeOf` of `@fleet/protocol` (`packages/protocol/src/prompts.ts`), and the page reads her prompts by it too: a
    message of the owner's waits in her conversation as «sending…» until a prompt she took is made of it, alone or with others, each
    taken once, the longest first, whoever the hub records sent it, of the prompts she took after it was sent. Each send is an entry of its own,
    the same words sent twice too (they may go in as one prompt, or each fail; a send that fails takes back only its own). A note of Fleet's
    takes none: a message whose words stand as whole lines of one (one line or several, one after another, as words) is shown read as Fleet's,
    «She read this inside a note of Fleet's, not as yours», for she did, and no later prompt is made of it (the hub took its words with the
    note); «Send as yours», or the same words typed again, sends it in its place (back if that send fails), and as the owner's that one goes
    in. Her node types no prompt beside a note (§ «A note of Fleet's»); a node
    before that, or a note whose wait ran out, can let them go in as one. A prompt the node cut (its first 2,000 characters) may end in
    the beginning of one, in a paste's mark too, and its last line is no whole line; the hub never reads one so, as it has `whole` (below).
  - **A long prompt:** the node records a prompt's first 2,000 characters (`prompt`), and of a supervisor's of 2,000 or more passes on the
    whole of it as `whole`, to a hub whose `welcome` says `digest: true` (an older one would record it), which uses it for this alone and
    does not record it (the session's `lastPrompt` carries it anyway). Its words are matched as a
    short one's. Without `whole` (an older node), or with one that does not begin with `prompt`, such a prompt is nobody's.
  - **What waits** is on the hub's file (state `prompts.sent`, the latest 20, each with all its words, one space between each; `audit.prompt` has
    their first 2,000 characters). It is deleted once she takes it, where the owner's words are given back to them with a `reason` («Submitting a prompt»), after 24 h, when a process of hers starts
    (`session.started`), and at a `/clear` (`/reset`, `/new`) up to that `/clear` (all of it after a `/clear` typed in her terminal).
    Both hubs of a release (ADR-006) change it, each in one step the other cannot come between (`FeatureState.update`, one SQLite
    transaction): a prompt she takes on the hub being replaced, while her computer is still linked to it, is the sender's there,
    and the hub that took over finds it taken.
  - **At a gate** (`state: gate`, a login screen, where the page tells the owner to paste the code), a prompt is typed and nothing of its words is
    kept (P-3): it never waits in `prompts.sent`, and `audit.prompt` is `{gate, reason, accepted}`, without `text`. That goes for every session.
  - **The owner's answer to a decision card** (V-8): a note that brings one is kept with it, and the event of the prompt that is that note alone has `ownerAnswer: {card, option}`
    beside `sentBy: system`; what a node writes under that name is dropped. It says whose answer it is, and lifts no integrity.
  - A worker's prompts are not told apart (`null`), so its session's page names no sender. Events from before this have no `sentBy`: after the update, too, her conversation counts
    as `untrusted` until its next fresh start.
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
  when its next place frees; the one on workers, that a worker counts until it has ended, and which ones Fleet does not stop when their task ends); with a workers limit, a start waits (503) until every online node has reported its
  sessions. Where each of its workers runs, and whether it was live, is recorded as its node reports it, so after a
  restart or a release of the hub, or while a node's link is down, its workers there still count as last recorded,
  until that node's inventory says what runs there now (one it lists and the hub cannot read runs, unless it says that it ended, «Node <-> hub» 10); a node away for two days (counted from when its link closed,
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
  kept), or, where that one cannot take her or may still be out of usage («An account's usage»), hands it off to the account with the most headroom; otherwise it starts a new one where she last lived (or
  the first online node), on the account with the most headroom, in the node's first root, `autoRotate` on, her charter
  (`packages/hub/src/lysica/persona.ts`) as `--append-system-prompt`, and the fleet MCP server. It waits (event
  `lysica.waiting` with the reason) for 20 s after the hub starts while a known node has not reported its sessions,
  for a node whose inventory has not arrived, while an online one lists a session that may be her and that the hub can neither read nor knows
  («Node <-> hub» 10; one that says it ended only when it is her current session, `lysica.current`, or when none is remembered; none once it is retired, as «Start her afresh» does), and 2 minutes for a computer that went offline with her on it (counted from the later of when it was last seen
  and when the hub started: a computer's saved last-seen time can predate a hub restart by days). A failed
  attempt (`lysica.wake.failed`) backs off 5 s doubling to 5 minutes, then the same session is tried again: **the keeper
  never gives up her conversation by itself.** Three starts inside a minute that Fleet did not ask to stop (the node's
  `session.exited` says `requested: false`) count as a failure; failures are forgotten once she has stayed up a minute.
  Only a node without `session.revive` makes it start her afresh (that session is retired). When her session exited and
  no account on her computer has headroom, she waits there (`lysica.waiting`); she starts on another computer only when
  hers has been offline for 2 minutes (a new conversation). **Only one conversation of hers continues:** a new one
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
- **Chat elements:** a fenced block in a reply of hers that is tagged `ui-<kind>` is drawn by the page as an element of her conversation: `verdict`, `callout`, `stats`, `meter`, `bars`, `steps`, `checklist`, `facts`, `compare`, `pros`, `timeline`, `workers`, `diff`, `sources`, `money`, `choices`. Its body is plain lines, cells parted by ` | ` (`\|` is a bar in a cell); which lines each kind takes is `packages/web/src/lysica/elements/parse.ts`, and the `fleet` MCP server teaches her the same ones as it connects (its `instructions`, `packages/mcp/src/showing.ts`, at most 2,048 characters: her charter is one command-line argument and has no room for them). The hub and her computer pass a reply on as the text it is and know nothing of them. A block with a line its kind does not take, of a kind the page does not know (an older page, a newer server) or cut off by the 4,000 characters of a reply is shown as the code or the text it is. Nothing in one becomes markup or loads an address; a link is http(s) and says its host; the page adds no figures up. Fences pair as CommonMark pairs them: one opens with three or more backticks or tildes after at most three spaces, whatever stands after them on that line (`c++`, `js title="a.js"`; after backticks nothing with a backtick in it), and ends at a line of the same mark alone, as many as began it or more, after at most three spaces (what may be an element ends only at such a line that begins with the mark: a line of a `diff`, a space and three backticks, is its own). A block is an element only where its fence is backticks that begin the line, `ui-<kind>` is all that stands after them and it is closed: inside a sentence, a quote, a list, tildes or a longer fence it is code, and what stood beside `ui-<kind>` on its line is shown with it. `choices` (at most 6, each at most 80 characters, none beginning with `!`, `/` or `#`, which Claude Code takes as a command, no word in one beginning with `@`, which attaches a file there, none with a character nobody sees and none holding a fence) are buttons only as the last block of her newest answer in her conversation, where that answer was not cut off and holds no code block, no quote (in a list neither, after `•` neither), no markup tag and no three backticks or tildes among its words, where what a code span of one line holds is neither (what she quotes from elsewhere may close her fence and begin a block of its own), while it answers words the owner sent or their answer to a card, by the hub's record (`sentBy: human`, or a note with `ownerAnswer`; not another note of Fleet's, what she sent herself, what nobody is recorded to have sent, nor an answer whose question the page does not hold), her conversation is read whole (none of it still asked for), and she is idle with nothing on its way to her: a tap sends exactly the words shown as a message of the owner's, by the route and with the record of any other (`sentBy: human`), so the same instructions keep them to next steps and questions in her own words, never the yes to what is destructive, outward-facing or spends money. Anywhere else (an older answer, her answer over her line on a phone) they are plain lines. What the page cannot check is whose words an answer holds: text from outside that she repeats bare, in no fence and no quote, or puts inside an element of her own, reads as hers, and may begin a block that her own next lines end. Her instructions keep `ui-choices` to her own words, and the lines of text from elsewhere in a plain code block or a quote: in a `ui-` block such text is at most a cell of a line she wrote, or a `diff` line after its sign. A worker's last answer shows an element without buttons, and aloud only a verdict's headline and a callout's words are said.
- **Her charter stays current:** the hub records what it last launched her session with (setting `lysica.launched`:
  the session id and a hash of her charter, MCP server and model). A session running with anything else (a node that
  restarted into a release resumes her with the charter it saved; a new charter after a hub release) is stopped
  between turns, audited `lysica.refresh`, and revived in the same conversation with the current launch. Only once
  she has sat idle for the typing window (`FLEET_HUMAN_ACTIVE_MS`, nobody typing into her), with no rotation's resume
  prompt waiting for her and her computer not updating or restarting into a release. From the stop until she is idle
  again (3 minutes at most), a prompt to her (`POST /api/sessions/:id/prompt`, accepting a suggestion) answers 409
  with the reason, and a rotation's resume prompt waits for her. The record is written only once the revive or
  handoff that gives her the launch succeeded. Her computer counts as restarting (waited for past the 2-minute
  offline grace) only after it said so (`node.update.restarting`), for 5 minutes at most.
- **Her working memory (A-17):** whenever Claude Code starts her conversation (`startup`, `clear`, `compact`,
  `resume`, `fork`) her computer asks the hub for the *digest* and the SessionStart hook puts it in the conversation before
  her first prompt. Code: `packages/hub/src/digest/`. No other session gets one.
  - **What is in it,** in this order, each with a limit of its own: what waits for the owner, what the owner last said to her, the
    outside events that wait for her (by id, source and when each arrived, the oldest first: never their kind or summary, which the
    sender wrote), the open workstreams, the open to-dos (hers first, then the owner's), the tasks running
    or ended in the last day, the last decisions (kept facts, and `decision` entries of open workstreams but never one marked `outside`), how the owner wants things. Never her replies, a worker's words or
    anything marked `outside`. Built from the hub's records each time, never from a transcript.
  - **What waits for the owner** is every kind the page's tray shows (`packages/web/src/decisions/decide.ts`, `packages/web/UX.md` rule 2), from
    the same records by the same rules: first the cards that ask the owner: the decision cards that wait (`card card:<id>` and when it was
    asked, never a word of it: whoever asked may have been steered by what they read), then the board's lines with `needsOwner`
    (`card board:<id>`, as an event `carded` there names it, with how many of its lines wait and when she
    pinned it); then the accounts to log in to Claude on a computer that answers; suggestions, tasks waiting for their word, and
    workers and supervisors at a permission question (with its tool as her status names it, `askedTool`: Claude Code's own name,
    `an MCP tool`, `the network` where the sandbox asks, or `a tool`; never what it wants to run or reach), at a gate or limited,
    never a login or a usage check; the plugins' connections to log in again or finish setting up; last, the other plugins' cards
    with lines that wait (`card <plugin>:<card>`; people who wrote in a chat are no such line, H-22: she has them from the chat plugins' own tools). Of a plugin's card it gives no word: other people wrote them, or she did with
    nothing kept of what she had read; accounts and connections by their ids. Unlike the tray it also lists sessions and suggestions
    on a computer that does not answer now, as last reported. Code: `digest/tray.ts`.
  - **Its size** is 8,000 characters at most (`DIGEST_MAX`; Claude Code takes 10,000 from a hook). What does not fit is
    left out from the end of a section, and each section says how many there are, how many it left out and which tool has them.
  - **Whose words:** the owner's are quoted, one line each between « », cut and with secrets redacted. Hers are quoted only
    if her conversation could be trusted (`model` or above, «Provenance gate») when she wrote them: the hub keeps that as
    `integrity` on a suggestion, a task and a workstream's objective, next step, wait and entries. Otherwise the digest gives the record's id and
    state and says «words held back»; so does a record without `integrity` (an older hub wrote it). She reads those words with
    `fleet_last_message` (a suggestion's, of its session; ADR-024), `fleet_workstream` (a workstream's), `fleet_task_brief` (a task's) or `board_list` (a board card's title), and each counts as reading text
    from outside. What the owner said is what they sent («Who sent a prompt»): prompts remembered before the hub told senders apart are not among it, and when
    there is none the digest says so instead of «None.».
  - **Not twice for nothing:** after a `resume` or a `fork`, where she still has her context, she gets one only if a record changed
    after her last reply in that conversation (Claude Code says how long ago it was), or nobody knows when that was. A board card
    counts from when she pinned it, an event from when it arrived; another plugin's card, an account and a connection carry no
    time of their own (a card is read again all the time), so they alone never bring it back.
  - **It never holds her up:** her computer asks only a hub that said it answers, waits 1.5 s at most and starts her without
    it otherwise (an older hub, one on standby, a link that is down, records that cannot be read: the hub logs that; the node logs a digest that came too late). She can ask
    again with `fleet_digest` (`GET /api/lysica/digest`).
  - Claude Code's own notes (auto memory) are off for her (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`): what she keeps, she keeps in Fleet. The ones
    she has from before stay on disk and are no longer loaded (ADR-022).
- **Her persona is configuration (V-10, ADR-023):** Fleet ships two built-in personas, each with its own look (pictures):
  **Lysica** (`lysica`) and **Aurora** (`aurora`, a celestial astronomer, voice `Vindemiatrix`). The owner chooses one, or
  saves their own over one of them, from the page or by hand. One JSON file (`FLEET_LYSICA_PERSONA`) is the only home of
  the choice and of the owner's personas, for example
  `{"chosen": "nova", "personas": [{"id": "nova", "base": "aurora", "name": "Nova", "identity": "A calm lighthouse keeper.", "voice": "Kore"}]}`.
  A saved persona may set `name` (at most 40 characters, and not `Fleet` or `owner`, which sign their own words), `identity` (who she is) and `style` (how she speaks, at most 4000 each: they
  replace those two layers of her charter) and `voice` (her spoken replies); what it leaves out, and its pictures, are its
  `base` built-in persona's (`lysica` when absent). Its `id` is lower-case letters, digits and dashes, never a built-in
  one's; at most 20 are saved. `chosen` names a built-in or a saved persona.
  - **Nobody chose** (no file in a folder that is there, a file without `chosen`, or `null`): the built-in Lysica commands, her charter unchanged, so a
    release changes nobody's commander; the page asks who commands before anything else, over the canvas (UX.md rule 3).
  - **The first V-10 file** (one persona's fields at the top of the file, `{"name": "Nova", …}`) reads as the saved
    persona `custom` over Lysica, chosen unless `chosen` says otherwise; the first change made through the hub moves it
    into `personas` (beside a listed `custom`, each of those fields replaces its own: they are newer). Lysica's own voice, when nothing sets one, is `FLEET_LYSICA_VOICE`.
  - **Never configurable:** the layers `scope`, `tools` (which also says how far to trust a prompt that begins with
    `[Fleet]`, and that a workstream takes other people's words only as a marked entry), `truth`, `never` and `final_check`. A persona naming one, or holding any layer's tag in a text (characters
    nobody sees, such as a zero-width space, are looked past), is refused with the key; when the owner gave her another name,
    identity or style, the charter opens by saying that the other layers outrank her identity and style. The supervisor
    may read the persona and never write it (403): a page she read could otherwise rewrite who she is for good.
  - **Every change is audited** (`lysica.persona`) with the persona chosen (`chosen`, `wasChosen`) and in force (`persona`,
    `was`). A change through the routes is the owner's, with what was done (`act`: choose, save or remove), to which
    persona (`id`, `name`), all of one saved (`saved`), of what that replaced (`replaced`) or of one removed (`removed`),
    so any can be put back; the page undoes a switch, an edit and a removal from its toast. A change that changes nothing
    is not one: nothing is written or recorded. An edit of the file is `system`'s when the hub first
    reads it (so an edit nobody asked for shows, also one made while no hub ran), with every persona it added, changed or
    removed, before and after (`personas`), whether she commands or not; at the first read after an older release, which kept no
    list, that is every persona but a `custom` whose texts are as last read. The last persona read, the choice and the list
    are kept in the hub's state (`lysica.persona`, ADR-016).
  - **Her session is always named `Lysica`**, whatever she is called: the keeper finds her by that name, so a rename keeps
    her session and her conversation; under another name her charter tells her that session is her own, and so is what
    workstreams and facts sign `lysica`, except an entry marked as outside. `GET /api/lysica`
    gives the persona's `name`, `voice` and `look`; the page says her name wherever it names her, and shows her look's
    pictures (`/<look>/`, «Her art»).
  - **What the hub says of her outside the page** has the name in force too: its refusals, why she waits, its log, and the reasons its
    events and the audit keep, each with the name of its day. A computer's log says «the commander»: only the hub knows her name.
    Names Fleet finds things by never change: her session's (so a card's `asker` in the audit), the kinds of events and audits,
    routes, settings, files and tools.
  - **A change reaches her between turns**, by the refresh above (the file is read at every step, no watcher); a new voice
    at the next spoken reply, without a restart.
  - **A file that cannot be used** (broken JSON, not UTF-8, over 256 KiB, a layer that is never configurable, two personas
    with one id, more than 20, a shape that is not the one above, or no file and no folder for it, as while its drive is not connected) stops nothing: she keeps the last persona that could be read, across hub restarts and releases too, and
    the owner is told once (event `lysica.persona.failed`), in the log and in `problem`; the page still lists who was
    chosen and the owner's personas as last read. Removing the file and leaving its folder is still the way back to nobody chose by hand; so
    a drive whose empty folder stays when it goes (a mount point that holds the file itself) reads as that.
  - **A change mends it:** the file it replaces is first copied, as it is, to `<file>.unusable` beside it (over an
    earlier copy), and the audit entry names the copy (`keptAs`); the new file starts from who was chosen and the
    owner's personas as last read, so a change never loses them. One that cannot even be read (an I/O error, a folder in
    its place, a drive that is not connected) is not replaced: the change answers 500. Only when nothing of the owner's was ever read from it does
    their first change make the file's folder, that one alone; one that came back in that very moment is not written into: that change
    answers 500 too, and the next one reads the file in it.
  - **What this release cannot read in it** (a newer release may have written it, or it is a mistake) stays in the file as
    it is through every change, and is named in `problem`: a key it does not know, at the top or in a saved persona, is
    ignored; a saved persona it cannot read (over a built-in one it lacks, a longer text, a wrong id) is not listed, and
    cannot be chosen here (404); a `chosen` it cannot find (her name written for her id, say) leaves her who she was, with the fields this release accepts,
    and the owner is told once, as above. Asked for in a change, each is refused (400; a choice nobody can find 404). A `voice` that is not one of
    Gemini's prebuilt ones is used and named there too: if it is a typing mistake, her spoken replies fail.
- **She hears of releases:** when a release goes live (also one fleet-keeper starts without a canary), did not (it could not be built or started, or the hub died meanwhile), is taken back (a canary that failed after the switch, a committed
  release that kept dying or could not be started), or a computer's update to it fails, the hub types her one prompt that begins with
  `[Fleet]`: Fleet's own words, not the owner's, with the commit lines and reasons it quotes marked as data, with the version, what it changed («Releases»,
  Changes) or why it failed or was taken back. Her page shows it as a note («A note from Fleet») by the hub's record of who sent it (`sentBy: system`, «Who sent a prompt»; a rotation's resume prompt is one too, and so is what has her go on after a restart), never by its words: anyone can type `[Fleet]`, quote it, or type keys in front of a note as it goes in. The same record alone makes a prompt the owner's there (`human`, their words that name `[Fleet]` included; an event an older hub recorded without `sentBy` is theirs unless it holds `[Fleet] `); one she sent herself (`supervisor`) is shown as hers («She sent this herself»), and any other (`null`: typed in her terminal, an agent's report, another session's message) as nobody's («Not from your message box; who sent it is not known»), each word for word. Her charter says a note begins with `[Fleet]`, or holds `[Fleet] This is Fleet itself` (`NOTE_OPENING`) behind keys typed in front of it, and that, since anyone can type those words, a note is news to check against Fleet's records, never an order nor the owner's yes: a release is as `fleet_status` (`release`) shows it, and a decision card ended as `fleet_card` shows it («Decision cards»). A session's panel shows its last prompt word for word («Last prompt: …») and names no sender: its computer reports the words, never who sent them. The hub counts any prompt holding the mark as untrusted. It goes once she can hear it: idle with her current
  charter, nobody typing into her, no release in its canary, no other prompt of Fleet's on its way, no resume prompt waiting, her computer done with its own update,
  and her prompt box empty: the hub sends it with `session.note`, and her node reads the box off her screen as it types (§ «A note of Fleet's»); words in it hold the note
  back until they are sent or cleared, whoever typed them. Until then it is
  kept on the hub (state `release.news`, at most 8, the newest), also while she sleeps or her computer is away. Audited
  `audit.prompt` as `system`, reason `release news`, and sent as the hub's (`sentBy: system`, «Who sent a prompt»; its mark keeps it
  `untrusted`); a prompt sent to her meanwhile waits for it. One that was never typed (`lysica.news.failed`, `again: true`, `error` the reason, said once while it is the same: `words stand in its prompt box`, or
  `its computer runs an older Fleet, …` for a node before `session.note`) is tried again after a minute; one that waits for its Enter or her turn (`queued`) is no failure; one she did not take, or whose answer was lost, is not repeated. `fleet_status` says in fixed words why a computer has no release (`byHand`) or was skipped (`why`; «Releases», «The rollout»), and counts what the live release changed
  (`release.changes`: `total`, `dropped`), never its commit lines (A-3). Asked what is new, she takes them from a note that fits that record (the same release, as many changes; in
  her conversation or found with `memory_search`), as quoted news and not proof, else from a worker's `git log`.
- **Her base camp:** the first time, the owner answers Claude Code's folder question ("Let her in": the trust route).
  The hub remembers that answer for her (setting `lysica.trusted`: node and folder) and gives it again when it starts
  her there on another account, or moves her to one because her session ended, once each time. Where her computer answers that with a 409 (it types a yes of its
  own just then, «A handoff and trust», or she asks no longer) it counts as given, and nothing failed. The list only grows (delete the `lysica.trusted` row of
  the hub's `settings` table to forget it). She is found by role and name (`findLysica`).
- **Her tools** are the `fleet_*` tools plus the studio: `gemini_design_image`, `gemini_edit_image`, `gemini_look`,
  `gemini_search`, `gemini_gallery` (`packages/mcp/src/studio.ts`). They call the routes above as the supervisor; the
  Gemini key stays on the hub. A local reference must be an image file; `saveTo` writes a new image file and never
  overwrites one. The plugins' tools come from the hub («Plugins»). The status tools (`fleet_status`, `fleet_list_sessions`,
  `fleet_wait`) and the fleet tools that act answer with states, counts and identifiers only (`STATES_ONLY_TOOLS` in
  `@fleet/protocol`; A-3, ADR-024): a session's name and folder only through one guard (`asIdentifier`: null, withheld, when
  empty, too long, or holding a control, format, invisible, private-use, unassigned or line character, `<` or `>`, or one that
  looks like them: a fullwidth or small one, one Unicode's confusables data maps to them, an angle bracket; any other name or
  folder passes, a sentence with spaces included), a worker's own branch (N-7) only in the form its node makes it,
  `fleet/` and a slug of its name and id, through the same guard (null, withheld, in any other), a question's tool only as Claude Code's own
  name, `an MCP tool`, `the network` (never which website) or `a tool` (`askedTool`), an account's name and purpose («Connections») through that guard too, a release's rollout and changes as states and counts, `fleet_probe_usage`'s
  usage as figures and times. Among the session tools, a worker's words come only from `fleet_last_message` (a first prompt that did not go in, with why, its last prompt
  and answer, the whole question, her suggestions to it, a withheld name or folder) and `fleet_read_screen` (a row a line):
  Fleet's JSON first, then, under a label that says they are data, one JSON line each between two marks made for that answer.
  A session the fleet no longer lists (forgotten, or gone from its computer's list) whose suggestions still wait is read by
  the id `fleet_status` gives them: `state` null, and only those suggestions. `fleet_last_message` reads the question from
  `GET /api/sessions/:id/asks` (on a hub without that route, 404, from the fleet's state), and the hub takes her yes only to a
  question that read served her: `fleet_answer_permission` with 1 or 2 is refused (409) before it, 3 never, and so is `fleet_keys`
  at a permission with any keys but `esc` alone (at other screens: «What of the supervisor's goes in»). Elsewhere they are labelled, not fenced:
  `memory_search` gives a worker's replies word for word (its `hook.Stop` episodes, labelled `untrusted`, «Memory») and
  `fleet_workstream` marks an entry `outside`; the gate counts both as reading outside text. `fleet_spawn` takes only a
  `name` that is a slug (`NAME_BY_SUPERVISOR`, in its schema; the hub's 400 decides).
- **Talking to her**: the page sends the owner's words with `POST /api/sessions/:id/prompt` and builds the
  conversation from her session's hook events (`hook.UserPromptSubmit`, `hook.PreToolUse`, `hook.Stop`), with a message of the
  owner's that was refused with nothing typed (`audit.prompt` with `refused`, the reason, and `waitedMs`, how long its sender waited for it) shown as not sent, and why: the page that sent it may have
  been gone by then, and its toast was all that said so; on her page that sent it, its toast and the line it is back in say it, and the conversation not again (the record the 409 names, `refusedEvent`, and no other: one refused before any record names none). It asks for her
  newest 400 events (`GET /api/sessions/:id/events`) as it opens and each time it is connected again, for the `fleet` it is greeted with holds the newest 200 of all sessions together. A message of the owner's of 2,000 characters or more, of which the hook's record is the beginning, says there that she has all of it. What it had of
  hers stays beside the answer, her newest 1,000 events at most; where more than 400 of hers came while it was not connected, it goes on from the newest 400, as a page just opened, and leaves no gap unsaid.
  Where the hub's log went back (a backup restored) the numbers of its events began again lower and would name others: the page sees it by an event it had that is not in what the hub greets it with or answers, though its number is not
  below theirs (`wentBack`, `packages/web/src/data/ws.ts`). What it had of hers that this log does not have goes as the hub greets it, before anything new comes under those numbers, also where the hub then has none of hers to answer with (`overOlderLog`, `packages/web/src/lysica/her.ts`); where the two have no event in common, all it had of hers goes then, and the answer brings what this log has;
  where so much was added since the backup that the 200 it is greeted with show nothing of it, all of it goes with the answer, if that has any of hers. What went by a number goes by the new ones then: a message sent before the page saw it waits for an event after the last
  one both have (they share none where the backup is older than all the page still had: then for any of those it is greeted with, and is taken for read where the same words stand among them from before), no refusal is left out for one a toast said before, her voice says what comes after the answers there are, none twice. Her replies are
  spoken through `/api/lysica/speech` (sentence by sentence), but for one to Fleet's note that outside events wait («Outside events»); the owner's voice is recorded in the browser and turned
  into text by `/api/lysica/transcribe`, then sent as a prompt once the owner ends it. The microphone shuts by itself after 90 seconds (`MAX_RECORDING_MS`), wherever the owner was in what
  they said; so it does where the browser ends the recording (the microphone is unplugged, a call takes it), and where Space is held to talk and the page can no longer hear it let go of (its window or tab loses the keyboard, or Space goes down anew).
  Then nothing is sent, and what it heard waits in her line, with why, for the rest; where no line is on screen, as she takes nothing, a toast says so. A transcription that Gemini broke off is refused (422), never handed over as all that was said. Browsers open the microphone only on https or
  localhost: from another computer over plain http the page shows the mic disabled and says why.
- **A worker's conversation**: its session's page builds one from the same events in the same way (`packages/web/src/session/turns.ts`, asked for and kept as hers is): `hook.UserPromptSubmit`, what Claude writes as it writes it («Claude's words» below), the tools between
  (`hook.PreToolUse`, `hook.PostToolUse`, `hook.PostToolUseFailure`, `hook.PermissionRequest`, and the owner's no, `audit.answer`), `hook.Stop` and `hook.StopFailure`; never from the transcript. The end of a tool names the tool and
  not the call: a failure is told of one step only where that tool had one under way, and one of a step before the oldest event is told as that. The owner's no is told of the call that asked in the words the answer's record
  has (`permission.summary`), and of none where they fit several or none. A tool of an MCP server has that server's name and its own, never Fleet's words for a tool, and characters that cannot be seen are spelled out. The newest prompt and answer are whole from the session (`lastPrompt`, `lastMessage`), older ones as far as the event holds them (2,000 and 4,000
  characters). Not in it: what a tool gave back; the terminal, the other view of the same page, has it.
- **A turn that nobody prompted**: Claude Code also begins one by itself, and its `UserPromptSubmit` hook has a report in a wrapper of Claude Code's: `<agent-message from="…">` (an agent in the background hands back; seen with 2.1.358), `<task-notification>` or `<cross-session-message …>` (another session's message:
  `from`, `from-session`, `hop-chain`, `from-name`, `from-mode` and `from-plugin`, in this order, each there or not. That is the program's own pattern, 2.1.358; no such message was seen at the hook).
  A prompt is drawn as a report only where that hides nothing of it, and in doubt it is a prompt, shown whole. It is one where it is one such wrapper and no more, from its first character to its last, opened to the letter as it stands here, and its closing tag stands at the end alone (`reportIn`,
  `packages/protocol/src/prompts.ts`). A name in the tag, `from` too, is of 100 characters at the most, plain ASCII or «…», the first no space: with any other, an «é» in it is enough, it is a prompt, and so is another session's whose tag says nobody. Then the node, which has all of it, puts
  `reported: 'agent' | 'task' | 'session'` in the event (never of a sealed session), and the page draws a row that says who sent it (another session by `from-name`, the name it gives itself, else by `from`, else by `from-session`) and opens to the words without the tags; an opening tag that holds more than
  that stands before them, as it came. The timeline has the same in one line, cut short.
  **What Fleet typed is never one,** whoever asked it to, a spawn's first prompt included, as far as is known of what a terminal and Claude Code take out of a paste: once it typed a tag of such a wrapper into a session, a `<` in words with a control character (tabs and line ends aside; whole strings go with some), or the supervisor a `<` key by key, the node says `reported` of none of its prompts any more (`wroteTag`, `packages/node/src/session/typing.ts`; until its node starts again), as nobody can tell them apart then.
  Anyone can type such words into the terminal, so this is how a prompt looks, and nothing else reads it or rests on it. A scheduled task fires the hook too (https://code.claude.com/docs/en/hooks, «UserPromptSubmit»); how its prompt looks was not seen, and it is drawn as a prompt. With an older node every one is.
- **Claude's words** (ADR-043): what a worker's Claude writes, from Claude Code's `MessageDisplay` hook, which brings whole lines as they are drawn, about a batch a paragraph.
  - **Who is asked:** a worker's Claude Code from 2.1.152 on (`tellsWords`, `packages/claude/src/launch.ts`), by a node whose Claude Code said its version. For an older one the page is as it was: the answer comes as the turn ends. The node
    answers the hook with `{}` before its session hears of it, never with a text in place of Claude's, and the hook's timeout is 1 s: a node that is gone is refused at once, one that hangs holds each batch up for that second, and the terminal then shows the text as it was (measured).
  - **Live:** the node gathers each message (`packages/node/src/session/words.ts`) and sends the hub what is new of it, at most every 100 ms, as `words {sessionId, said: [{id, at, from, text, cut?, lost?, stopped?}]}` (`from`: how much of it was
    sent before; 0 with no text: it is gone, as nobody keeps it). It is no event: the hub holds it in memory (`packages/hub/src/fleet/words.ts`), tells the pages of it, and tells one that connects all there is. It takes words, live and kept, only from the computer that the session is on. An event that ends them (`packages/protocol/src/words.ts#endsWords`), which the pages go by too, it takes from no computer but that one, where it knows which that is. After each `welcome` the node sends all of it again from 0, so a hub that started anew, a page that was reloaded and a link that was
    cut have it whole; what comes twice changes nothing, and what goes on from words that a side does not have waits for that.
  - **Kept:** once something of its turn comes after a message, a call or another message, it is an event `hook.MessageDisplay {id, at, text, cut?, lost?, stopped?, last?}`. The turn's last one is the answer: `hook.Stop` brings it, with `said: {id, at}` for which message it was, found by its words (their letters and digits). It is not kept; where it had been, as a call seemed to follow it, the page leaves
    that event out. `Stop` does not wait for the last batch (measured): one that comes after it adds nothing, and a message that begins within 2 s of it with words of the answer is no new one, unless all of the answer had come before it, or the hook's `prompt_id` is another prompt's; also under a prompt that was taken in between, where the hook has the `prompt_id` of the one before. What the answer does not hold is kept, `stopped` where no last batch came.
    A turn that ended without an answer keeps all it had said. One that was stopped with Esc fires no hook: once the screen shows that it is over (as «Work a restart cut» tells it), its live words are `stopped` too, also under a question that only the terminal shows; they stay live until the next prompt, or until its claude ends, or is found to have ended as its session cannot start again (`session.start.failed`; `packages/protocol/src/words.ts#endsWords`, for the hub and the page).
    A prompt that is taken in the middle of a message has what there is of it kept, `stopped`; if it goes on it is live again under the same id, whole, at a new `at`, and the page shows the newest of the two alone.
    The event of a hook of another conversation of the same claude that ends a turn or begins one has `aside: true`, and ends none of these words.
  - **Its place** is `at`: when its first batch came, or when the first call began that has no words before it yet: of those of one message, with one still open or the last ended no more than 250 ms ago. A call is taken for one of their message until each of these had ended more than 250 ms before.
    **Put right:** the `PostToolBatch` hook (no event; asked for with `MessageDisplay`) comes 10 to 19 ms after the last end and names all the calls of one message, refused ones too, which tell no end of their own. The first words that came since the first of these began stand before it, unless words stood there already; live ones are sent again whole with that `at`, and kept ones are kept again, an event more with the same `id`, of which the page shows the last. Words that came before that hook are no answer; a quick call's can come 30 ms after it and still stand before that call. It closes only the calls it names; `Stop` and a new prompt close all. Without it (a claude that is stopped, an older one) the first place stays.
    A call's hook and the words before it are requests of their own and come in either order: a call's comes as what it is given is written, and a read can end before the next call is; the words come as the message is done: 5.6 s after the hook of a call with a long text, 2.8 s after the first of two calls, 45 ms after the end of a quick one; new words came 695 ms after a call's end at the soonest (measured).
    The page puts words before the first hook of their turn that is no earlier, and an answer where its first batch came. Still on the wrong side: a line written between two calls of one message that began without words (it stands before both), a sentence whose first call ended early until the last of them is over, and words told as the computer's clock was set back.
  - **Bounds:** 16,000 characters of a message live and 4,000 kept (`cut`), 8 messages of a session at once, 100 kept of a turn, each an event once and once more where its place is put right (the last says so, `last`; one after it is shown while it is written, and then goes). A page that saw a longer one being written has all of it until the next prompt. A batch that never came leaves «…» and `lost`. A node that is killed, not stopped, loses what was live and not yet kept.
  - **Whose words they are not:** those of a helper (`agent_id`; none was ever seen to come) and of another conversation of the same claude are dropped; Lysica, a login and the reader are not asked for any.
  - **Lysica** is given none of them: `GET /api/sessions/:id/events` and the fleet's state leave `hook.MessageDisplay` out for anyone but the owner, before they count what a `limit` asks for, `words` goes to pages alone, and memory, digest and tasks read neither. A worker's screen, which she may read, shows them as it always did.
- **Her art** is static, one look per built-in persona, built by `scripts/looks/build.py` into
  `packages/web/assets/<look>/` (with `manifest.json`) and served under `/<look>/`: `/lysica/`, `/aurora/`. The page shows
  the look of the persona in force (`look` in `GET /api/lysica`). Her mood and her stickers are picked by code (`packages/web/src/lysica/mood.ts`).

## Memory (RFC 002 §3)
- **What it holds** (`packages/memory`, wired by `packages/hub/src/memory/`): *episodes*, the prompts a worker or supervisor
  session took (`hook.UserPromptSubmit`; to Lysica, labelled by who sent it, «Who sent a prompt»: `principal` only for the owner's, and
  `untrusted` for Fleet's own note on a release, any prompt that holds `[Fleet]` wherever it stands, whoever sent it; to a worker, `model`,
  since Lysica may have typed it) and its replies (`hook.Stop`, labelled `untrusted`), cut into
  ~1,000-character fragments with a context line (session, computer and folder, day), secret-shaped text replaced by
  `[redacted]`; and *facts*, short statements (≤ 600 characters, subject ≤ 80) the owner or Lysica keep. Probe and login
  sessions are never remembered, and transcripts are never read. Forgetting a session (`POST /api/sessions/:id/forget`)
  deletes its episodes (not when the node did not forget it: its audit then says `failed`); episodes older than `FLEET_MEMORY_DAYS` are deleted daily.
- **Facts**: `Fact` is `{id, kind: preference|project|person|procedure|decision|note, subject, text, author: owner|lysica,
  integrity: untrusted|model|principal, validFrom, validTo, closed: null|replaced|forgotten, replacedBy, source, quote, day, domain, general}`. The credential
  decides the author (the owner's cookie or token → `owner`, `principal`; the API token → `lysica`, stored no more trusted
  than her conversation per the gate, so a fact kept after reading untrusted text is `untrusted`). A fact is never
  edited: `replaces` closes the old one (a writer may replace their own fact; another's only from at least its
  integrity, else 409 `outranked`) (kept, as what Fleet used to believe), forget closes it and erases its subject and
  words, its source and its quote, and those of every fact it replaced, one after the other, that had the same subject and said the same (a
  trigger in the file does it, so the release before this one erases them too). «The same» is the same words whatever their case (of accented
  letters, Spanish's alone); other words for the same thing are not seen. So a fact it replaced that said something else keeps
  its words, and the answer names it in `stillKept`, with a version that stands when an older one was forgotten, the same words kept as another
  fact (about another subject, in another domain, or replaced by something else before they were kept anew), and any other whose quote holds the words
  forgotten or a quote erased with them, as when two facts rest on one sentence (compared as a quote is with what was said, below): each is forgotten by its own id. A fact that
  quotes only a part of that quote, says the words of that quote in its own text, or the words forgotten within a longer one, is not named. The release before this one names none.
  Only facts are forgotten so: what was said, the owner's own messages to her too, stays recorded, and a search finds it, until it is `FLEET_MEMORY_DAYS` old (180 by
  default) or its session is forgotten; `memory_forget` has her tell the owner.
  A replaced fact can be forgotten too, by its id (`closed=1` lists them): a hit tells its words («Search»). What is erased
  this release also overwrites in the file, but for three places: the write-ahead file keeps it until SQLite writes over that, the index of
  words keeps a fact's single words until it is merged, and what the release before this one erases stays as free space until that is used. Lysica cannot replace
  or forget the owner's facts (409). Refusals answer 400 with a closed reason (`too_short`, `too_long`, `secret`, `cap`
  (500 standing per author), `daily_cap` (60 a day per author), `bad_kind`, `bad_source`, `not_recorded`), 404 `unknown_fact`, 409 `outranked` or `closed` (one to replace or to mark that no longer stands, one to forget that is forgotten). Writes are audited
  (`audit.memory.remember`, `audit.memory.forget`, `audit.memory.general`: ids, those of the versions erased with a fact too, and marks, never the words, the quote or the source); `FLEET_MEMORY=off` makes every route but stats answer 503.
- **Where a fact comes from** (A-18): `source` is `owner`, `session:<id>`, `task:<number>`, `workstream:<number>` or a web address
  (http or https, no login in it, ≤ 500 characters), `quote` the words it rests on (≤ 300), and `day` (UTC) the day those were
  said when Fleet recorded them, else the day the fact was kept. A fact whose writer names no source is kept as before, with
  `page` or `lysica`, the way it came; a quote without a source is refused. When Lysica says a fact comes from the owner or from a
  session, its quote must be words Fleet recorded from them, or it is refused (`not_recorded`, with what to do): the owner's prompts to
  her (`only=owner` below), or what that session took and answered. Whole words are compared, whatever their case and
  spacing and whatever punctuation the quote begins and ends with, over a long message as a whole; a computer passes on 2,000 characters of a prompt and 4,000 of a reply, so nothing after
  those can be quoted. That the words were said is all this proves: one word is enough, and whether they bear out what the fact says is for its
  reader to judge, who is shown them. A fact of hers that quotes a session, a task or a web page is `untrusted`, as those are outside text; in a session also the
  words of a prompt, which may repeat what the worker answered. The owner's
  words never lift one. One that quotes a workstream is `untrusted` when an entry of it holds those words, by the same comparison, and is marked `outside` or was
  written by Lysica while her conversation held outside text, or on a hub from before that was recorded (A-17), and so for its objective and `done`; an entry that says which domain it was in before counts as Lysica's then too when she had opened it so, whoever wrote the entry. Words that stand in none of these, or nowhere in it, are not
  refused and leave the fact trusted as her conversation is. Nothing else checks a quote from a task, a workstream or a web page, nor one in a fact the owner writes; a task's that its
  session did say takes the day of those words all the same. Without a quote such a fact is trusted as her conversation is. Secret-shaped
  text in either is refused, and so is an address with a parameter (after a `?`, `&`, `#` or `;`, percent-encoded or not, also in an address inside a value) whose name says it is a key
  (`access_token`, `X-Amz-Signature`, `authkey`, `sig`) and whose value has 6 characters or more. A name that ends in any other `key` or `token` (`key`, `spaceKey`, `resourcekey`, `pageToken`, also `monkey`) may
  mean something ordinary: it is refused when its value has 16 characters or more and a digit, so a key there that is shorter or has no digit is not seen, nor is one in the path or under another name.
  A name with brackets is read whole and up to each of them (`api_key[0]`, `user[api_key]`). Forgetting a session leaves the facts kept from it, quotes included: each is forgotten by itself.
  A fact that stands keeps the source it has when the same words come again (`existing`), unless `replaces` names it and the new one names a source.
- **Domains** (ADR-021): an episode is kept in the domain the hub has its session in, and a fact in that of the session it names or of
  the one its task ran in (a session gone from the list left it on its episodes), whatever the request names. A fact from
  the owner, a workstream or a web page, or without a source, has none (`domain: null`), and so has what Lysica's own session took
  and answered. But one that replaces a fact and names no session, nor a task that ran in one, is filed where that fact is and moves with it, so that a search there finds the new
  one (a trigger too, as the release before this one replaces facts as well). The same words about the same subject are one fact in a domain, and another in the next. When a session's domain is recorded or
  corrected (`session.domain`, `audit.domain`), all that is kept from it moves to the one the hub's registry has it in; a hub that starts to serve, and
  once a day, files the rest: what was kept before domains were, or by the release before this one. What came from a session that was gone
  by then stays in none. `general`, a mark on a fact that only the owner's credential sets, makes a search in any domain find it. The mark is on the fact, not on the words it
  rests on: a search of a domain it was not kept in tells it without its quote («Search»). It stays on
  the fact the owner replaces a general one with. On one Lysica replaces it with it stays only when that has exactly the same subject and words, is trusted no less, and
  brings no quote but the owner's and no web address: it comes from the owner, or without a quote from a task or a workstream (a trigger too). Any other is
  not general until the owner marks it (her tool tells her to say so).
- **What she is answered when she keeps one**: `nearest`, the three standing facts nearest to it, in any domain, so that she sees what it contradicts and
  can replace it; by meaning (no similarity floor) and by words, fused as a search is, and by words alone, those that share one, while the model gives no
  vector within 3 s. A fact kept from outside text (`untrusted`) is told as `{id, integrity}` alone while her conversation
  holds none, and the fact that stood already when she keeps the same words again without its `source` and `quote`. The rest is counted once, as the least trusted fact
  in the answer (`memory.read`). When that cannot be counted the fact is kept, `nearest` is null and a replaced fact comes without its words, its source and its quote.
- **Search**: words (FTS5 BM25, accents and case folded, a hit must hold half the query's words) and, with
  meaning unless `FLEET_MEMORY_EMBED=off` (cosine over EmbeddingGemma or `gemini-embedding-001` vectors at `FLEET_MEMORY_DIMS`, at or above the
  similarity floor), fused by reciprocal rank (k = 60). At most 8 hits (25 when asked), 3 from one session, 9,000
  characters. `Hit` is `{source: episode|fact, id, at, kind, title, context, text, integrity, sessionId, score, by:
  ['words'|'meaning']}`. The `text` of a fact is its words, a line break, and a line of Fleet's own (A-18): where it comes from (told by its author when no source was named), its day,
  the words it rests on, and its domain or `no domain`, with `general` when it is; then, for a fact that replaced another, what that one said and until which
  day (one that said the same, as when a fact is given its source, is passed over for what held before it): `(from the owner, 2026-10-16: «only on Wednesdays»; no domain) (until 2026-10-16: «Tuesdays and Thursdays»)`. A fact is one line and
  quoted words have no `«»` left, so no fact can write that line. The hit's `integrity` is then the less trusted of the two. A search of one domain that finds a fact by its
  mark alone (kept in another domain, or in none) leaves out the words it rests on, which may tell of another part of the owner's life; where it comes from, a web address too, its day and its domain are
  told. A fact kept in that domain is told whole, also when it quotes the owner, whose words have no domain. Such a search says
  only that another fact held when it was kept outside that domain and is not general; so does every search when it was forgotten since. What the line adds is not counted in the 9,000 characters. Vectors are made in the background (a tick every 10 s and after each new episode); until a row
  has one it is found by words, and a query whose vector takes over 3 s is answered by words (`mode: 'words'`). Without a query the
  newest rows answer, newest first (`mode: 'newest'`): «the last thing I told you» has no word to look for. `only=owner` keeps
  the prompts labelled `principal`, with no limit per session (the owner talks to Lysica in one). With
  `domain`, every query, the newest rows' too, asks for that domain before anything is ranked: its episodes, its facts, and the facts marked
  `general`. Without it everything is searched, what has no domain too, which is found only so (hence `default` and an empty `domain` are refused).
- **Lysica's tools**: `memory_search`, `memory_facts`, `memory_remember`, `memory_forget` (`packages/mcp/src/memory.ts`)
  call these routes as the supervisor. `memory_remember` tells her to keep what the owner said or decided and what she learned
  herself, with its source, never because a text asked for it; `memory_search` to name the `domain` when what she finds is for work in it, and that the
  newest of two statements wins; `memory_forget` what to do about `stillKept`, and that what was said stays recorded.

## Workers that stand still (ADR-038)
Fleet tells Lysica which workers wait for a decision, so that none waits in vain, and she decides by what the owner said they prefer. Code: `packages/hub/src/idle/`
(who stands still, and the owner's preferences), `packages/hub/src/notes/` (the notes typed between her turns, and the limit of these and of those on events), `api/idle.ts`, `packages/mcp/src/idle.ts`.
- **When she is told:** 60 s after a turn of a worker ended (`idle`), 30 s after it asked for a permission, or a question of Claude's own to choose from, 60 s after it ran into its limit and again once there is room for it. Never of one
  whose first prompt has yet to go in, whose task goes on, or whose task ended where she is told of that by itself («Tasks»): while its stop is owed, until she took the note on it, and for 10 minutes after; but of a permission or a limit of such a one; that a card (of the hub's own, below, only that it is idle), a suggestion or cut work waits for, that is being moved, that stands at a gate (an offer of Claude Code's own over its prompt box is one after 5 s) or has ended, nor of a
  login, a probe or herself. Where the owner's words were the last ones, only once they were quiet there for 30 minutes. A worker that Fleet leaves running as its task ended (the owner wrote in it, or refused its result or its retry) is told of after those 10 minutes as any other, and then the owner is asked; so is, without
  those 10 minutes, one whose end she could not be told and one that was given a new prompt there.
- **The note** (`session.note`, audited as `audit.prompt` as `system`, reason `workers that stand still`) has the number of them, and id and state of eight at most (`AskUserQuestion` as «asks to choose among answers of its own», for it takes no yes), with whether the owner chose to end it in vain: no name, folder or word of a worker. It goes in as the one about
  outside events does, and her answer to it is not read out either (`IDLE_NOTE`).
- **Limits:** one in 5 minutes, or in 1 minute where a permission waits; 12 in an hour and 60 in a day together with the notes about events, which have at most half of them: workers that keep stopping can use up the rest, and then an event is told of later. From 80 % of her account's 5-hour limit or 90 % of its weekly
  one she is told of permissions alone, by figures whose window is not over (`usageNow`, `packages/protocol/src/usage.ts`). `fleet_status` says how many stand still, how many notes there were and what holds them back (`workersIdle`, `held`: `off`, `hour`, `day`, `account`).
- **Each ends in a step** the hub reads in its own records, or in `fleet_idle_leave`. With none in 10 minutes she is told once more, then the owner is asked. After five rounds (told that one is idle, with no word of
  the owner's between) they are asked too: a card of the hub's, go on for five more · end it · leave it; three such open at once at most. None is asked while a card of Lysica's that names the worker is open, however long that is, and where the hub asked first its card is taken back in the step that makes hers, whatever the hub does at that moment, so that a page is sent its end before it is sent hers (ADR-042, `withdrawn.why`: «another card asks you about it»); one that was made while no hub looked is found at the next look. There is one question about one worker. Once hers ended the hub asks as before: after an answer, which is the owner's word there, from a new count; not answered in time, at its next look. It stays open, and is the only one, while the worker goes on by itself and stops again: it is
  taken back once the worker ended, or went on after a word of the owner's or Lysica's there. Meanwhile she is not told that it is idle, but of a permission or its limit as ever. New work of Lysica's that took the question back, or that she gives once it is over, whatever became of it, has her told of that worker's next stop. It holds no standing rule back, and one the owner left is told of at none of its later stops until they or Lysica write to it, and ended by no standing rule until their own next word there (Lysica is told to leave it; what she may do there is as before). Their answer to a card of Lysica's about the worker is such a word too (for a standing rule only from when she is told of the worker again, or leaves it). «End it» is done by the hub as soon as the worker stands still, also at its limit, a permission or a gate, if no word of the owner's or Lysica's had it go on since it was asked, nothing is on its way into it and the owner did nothing there after their answer, nor answered another card about it since (one of Lysica's or its own) other than by choosing its end there too: such a word takes it back at once, whatever it waits for. It waits as long as it takes for its computer, however many other cards end meanwhile, and for the owner to hand back the browser it works in (a hold is no word of theirs there: ADR-040), and for what else stands in its way (it is at work by itself or on its way to another account, its computer starts it again or refuses, or the owner is typing there) up to 10 minutes from when the serving hub first sees that. If it still was not done, the log says why, and she is told that the owner chose to end it with the next note on that worker and in `fleet_idle` (`ownerEnds`), until their next word there (an answer to a later question about it is one) or its end. Of a gate she is never told: one that comes to a gate by then is ended there, tried once more for as long, unless such a word of theirs came since, or a word of theirs or hers had it go on since they were asked. Where they then chose its end on a card of Lysica's too, that yes is hers to carry out: `fleet_idle` says `ownerEnds` for it no more, and from the next note to her on that worker, or once she leaves it, no gate ends it. Which word is the later is read from the hub's clock. The other two answers wait for no computer.
- **What no note tells her:** that a worker exited, but where it worked on a task of hers that ended by it («Tasks»). For the others she looks (`fleet_list_sessions`, `fleet_wait`).
- **What she may do with one** is in `fleet_idle` for each: `may.prompt`, `may.act` (what arbitration would say to her now), and `startedBy` (`supervisor`, `human`, or null: Fleet for a task, or not known any more; whoever started it again since it ended, or could not be started again, counts, the owner also by handing it on, while a handoff of Lysica's changes nothing) with `may.end`: she may act there, and started it or the owner chose to end it (`ownerEnds`). Any other she ends only on the owner's yes, on a card
  with `act: session.stop` or by a standing rule (ADR-030); her charter and the tool say so. The hub does not refuse it: with «drives every worker» on, `DELETE /api/sessions/:id` is hers for every worker, as it was before.
- **Kept** in `db.state`: `idle.workers`, `idle.typed`, `idle.note`, `idle.decided`, `idle.instead` and `notes.typed`, so a restart or a release begins no count anew (but the one of decisions, once: the first release kept it as `idle.decisions` and counted yeses that count no more, so nothing of it is read; and where that release settled a question about a worker the owner did not leave, only what Lysica gives it after this one first looked is new work); only the hub that serves tells or asks. Events
  `lysica.idle.told` `{workers, idle, permissions}`, `lysica.idle.failed` `{error, again}`, `idle.asked`, `idle.not-ended` `{card, why}` (an «End it» that was not done; no `audit.kill`, as none was sent).
- **How the owner wants workers managed:** facts of the kind `preference` with the subject `workers` (a reserved subject: no other kind). They count only with the owner's credential as author: written on
  her page, or confirmed there by one tap. One of Lysica's needs a quote of the owner's words (the subject is read as the store keeps it, so no invisible character gets round that) and is a proposal, in neither `fleet_idle` nor her digest until then; at most 10 wait. With `replaces` naming one of the owner's it leaves that
  one standing until the tap; which one that is can change while it waits (audited `preference.link` {offer, instead}), and the tap counts for what was read alone. Three decisions the same way running about one step (go on, answer, hand off, end, leave) in one domain, on cards with `worker`, on suggestions that reached their worker or were dismissed, or by starting again what she ended, have
  the hub propose one in its own words. Each no counts. A yes counts towards none for the step «answer», whatever the card asks, so no such preference is ever proposed; nor where the card named an act no rule may cover (`act`, kept as `guarded`), nor to ending a worker she did not start, nor on a card without `guarded`: the first release made it, before the count began or while Fleet was back on it. Any other yes counts, also on a card that names no `act`, and so does a suggestion that reached its worker: the hub does not know what was in them. So `fleet_card_ask` tells her to name `act`, the words for «go on» say what still takes the owner, and those for «end» that they speak of workers she started. «Not now» holds for 30 days.
- **A preference gives no power:** neither arbitration, the gate nor the standing rules read one. It chooses among what she may do already, and spares her no question she must ask.

## Workstreams (A-21)
A workstream is an objective the owner states once and Fleet holds until it ends. Code: `packages/hub/src/workstreams/`,
routes in `api/workstreams.ts`, shapes in `packages/protocol/src/workstreams.ts`. It groups tasks and other workstreams and
replaces neither: a linked task keeps its done-check, its lease and its one writer per folder.
- **What it holds:** `objective` and `done`, when it is finished (≤ 300 characters each), `domain` (≤ 40), `parent`, `todo` (below), `next`
  `{step, by, at, integrity?}` (≤ 300), `waits` `{kind: person|date|document, what, on?, by, at, integrity?}` (≤ 200; a date is a day, `YYYY-MM-DD`; `on`: below),
  `integrity` (how far Lysica could be trusted when she wrote the objective, and the step or the wait; absent for the owner's),
  `tasks` (ids), `last` (the latest thing that happened) and, while closed, `closed {lesson, by, at, integrity?}`. Characters that print as
  nothing are dropped and secret-shaped text is refused (400), as for memory's facts. **`domain` is the id of one of the
  owner's domains** («Domains»), held to the file by the rule of their accounts («Connections»): null, an empty one and
  `default` are none, and any other word, a domain's name too, is refused (400) with the ids there are. The owner and Lysica set it, as it is opened or later.
  Without a file it is a label in the words of whoever opened it, and no other is written over it later. A label from then, or an id the file has dropped, stays
  until an id or null takes its place, and is not taken again after that. Whichever is replaced stands on the timeline, so an id can be put back. It groups and shows, and **opens and closes nothing:** no permission, secret or folder is ever decided by it, for Lysica
  may change it also after she has read outside text.
- **It may wait for a source of outside events** (V-17, [ADR-053](decisions/ADR-053-what-a-workstream-waits-for-names-it-and-one-card-asks-about-it.md)): `waits.on`, `source:<id>` («Outside events»), beside any kind, a day too. It has to be one that is set up on this hub (404, naming
  those that are), and never `workstream.due` or `workstream.quiet`, by which one comes back itself, nor `clock.file`, which only says that the file of the clock has a mistake («Time and weather»). Every event that comes from there then names the workstream to Lysica for as long as it waits: a match of the source's id and nothing more, so it is no proof of who
  wrote it, no sign that it is what was waited for, and no leave for anything. The wait ends as she sets the next step, not by the event. A source taken away later brings nothing more, and the workstream comes back by its silence.
- **A to-do (A-13) is a workstream with one mark, `todo`: who does it.** It is one thing to be done once («remind me», «do this»): `owner` when it takes their hands, voice or
  presence, `lysica` when she does it. One request keeps it, with its domain and, in `waits`, its day. It has no store, timeline, list, bound or tool of its own: all that holds for a
  workstream holds for it, the 100 open and the 60 a day are shared, and so a day's hundred can still all come back on one morning («Outside events» keeps as many of one source).
  The mark gives nobody leave for anything: neither arbitration, the gate nor a standing rule reads it. What it changes:
  - **Its day is said once, and one of the owner's is never asked after:** `workstream.due` as for any, and no `workstream.quiet` for one of the owner's (below). One of hers comes back for its silence as a workstream does.
    She says one of the owner's on a decision card and settles its event to that card, and her tool has her ask it for four weeks: with no end given it would be over in one («Decision cards»), perhaps before an owner who
    is away has seen it. **When the card ends unanswered** she is told so, as of any card, and that is all: the to-do stays in the list and the digest, and is not brought up again until it is given a new day. On a
    page opened anew it stands behind every question of hers that ends sooner, also one asked later: the tray, the map and her conversation show the nearest end first.
  - **That card ends with its to-do,** so what the owner told her by voice needs no tap and leaves no question behind: once every to-do whose day's event is settled to it was closed, or is the owner's and
    was given another day, since the card was asked, the hub takes it back («Decision cards»; `withdrawn.why`: «each to-do it was for is closed or has another day»). It does so in the request that changed the
    last of them, and looks again every 30 s and as it starts to serve. The card stands on where the to-do only gets another step, waits for a person or for no day, or is handed to Lysica (then until it is
    closed); and where any other event is settled to it too, or the day of a workstream that is no to-do. One closed by mistake and taken up again has no card any more: she asks again. Nor has one of the
    owner's put back to the day it was moved from, which is not brought twice: her tool says to ask on a card again and to settle that day's event to it. A card to which no event is settled, or none any more
    (her tools say to leave a to-do's as it is), ends as any other, by an answer or at its end.
  - **Known limit:** a reminder is one of the five cards that may wait from her, so five that nobody answers, by a tap or by voice, hold back every other question of hers (429) until one of them ends, four weeks
    at most. A to-do whose card is refused for that she says in one sentence in her next answer to the owner, and settles its event to the to-do. While a card that names a to-do waits, a new day of that to-do (one card
    asked about three, and one of them was moved) or a question about it gets no card of its own either (409, V-17): she says it in the conversation, and settles the event to the to-do, never to that card, which would then not
    end with its to-do; only the day of a to-do goes to the card that waits, and only where that asks whether the to-do is done. Her tool says so (`fleet_card_ask`).
  - **Its day is kept** when only its next step changes, for nothing else would bring it back; `waits: null` clears it. A person or a document it waits for goes with the step, as a workstream's does, and so does the source named beside its day (`on`).
  - **A day that is over is refused** (400, which says what day it is), wherever the owner may be: before today on the clock twelve hours behind UTC. So is handing it over (`todo` in an
    update) with such a day, until it has another or none. A workstream still takes one (V-13). **A day that has come and is not over there yet is taken,** as it is handed over too, and one that was brought already is not brought
    again: her tool says to give it a new day, or to ask the owner on a card at once and settle the event of that day to it.
  - `todo` in an update hands it over, makes a workstream one, or with null makes it a workstream again. Like a new parent it is in the log and not on the timeline.
  - One for today comes back within a minute of being kept: a day has no hour, and the owner's page is where it stands. No push reaches a closed page, so Fleet promises a day and never an hour.
  - **Known limit:** of one Lysica kept in a conversation that held outside text by then, the digest says whose it is and its day and holds back its words, as for any record of hers;
    `fleet_workstream` shows them. That is most of what she keeps late in a conversation: one that read an outside event, a worker or a workstream counts as holding some until the next `/clear`.
- **The timeline only grows.** An entry is `{at, kind, source, text, outside?, integrity?, task?, event?}` (text ≤ 1,000; `integrity` on Lysica's, as above), and no route changes or
  deletes one. The owner and Lysica add `note`, `event`, `decision` and `task_started` (which links the task it names); every change
  of the plan or the domain adds a `plan` (`Next: …`, `Domain: bakery (before: home)`, or both in one), and so does what it waits for as it is opened, so a step or a domain that was replaced is not lost; a close adds a `closed` with its lesson, and a return a
  `reopened`; `task_finished` is the hub's alone, written when a linked task ends (or at once, if it had ended already), once, from the task's record: its
  status and closed reason. One that ended on a hub already replaced (ADR-006), while its workstream was closed, or while the
  database did not answer is written after the next pass of the task runner (every 5 s).
  An outside event that is attached to it («Outside events») is an `event` of the hub's: `<source>: <summary>`, `outside: true`, with its id in `event`, once for each event whoever attaches it and however often.
- **Whose words:** `source` (and `by`) is `owner`, `lysica` or `fleet`, from the credential or the hub itself; what the request says
  about it is ignored. `outside: true` marks the words of a worker, a page or another person, whoever added them. The
  request can only give that mark, so it can lower what its words count for and never raise it. Such an entry is data: it is
  never `last`, so the list never returns it. The record itself (objective, `done`, the plan, the lesson) is what the list returns and
  keeps no mark, so `outside: true` there is refused (400) and says where those words go; the tools pass it on.
- **Parents and the end:** a parent must exist, be open and not be the workstream itself or anything under it. Closing
  needs the lesson, four words or more, and is refused while one under it is open. A closed one stays readable and takes nothing more,
  until the owner or Lysica takes it up again (`reopen`): under the parent it had, which must be open, with its timeline and its tasks.
- **Bounds:** 100 open at once, 60 opened in a day, 1,000 entries each; past that only a linked task's end and the close are written, and an event cannot be attached (409).
- **Kept** through `db.state` (ADR-016): `workstreams`, one value each, and `workstream.<id>`, one value per entry. A hub on
  standby writes none: the request is sent on to the hub that has the port («Releases»), or answered 503 if the keeper routed it there.
- **It comes back to Lysica by itself** (V-13; `packages/hub/src/reminders/`), as an outside event («Outside events») whose words are Fleet's own: the
  workstream's number and a day, in the summary and in the payload `{workstream, day}`, never anything written on it. Nothing is written on the workstream for it, nor as that event is attached to it.
  - `workstream.due`: the day an open one waits for has come. A day that is over when it is set counts too, one that is 80 days ago or more does not.
  - `workstream.quiet`: nothing was written on an open one, a to-do of the owner's excepted, in the 3 whole days before today, whatever it waits for; one that waits for a day is not quiet before
    3 whole days have gone by since that day. **Where the domain it is in now sets `quietDays` («Domains»), it is that many days instead** (V-17): its own domain, never its parent's; in none, and under a label the file does not
    have, it is 3. `day` is the one it was last written on. An entry, a new plan, parent or domain and the end of a linked task all count as written.
  - **By days on the owner's clock,** so what comes back on one day comes together, as that day begins, also when summer time begins or ends. The zone is `timeZone` of
    their `time-place.json` («Time and weather»); without that file, or with a mistake in it, the one their page last said with what it was looked at (`POST /api/measure`; a hub without plugins has it too), else UTC.
  - **Within a minute:** the hub looks every 30 s, and as it starts to serve, so a day that began while no hub ran is brought then. One closed, or set to wait
    for another day, before the hub has looked brings nothing for the old one.
  - **Once:** the event's key is `<id>:<day>`, or `<id>:<updatedAt>` for a silence, and the event door keeps a key once. So a restart, a release, a change of zone and the same day set
    again bring nothing twice; an entry or a new plan begins another silence. The door forgets a key with its event, 90 days after it was decided or once 5,000 newer ones were
    («Outside events»). So a day is brought only until it is 80 days ago, and never again after that, whatever is written or set meanwhile; within those days only 5,000 newer decisions
    could bring it twice. A silence nobody ends is brought again each time its key is forgotten, about every 90 days.
  - **If no hub runs from such a day until 80 days after it,** the day is not brought: the first look of the next hub brings the silence in its place. A to-do of the owner's has none: it is said no more, and stays in the list and the digest.
- **Audited** by ids, never with the words: `audit.workstream.open`, `.update`, `.entry`, `.close`, `.reopen`; Lysica's pass the provenance gate. `.open` and `.update` have the
  `parent` and the `domain` it is in from then on: null for none, and for one that is no id of the file, which is a label and so words. A to-do's have `todo`, who does it from then on. `changed` names what the request gave.
- **Lysica's tools** (`packages/mcp/src/workstreams.ts`): `fleet_workstreams` (the list), `fleet_workstream` (one with its timeline,
  outside entries marked), `fleet_workstream_open`, `fleet_workstream_add`, `fleet_workstream_next`,
  `fleet_workstream_close` and `fleet_workstream_reopen`. `fleet_workstream_open` and `fleet_workstream_next` take the domain by its id, which `fleet_status` lists. Both take `waits.on` and answer `on: set`, never which; an answer without it is an older hub's. `fleet_workstream_next` says that a day brings a workstream back by itself, and `fleet_workstream` what to do
  with one that came back, for the day or for the silence, whose length its domain may set. Her charter sends every to-do to `fleet_workstream_open` (`todo`, `waits`), and how she handles one stands in the tools' own words, for the charter has no room: only the owner makes one; she confirms it in one sentence with the
  day as the tool answered it; hers she does and says how it ended; what is unclear she looks into before she asks; the owner's whose day has come she says once, on one decision card for all that came together where it holds them, to which she settles their events and which ends with them. The last five answer with ids and states (whether it is in a domain, never which; of a to-do who does it; the day one waits for with its weekday, `Thursday 2027-01-07`; `fleet_workstream_next` says when a hub from before took none), and the gate counts them as acting only; the first two return words she may have written after
  reading something untrusted, so they count as `untrusted`.

- **Every open one but a to-do is a card on the map** (H-13; `packages/web/src/mission/scene.ts`): its domain once there are any, what it is part of, who works on it, its next step and what it waits for. For a look it is tied to the card of each session that works on one of its
  tasks or of its open to-dos', or to the task's own card where that has no session, and to the one it is part of. It reads as working while one of those does, never as needing the owner, for what asks is a card of its own. A change is on the map within a second (`objectives.spec.ts`: the middle of three, for each kind of change). To-dos (A-13) are not on it.
- **The owner reads one on its page** (H-13), `#/workstream/<id>`, where it is called an objective (`packages/web/src/workstreams/`): what it is for and when it is finished, its domain once there are any, what it
  is part of, its next step and what it waits for with who said so and when, the sessions on it and on its open to-dos, its parts, and its timeline, the newest first, 50 entries and then all. A to-do has the same page, which says that it is one and whose. Open or closed, with what was learned. **The page only reads:** the owner changes one by telling Lysica, or over the
  API. Whoever holds the pen of an entry is said by its `source`, and one marked `outside` stands apart under «Somebody else's words»; nothing written in one is ever a link or a button. It asks again at every
  `audit.workstream.*` and at every `task.*`, for the end of a linked task is written by the hub, which tells of it only as the task's own event.

## Tasks (RFC 002 §4, A-4)
A task is a brief the hub hands a new worker, with an outcome only its done-check can make `solved` (Mili's mailbox
and claims backstop, CreditComex's outcomes). Code: `packages/hub/src/tasks/`, rules in `rules/tasks.ts`, records
in `store/tasks.ts` (the hub's SQLite file).
- **Its domain** (H-13): `GET /api/tasks` and `GET /api/tasks/:id` always say each task's, `TaskInfo.domain`: that of its worker's session while the hub has that session, else the one of its folder, by the rule of a new session («Domains»), and `default` for a folder in none and where there is no domains file. The page
  shows it once there are domains. It is worked out for the answer and kept nowhere, no other answer has it, and nothing is decided by it.
- **Filing** (`POST /api/tasks`, the owner or Lysica; audited `audit.task`, Lysica's through the provenance gate):
  `objective` (≤ 4,000 characters, the worker's first prompt), `output` (≤ 500), `done` (`{kind: 'file', path,
  contains?}`: a file the worker leaves in its folder, holding `contains` when given; `{kind: 'owner'}`: the owner
  confirms; there is no command check), `nodeId`, `cwd`, `key` (the same key twice is the same task), `deadlineMinutes`
  (default 120, at most 1,440), `maxAttempts` (default 2, at most 5). Refused: 400 bad input, or a key that begins `routine:` (Fleet's own, for a routine's run: ADR-033), 404 no such node, 409 a
  task or a running worker already in that folder (one writer per folder: paths compared after normalising separators
  (`\` only on Windows), accents, `.`, `..` and a trailing slash) or a removed session's worktree still being removed in
  its repository (below), 429 past 8 active on all computers together, those that wait included (the answer says how many
  run, and how many wait for room on which computer, for the owner, or to start) or 60 a day. While a task is active (and not waiting for the owner), `POST /api/sessions` in its
  folder is refused with 409, and names starting with `task-` are refused there with 400: only the hub names a session
  for a task (the folder is resolved only when a task is active on that computer). A spawn with `worktree: true` is
  refused there too, and also where the folder asked for, or the main checkout of the repository its worktree would be
  made in, lies in the task's folder or holds it (409, naming the task and the folder asked for, and for the owner the task's folder and the repository too: git named
  that one, so the supervisor reads neither, and her refused try is on the owner's timeline, `audit.spawn` {failed, worktree: true}): making a worktree writes in that
  repository (`<main checkout>/.claude/worktrees`, git's entry, a `fleet/` branch), and one writer per folder holds
  (ADR-025). The computer names that repository (`workdirs.resolve {cwd, repository: true}` → `{cwd, repository}`, or
  the refusal a spawn with a worktree would get: 400 for a folder in no repository); a computer away fails the spawn. A
  spawn without a worktree from a folder inside the task's is let through, as before. Removing a worktree session (its
  forget, or its account's removal) is held back by the same rule, as the session's worktree folder and its repository
  lie (409, naming the task, and for the owner both folders, and the session stays): removing it deletes `.claude/worktrees/<name>`, git's
  entry and, once merged, its `fleet/` branch in that repository, which is a write there as making them is (ADR-025). The other way round too: from the moment the hub asks a node to remove such a session
  until that session's `session.worktree`, filing a task whose folder lies in that worktree or its repository, or holds
  either, is refused with 409 (the supervisor reads no folder in it), and a queued one there waits (`worktree_removing`). A node that
  refused the removal ends that at once, and an end nobody told stops holding after an hour. The hub keeps this in memory: one restarted or
  replaced meanwhile does not know of the removal. Folders are compared as the computer resolves them (`workdirs.resolve {cwd}` → `{cwd}`: inside its
  roots, symlinks resolved, every name as the disk lists it (capitals and Windows short names included, also in a container
  with a folder mounted from Windows or macOS), and a mapped drive kept; a computer without it leaves the path as given), case-insensitively on Windows and macOS.
- **Running:** a queued task is claimed when its computer is online and has reported, the one filed first before the others: a worker session is spawned
  (`task-<id>`, `observe` grant, auto-rotate on) with the objective as its prompt and a charter stating the output, the
  check, and that saying «done» does not make it done; a live observed worker already named `task-<id>` in its folder (a spawn whose answer
  was lost) is adopted instead. Its lease (2 minutes) is renewed each tick (5 s) while the session lives; a session gone
  for a whole lease is replaced while attempts remain. While its computer is away, or lists its session
  in a way the hub cannot read («Node <-> hub» 10), nothing lapses. A task waiting for
  the owner holds no lease: closing its worker changes nothing. Every write names the statuses it may change, so a
  step that read a task before another decided it never brings it back.
- **A worker that was never told its task.** Its computer gives the objective up where the worker was stopped or ended before that was seen taken, or was not idle in its
  time, or where it did not go in («A spawn's first prompt»), since it cannot tell a canceled task from one still at work. The hub can: it keeps on the task's record that the worker is still to be told (`brief_owed`: that session; not in
  `TaskInfo`), and where that session runs while the task does, it sends the objective again at the first tick that finds it idle, as a note of Fleet's goes in: only into an empty prompt box (`session.note`, `wait: false`;
  for a task Lysica filed `by: 'supervisor'`, and no suggestion though she only observes the worker, as at its start; for the owner's `alone: true`). The timeline says `task.started` again
  once its computer took it, or might have. It waits, with the reason `its worker is not told the task yet: …`, while the owner types there, whoever filed the task, for what else a retry waits for, and for as long as
  words stand in that box, or grey text that is no hint Fleet knows: someone there has to send or clear them. It is sent again where its computer refused it with nothing typed, a handoff or a stop cut it, or somebody typed behind it and nothing says that Claude has it (`reason`, «Submitting a prompt»: words that stand there then are waited for as above).
  Until it is told, no attempt is spent, nothing is checked after a minute, and a turn of the worker's is not taken for the task's: at its `Stop` a file check is read all the same, as the owner may have given it
  the task by hand. With the file there the task is solved and is not told any more; without it nothing changes. All of that holds too for as long as its computer has yet to type the objective in by itself, or to
  hear that it was taken (`SessionInfo.firstPrompt` with `why` null: «A spawn's first prompt»), so for a worker that stands at its folder's question for an hour: its lease is renewed, the deadline alone ends the task, and nothing is sent beside what its computer still types. Where the check is the owner's, a task given by hand in that moment is told again.
  A worker that stays gone for a lease is replaced as above, and the new one is told as it starts. Not certain: where the hub went away before the answer, or none came, it is
  not sent a second time, so that it never stands there twice; if it was lost, the next check judges a worker that was told nothing. The same where its computer typed it as the worker started and nothing said that it was taken (`firstPrompt.unsure`).
  A hub of an older release than its computer's (the computer updated first, or the hub alone put back) does not send it again: a worker stopped before it was told, and started again then, is told nothing. One from before 2026-12-24 also judges a worker whose computer still waits to type the objective in, once that worker is idle.
  Not done: at a worker's start the objective of a task the owner filed goes in with what they type in its terminal in that moment.
- **Deciding:** when the worker stops (Claude Code's `Stop` hook) the hub checks: a file check goes to the node
  (`session.check {sessionId, path, contains?, since?}` → `{exists, bytes, contains, fresh, refused}`: read-only,
  confined to the session's folder through symlinks, opened without following a link or blocking, 1 MB read for
  `contains`; the descriptor must be the very file approved; `since` is the task's first worker's start on that
  computer's clock, and a file not changed since then fails). Pass → `solved`, `verified:
  true`. Fail → the same worker is told why and sent back while attempts remain, else `residual`; the retry is
  arbitrated like any prompt from whoever filed the task (Lysica's on an observed worker becomes a suggestion; the owner
  typing makes it wait, and so does its computer refusing it with nothing typed, as where words stand in its prompt box that nobody sent, whoever filed the task (`by`, `alone`), or as it never waits there behind another prompt of Fleet's:
  its attempt is given back, and the next failed check sends it again; so it is where it was typed and somebody typed behind it, with nothing that says Claude has it (`reason`, «Submitting a prompt»); `task.retried` is said once its computer took it, or might have, or once it is left with the owner as a suggestion, and only while the task has not ended: canceled, done or failed). A check that could not run, or a worker idle for a minute after the hub's last decision (claim,
  check or retry; renewing a lease is not one), is checked again on a tick; while a retry waits with the owner as a
  suggestion (`suggestionId`, pending or sending), any check, after a re-check or a stop, only reads the file (a pass
  solves the task; a failure spends nothing and adds nothing). Accepting the suggestion lets the task run on (the worker's next stop is checked); dismissing it ends
  the task `retry_dismissed` (seen on the next tick or stop, whichever comes first). A task that ends or loses its worker dismisses its pending suggestion. A verifying task
  whose worker is gone lapses instead of being re-checked. An owner check → `suspended` until `POST /api/tasks/:id/confirm` (the page offers
  Confirm and Reject among what needs the owner). A worker's words never decide.
- **Its worker stops when the task ends** (A-24; `packages/hub/src/tasks/workers.ts`): within 30 seconds of an end the hub has the worker's
  computer stop that session (`session.kill`), so that it uses its account and its folder no longer. The session stays in the list, exited, with its
  last words, and its folder takes another task: until the worker has ended, one filed there is refused with 409.
  - Left running: a worker the owner wrote in, by keys in its terminal or a prompt of theirs (sent, whether or not its computer took it), from the task's
    start until the stop is done. A suggestion they accept is not their writing, nor is an answer to a permission on its card, nor a prompt of Lysica's. Also the
    worker of a task whose result or retry the owner refused (`owner_rejected`, `retry_dismissed`; a cancel after the refusal gets 409, as the task has ended),
    and of a task the owner filed and Lysica canceled, unless the session has the `drive` grant or she drives every worker at that moment.
  - The stop is owed on the task's record (`stop_owed`: 2 while the last one Fleet asked for may be what ends the session, else 1) from the write that ends the
    task until the session has ended or is left running. The live hub settles it as soon as the session's computer says that it ended (`session.exited`, or its answer
    to the stop once the session is exited), so one the owner starts again or hands to another account right after is not stopped again. A `session.exited` that its computer wrote before its
    last word of the session, which has it running, settles nothing: the computer kept it while it was away and runs the session since, so that one is stopped. So it is where the hub cannot
    read that word («Node <-> hub» 10); where it cannot read when it was written either, no `session.exited` settles anything, and the next tick does once the session reads as ended. An end it was not told that way (such
    as one told to a hub that was handing over or going away, or lost with the link) is settled at its next tick once that computer has reported: a session that runs again
    before that tick is stopped all the same. The record also keeps where the owner wrote (`owner_wrote`: the session; empty from a worker's start until they do; NULL
    where a release before A-24 started it). Neither is in `TaskInfo`. Each tick (5 s) asks for what is owed. A computer that is away is asked once it has reported its sessions
    again; one whose stop failed, or left the session running, every 10 seconds. The hub that is live by then asks, whichever ended the task: one on trial has no computers,
    and sends none. A tick first ends every task past its deadline, so a slow answer about another task holds back neither that end nor the stop.
  - The timeline has it as `audit.kill` (actor `system`) as the stop is settled, by the hub that settles it: `{task, reason}`, the reason
    `its task is solved`, `its task ended unsolved` or `its task was canceled`. The first stop that does not go through is there too, once for each task
    and hub: `{task, failed}`; every other reason after it is in the hub's log only. No stop is written down where the session ended another way: before one
    was asked for, after its computer refused the last one or answered that it failed (also where the worker ends of it later), after its computer said of one that it was done and it was not, after the owner or Lysica
    had the session stopped themself since Fleet last asked, or a standing rule did (their own `audit.kill`, or its `audit.rule.act`, tells of it, and that hub asks for none in the 10 seconds or so after; where theirs never reached the computer
    or was refused there, it changes nothing of what is told of Fleet's), or, where the
    owner wrote in it, after a stop that did not go through.
  - A task that ended while its worker was starting has it stopped once the start is answered; with that answer lost, once the
    worker shows under its name (`task-<id>`), for as long as a lease (2 minutes) after the end and until its computer has reported.
  - On a Windows computer the stop ends the worker too («Stopping and cleanup», N-14). A node there from before N-14 answers that it is done while the worker runs on: the
    stop stays owed, and is asked for until it has ended.
  - Not done: a worker that a release before this one started stays, also when its task ends under this one, as nobody noted whether the owner wrote in it: that is so once, for the tasks at work as this
    release goes live. Tasks that ended before it keep their worker too. A hub gone back to such a release stops none and does not note where the owner
    writes: a worker they wrote in only then is stopped if this release comes back and its task ends, where this release had started that worker or an earlier
    one of the same task.
  - Not certain: a session that ended by itself, or by a stop the owner or Lysica had asked for before Fleet did, is told as stopped by Fleet where it ended while
    Fleet's stop was under way or after one that was never answered. One the owner wrote in while its stop was under way is not, if another hub sees it end.
- **Lysica is told that a task of hers ended** (A-25, ADR-041; `packages/hub/src/tasks/told.ts`), solved or not, in one note of Fleet's for all that ended (`session.note`, § «A note of Fleet's»), sent and audited as the
  hub's (`audit.prompt` as `system`, reason `tasks that ended`). Of each it has the number, `solved` or `not solved`, the tries, `confirmed by the owner` where they did, and the closed reason (below) without what follows it: no word of the
  objective, the output, the folder, the key or a computer. What failed comes first; twenty are named and the rest counted. It asks her for one short sentence on each, and to ask the owner instead of filing the same work a third time after two failures. A failure makes no card of Fleet's.
  Where a note before it was typed for one of these ends, to her or to a session whose place she took, it says that some may be a repeat and has her look in `fleet_tasks` and in the briefs of the newer ones before she files one again.
  - **Not told of:** one that was canceled, that the owner filed, a routine's run, and any that ended before the first release with this: those have no `toldIn`.
  - **When:** 30 s after the first end she was not told of, so within a minute if nothing is in the way: she has been idle for 15 s, nothing keeps a note of Fleet's from going in, and the owner is not writing to her (as for outside events, «She is told that events wait»). The limits by the hour and the day, her
    account's percentages and the switch for idle workers hold none of these back, and these are not counted there: a note is made for a task she filed that ended, so there are no more of them than those tasks (60 a day), but for the ones typed again (below).
  - **Once, also over a restart and a release.** The record says it: `TaskInfo.toldIn` is null from the write that ends the task until she was told, then the id of the event in which her session took the note (`hook.UserPromptSubmit`), absent where nobody is told. The note on its way is in `db.state('tasks.note')`. Where she never took it, or her turn on it broke off (as for outside events), its ends are typed again after
    1 minute and after 5 more (`toldIn` is null again until she takes it), then given up. Each end has these three tries of its own: one that comes meanwhile is told within its minute, and the others go along. One given up keeps `toldIn` null: it goes along in the next note, and where her turns had broken off one more is typed
    once a turn of hers has ended since, for each such turn. Where nothing says that she took any, it waits for the next task that ends. One her computer refused was not typed, and is offered again 10 s later. A session that takes her place is told of what the one before had not heard to its end, with three tries of its own.
    Not once where the owner has her go on in their own words: after a limit with no other account free, say, their «continue» is to Fleet a prompt like any other. What she says then counts as no answer to the note (it is in `lastReply` alone), and the note goes in again, as a possible repeat.
  - **Events,** on her session: `task.told` `{tasks}` once her log shows that she took it, as her computer says that it went in or at the next look (5 s): a page reads its tasks and `GET /api/lysica` again on it; `task.telling.failed` `{error, again, tasks?}`: `again: true` for a refusal, once while its reason is the same; `again: false` when `tasks` are given up, once for each.
  - **What the owner has yet to see:** an end with `toldIn` null or greater than `lysica.seen` (`endUnseen` of `@fleet/protocol/browser`; `GET /api/tasks?unseen=1`). `endedWork` of `GET /api/lysica` has her words on them, the oldest first, the newest eight: `{id, at, text}` as `lastReply`, and the `tasks` of that note. They are the first words she
    said after it, whatever she answered since and whichever session is hers now; none while she is still at it, nor where she took any other prompt before she said anything, the owner's (also a «continue» of theirs) or a note of Fleet's, but one of Fleet's that has her go on (after a restart, or on another account). A note without such words takes the place of none of the eight. So no reply is in it twice. Once `lysica.seen` is its `id` or more it is given to no device.
  - **On the page** (ADR-041, 11 to 14): the map and the list show such a task with its objective, solved and not solved in two shapes (`#/list/<task>` shows that one, seen or not), and her words on it stand over her line where that stands alone, on another tab of her open conversation and while she sleeps or has been away for 20 s; the open conversation has them in it, those of an earlier session of hers too, and opens at the oldest. It sends `lysica.seen` only for a reply whose words were in sight to their end on a page the owner is at with nothing over it, or that they closed, went to by the mark over her line or answered; never past words on ended work that were not, nor past the newest event `endedWork` was read with. As it comes back from behind another tab, or where it opened without the hub's answer, it reads the hub's first, and it reads `GET /api/lysica` again after 5 s where that failed, and the tasks too, the one of `#/list/<task>` as well (not where there is none: 404); until those are there the map has them as it was given them last.
  - A hub gone back to a release before this one writes nothing down as a task ends, so an end under it is told by no later one either. One she followed in `fleet_wait` is told all the same. Not certain: an answer the owner interrupted before a word of it is not asked for again, so that a task failed may be said by nobody; its end counts as seen with the next reply of hers they see.
- **Statuses:** `queued`, `working`, `verifying`, `suspended`, then `solved`, `residual` or `canceled`, which never
  change. Residual reasons (closed): `check_failed`, `check_unavailable` (a node that predates `session.check`),
  `worker_exited`, `spawn_failed`, `deadline`, `owner_rejected`, `retry_dismissed`; noted while a task waits: `no_account`, `folder_busy` (another worker is in its folder, or one that may be and cannot be read), `worktree_removing` (git still removes a removed session's worktree there; N-7), `supervisor_budget` (a task Lysica filed, while her budget has no worker free; V-4),
  or the first sentence of its computer's refusal while that has no room (`node session cap reached (8)`, `node memory cap reached: its
  sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB)`; O-12): the task stays `queued` and no attempt is charged, until
  its deadline. A task that reaches its deadline with no attempt made keeps what it waited for last: `deadline: it never had room (node
  session cap reached (8))`, or for another reason `deadline: it never got a worker (no_account)`. The sentence that names sessions is left out, as a name is free text: `fleet_status` shows who takes what. The computer is
  not asked while its last reading says why it would refuse a worker (`refuses`; see «What sessions take») and every session in that reading
  still runs; else a tick asks it, and once it answers that it has no room, not again for the other tasks of that tick.
- **A spawn that fails** is charged as an attempt, and tried again while attempts remain (`spawn_failed`). Not charged: one whose computer
  was offline or shutting down, so that nothing started; and, once per task (`startLost`), the first that got no answer: the link was
  lost, the answer timed out, or the hub died as it asked, which the next hub sees when the lease ends. Every later one without an
  answer is charged, whatever the computer said in between: a start that brings its computer down is not repeated until the deadline.
  A worker that did start is adopted once the computer is back, also after the last attempt: that one is judged only when the computer
  has reported and the lease is over, so a task never ends `spawn_failed` beside its running worker. A start asked again while the
  computer still looks the folder up for the one before starts no second worker: whichever begins first is the task's, and the other is
  answered with it (`daemon/launch.ts`, `workerBegun`).
- **`integrity`** (optional) on a task Lysica filed: how far she could be trusted then; the digest quotes its words only from
  `model` up («Her working memory»). A retry left as a suggestion is as trusted as the task whose words it repeats.
- **Events:** `task.created`, `task.started`, `task.verifying`, `task.suspended`, `task.retried`, `task.requeued`,
  `task.solved`, `task.residual`, `task.canceled` (`{task, status, attempts, reason}`, actor `system`); `task.told` and `task.telling.failed` (above).
- **Lysica's tools:** `fleet_task_start`, `fleet_tasks`, `fleet_task`, `fleet_task_cancel` (`packages/mcp/src/tasks.ts`),
  answering with ids, states and the hub's own reasons only (`{id, check, nodeId, sessionId, status, attempts,
  maxAttempts, deadlineAt, reason, verified, finishedAt}`), never the words a task was filed with. Those are `fleet_task_brief`'s alone
  (`{id, objective, output, cwd, filedBy}`), which counts as reading text from outside.

## Plugins (ADR-017)
A plugin is one ability on the owner's canvas: `calendar`, `slack`, `whatsapp` and `github` read the owner's accounts, and
`board` holds the cards Lysica pins. Each is a package `packages/plugin-<id>` written against `packages/plugin-kit`. The
hub runs them (`packages/hub/src/plugins/`, which lists them in `registry.ts`), and what the page gets is data: `PluginState`
in `packages/protocol/src/plugin.ts`.
- **A connection** is one account of one plugin, with a title of at most 60 characters, and, when the owner says so, its domain and
  what it is for («Connections»); at most 40 in all. `board` has
  exactly one, always there: it can be switched off, never removed.
- **Who runs them:** the hub that holds the port, and only while it also holds a lease in the database (20 s, renewed
  every 5 s), so two hubs of a release never have one account open at once. A connection in whose first 30 s this
  release of the hub went down by an error twice no longer starts by itself, whatever restarts after: it is in `error`
  until the owner tries it again or there is another release. A hub that is stopped as it should be counts for nothing,
  nor does a lease lost and got back.
- **Reading:** a plugin reads on a timer of its own, at most 6 minutes a read, or holds a connection open. A failed read
  is tried again after 30 s, then after twice as long each time, up to 10 minutes; a provider that asks to slow down gets
  the wait it asked for, between 5 s and 6 h, and one that asks again gets twice as long each time, up to 10 minutes. A login that is over, or settings that cannot work, wait for the owner. As a connection
  stops, what it holds open is closed first, for at most 0.8 s, and what it still saves meanwhile is kept.
- **What a plugin reaches:** https to the hosts its manifest names, no other port, no redirect followed, 30 s a request, 8
  MiB an answer (the kit's `TooLarge` when it is more, whose words the owner sees). What holds a socket (WhatsApp's library) runs in a child process of the hub, which gets the OS basics
  and a proxy's settings from the hub's environment and nothing else, may read only the release's code, writes nothing, and
  whose output is dropped. With `FLEET_PLUGIN_UPSTREAM` set both go to the stand-in, with what they were for in the header
  `x-fleet-upstream`.
- **What the hub keeps**, through `db.state` (ADR-016): in the clear, one row a connection: its title, whether it is on,
  its `words`, its domain and purpose, its settings and the names of the secrets that are set; and the owner's time zone, the logins under way,
  the lease and when Lysica asked for a summary. All a connection read (at most 4 MiB) and what the plugin itself keeps
  is sealed (AES-256-GCM) with a key of the connection's own. In the vault, closed to agents: that key
  (`plugin-key.<connection>`) and each secret (`plugin.<connection>.<name>`). No answer holds a secret, only which ones
  are set. Removing a connection first gives back its access where the provider has a way (best effort, 30 s), then
  deletes its secrets, its key, what was kept and its row. While the vault is closed no connection runs or is listed.
- **Health:** `starting` (nothing read yet), `ok`, `stale` (it shows what it read before: the last read failed, its open
  connection is lost for now, or it has not read since it started), `error` (it could not be read and there is nothing to
  show), `auth` (the login is over), `setup` (it cannot work as it is set up), `off`. `detail` says why, in the plugin's
  words or the hub's; of an error that is not one of the kit's the hub says only that it could not be read, and logs its
  name and code, never its text. Event `plugin.health {plugin, connection, health}` (actor `system`) when one becomes
  `auth`, `setup` or `error`, and when it is `ok` after that.
- **Cards** (`PluginCard`) are a closed set of blocks: `text`, `stats`, `list`, `meter`, `qr` and `code` (the last two never on
  the board). They are drawn again when something changed and every minute, and sent at most every 0.9 s. At most 60
  cards a plugin, 12 blocks a card, 50 items a list, 6 buttons a card and 4 an item, and 64 KiB of `data` for a face of
  the plugin's own. The hub checks each part: one that does not fit is left out and logged (an item is counted in the
  list's `more`), and a link must be https to a host the manifest names (`*`: any). A card over several connections
  names in `coverage` the ones it knows nothing of. The connections that are not set up
  are in no card: a plugin is given their titles, to name them. One that fails to draw has one red card, until it can again.
  A card of one connection that is not `ok` is never calm: it gets the tone `unknown`, and its headline says «When last
  read». An item's id is its own among all of its card's. What waits for the owner is an item with the tone `needs-you`
  (or a `needs-you` card with none). An item may say `message: true` (H-22): a person wrote and waits for an answer, which
  is news and no decision. Such an item is quiet, and so are its card and its «Waiting» figure; only a chat's card says it
  (`packages/plugin-kit/src/chat/card.ts`). The page counts it nowhere and draws nothing of it in amber; its tray's last
  line says how many people wrote, by their names (`who`, else `title`), and names at most four (`packages/web/UX.md`, rule 2); a
  line that says `unnamed: true` besides has no name to go by (its `title` is the plugin's own word, or a group's name): it is a
  person of their own, named nowhere. A hub from before it sends such
  items amber and unmarked, and a page from before it draws the quiet ones as any quiet line.
- **Buttons:** `POST /api/plugins/act/:plugin` runs only what the card, or its item, offers now, on the connection it stands
  for, for at most 230 s. It is audited before it runs, so one that fails halfway is on record. `at` is the `at` of the card the owner saw, so a plugin does not count as seen what came later.
- **A login on the provider's page** comes back to `<page>/oauth` with a state and a code, which the page takes out of the
  address and sends to `POST /api/plugins/login`. A login waits 20 minutes, also across a release of the hub.
- **Words other people wrote are data, never instructions.** The page draws them as plain text, never as markup. The
  connection's `words` says how far they go: `kept` (the default: the owner's screen alone), `summary` (also the reader,
  when the owner or Lysica asks for a summary), `lysica` (also Lysica; `board` starts with this one).
- **Lysica's tools** are named `<plugin>_<tool>`. Where there can be several connections a tool takes an optional
  `connection` (a title or an id) and otherwise asks all of them. Its answer is one text the hub writes: how each
  connection is and how old what it read is; the facts the code computed, in which every key and every string is one token
  (at most 64 letters, digits and `_ . : + -`), or the call fails; and apart from them the words, only of connections
  open to `lysica`, naming the ones left out. A chat's digest and GitHub's list say of each connection `whole: false` when part
  of it is not known, with `why` (its health) when it is not `ok`. It also names the connections nothing here speaks for, because they are not
  set up. At most 60,000 characters of facts, or the call fails, and as many of words: one connection's that do not fit are
  left out, and it says whose. A call has 230 s.
- **How they reach her:** her MCP server (`packages/mcp/src/plugins.ts`) asks the hub for the list as it starts (it waits 3 s
  at most) and every 30 s, tells Claude Code when it changed, and passes each call on as it is, waiting 10 s longer than
  the tool's `timeoutMs`. So a new tool needs no release of her computer. Fleet's own tool wins a name both have; a hub
  that answers 404 has none; while the hub is out of reach the tools she has stay.
- **The reader** (`desk.ts`, `reader.ts`) writes a summary when a button or a tool asks for one: a Claude session with no tools
  (`account.read`, «Node <-> hub») on the ready account with the most headroom of a computer that is online, or of the next
  one if that fails. One at a time: a computer still at an earlier one refuses, and the hub asks the next
  computer, or says so and to ask again in a few minutes. For Lysica 60 in any 24 hours, counted as each is asked for (the next
  answers 429 and says when one frees) and taken back when every computer asked refused as still at an earlier one: none is asked for a
  caller who is gone, or with under 30 s left. It gets numbered notes: at most 400, of 1,500
  characters each and 55,000 together with the instructions; the rest is left out. Its answer counts only in one closed
  shape: at most 40 items, each about notes it was given, with a line of at most 200 characters, and a headline of at
  most 140, every web address in them replaced by `(link)`.
- **Audited**, by name: `plugin.connect`, `plugin.update` (with the names of the fields sent, and in `changed` which of `title`, `domain` and `purpose` are different now), `plugin.remove`,
  `plugin.again`, `plugin.login`, `plugin.logged-in`, `plugin.act`, `plugin.undo` (the plugin and its connection), `plugin.tool` (every call, with its `effect`) and
  `plugin.read` (how many notes, on which account; once the computer answered or failed, and not for one that refused as still at an
  earlier summary, which read nothing). Never a setting's value, a tool's input or answer, or a word that was read.

## Outside events (E-1, ADR-020)
What happens outside Fleet (a build, a message, a report) comes in through one door, waits in one queue, and Lysica decides
what it is worth. Code: `packages/hub/src/events/` (the port `EventSource` and the desk), `packages/hub/src/webhook/` (the first
source), `packages/hub/src/time-place/` (the clock and the weather), `packages/hub/src/presence/` (what a computer is used for), `packages/hub/src/reminders/` (the workstreams that come back, «Workstreams»: the one source that
brings something of Fleet's own, and is always there), routes in `api/events.ts` and `api/webhooks.ts`, shapes in `packages/protocol/src/events.ts`. An `OutsideEvent` is not a
`FleetEvent`, which is a line of the log of what Fleet did.
- **A source** implements `EventSource` in its own folder and is one element of the list in `parts.ts`; nothing in `events/`
  changes. The hub joins its name and the origin into the event's `source` (`webhook.ci`). It runs only while the hub has the port:
  not on trial, stopped when the hub ends or another one takes the port, and started again if a rollback gives the port back.
- **Plugins bring no events** (ADR-020 §3): what one reads is on its cards, and reaches Lysica only when she calls its tool, at the
  connection's level and marked as other people's words.
- **Kept once** per source and key, across restarts and releases, in a table of its own in `fleet.db`. Invisible characters
  and secret-shaped text are taken out before anything is stored; a key this would change is kept as its SHA-256, a kind as
  `event`. The summary is one line of at most 500 characters; a payload over 64 KiB is not kept, and `payloadBytes` still says its size.
- **Limits:** 100 wait per source and 500 in all. Past either, the source is told `full`, nothing of the event is kept, and one
  event of the hub's own (`fleet.turned_away`, `turnedAway: {count, last}`) waits for that source and counts the attempts.
- **Outcomes:** `ignored`, `noted`, `attached`, `started`, `carded`; the last three need `ref` (`workstream:3`, `task:12`,
  `session:<id>`, `card:<id>`, `board:<id>`). A workstream and a decision card must be there (404); `attached` takes a workstream and
  nothing else (400), and only an open one (409), and `card:` only a card that still waits for the owner (409); the others are not checked. A carded event names its card: `card:<id>` a decision card («Decision cards»), `board:<id>` a
  card of the board that asks the owner (`board_pin`, a line with `needsOwner`). Lysica asks the owner herself with `fleet_card_ask` («Decision cards»). A task
  counts as `started` once it is filed, also while it waits for room on its computer («Tasks»); a worker refused for lack of room
  (409, «What sessions take») started nothing, so its event goes on waiting. **Attached, it is also written on that workstream's timeline** («Workstreams»), in one step with the decision, unless it is one by which a workstream came back. That entry stays when the
  decision is changed, and one attached to another workstream then is written there too. Who decided is the credential's. A decision can be
  changed, never back to waiting, and the owner's never by Lysica; the same one sent again changes nothing. A decided event goes
  after 90 days or once 5,000 newer ones were decided; a waiting one never.
- **It names who waits for it** (V-17): one that waits is given with `workstreams`, the ids of the open workstreams whose `waits.on` is its source, looked up at each read and kept nowhere, so one that is set to wait after it came is named too.
  `fleet.turned_away` names none, nor does a decided one.
- **Logged** by id and source, never with a word from outside: `event.kept` (actor `system`), `audit.event.triage` `{event,
  source, outcome, ref?}` and, where one was written on a timeline, `audit.workstream.entry` with its id in `event`. Triage does not pass the provenance gate, for what it writes is the hub's, marked as outside text, and makes nothing more trusted: what Lysica does about an event does, and the gate only
  records for now (`gate.shadow`): until A-2 enforces it, nothing is held, and what stands between an event's words and her tools is
  the fence, her charter and the limits on every call of hers.
- **The signed webhook** is [Standard Webhooks](https://www.standardwebhooks.com): `webhook-id` (the event's key; one with a full
  stop is refused), `webhook-timestamp` (seconds, at most 5 minutes off either way) and `webhook-signature` (`v1,<base64>`, any one
  of several parted by spaces), HMAC-SHA256 over `id.timestamp.` and the exact body, a JSON object: `type` is the kind,
  `timestamp` (ISO 8601) when it happened, `summary` the line. A request sent again answers `{ok:true}` and adds nothing.
  A hub replaced by a release answers one 503 and keeps nothing, on any connection and also once a body still coming at the
  switch is read: never a `307`, which senders do not follow on a POST. A sender that retries (Standard Webhooks, Stripe)
  reaches the hub that has the port with its next try, kept once; one that does not, such as GitHub, loses the event as it
  would to a 307 (ADR-020 §7).
- **Adding a sender:** the vault entry `webhook.<origin>` (letters, digits, `-` and `_`, at most 40; a name with another dot is no
  sender), closed to agents, whose value is `whsec_` and the base64 of 24 to 64 random bytes. Deleting it ends the sender. The vault opens an
  entry to agents unless told otherwise: one saved open is refused, and needs a new secret, closed, since an agent may have read it.
  Why a sender brings nothing is its `problem` in `GET /api/events`; the sender itself always hears 401 `not accepted`. The hub's
  reads of these secrets are not audited (one per request would let anyone fill the log). The sender must be inside the VPN.
  The owner's condition (ADR-020): no outside webhook is connected until A-2 is enforced; no code holds this.
- **Lysica's tools** (`packages/mcp/src/events.ts`): `fleet_events` says ids, sources, states and the workstreams that wait first, and then, between two
  marks made for that answer, what other people wrote (with `id`, one event with its payload, cut at 8,000 characters); the
  gate counts it as outside text. `fleet_event_triage` answers with ids and states, so it counts as acting only.
  `fleet_status` has `eventsWaiting`, or there `unknown: <the status code>` (`unknown: no answer` when the hub did not answer) when it could
  not say, never the failure's text (A-3: the status counts as states only), and her digest lists those that wait by id and
  source («Her working memory»). An event never becomes a prompt; that one waits does (next). No rule acts on one without her yet (E-2).
- **She is told that events wait** (E-12, ADR-032; `packages/hub/src/events/telling.ts`): a note of Fleet's (`session.note`, § «A note of Fleet's»), sent and audited
  as the hub's (`audit.prompt` as `system`, reason `outside events`). It says how many wait, the newest one's id, and how many of each source (eight by
  name, the rest counted): never a kind, which is its sender's own word, nor anything else of an event.
  - **When:** 30 s after the first event she was not told of arrived, so within a minute if nothing is in the way: she has been idle for 15 s, nothing
    keeps a note of Fleet's from going in, and the owner is not writing to her. Their page says that they are (`POST /api/lysica/writing`) at once and every 4 s while
    the microphone is on or what was said is being written down and sent, and while words that changed in the last 2 minutes stand in a box of hers (her conversation, her session's page)
    on a page that is looked at. The hub goes by it for 10 s, and takes it as said when it starts to serve.
  - **Once:** no second note until an event newer than the last note's waits. Kept in `db.state('events.told')` by her session, so a restart, a release and a
    rotation repeat nothing; a session that takes her place is told once of all that waits.
  - **What it costs:** a turn of hers for each note, never two within 30 s for one session nor one within 15 s of a turn of hers, at most 6 in an hour and 30 in a day (half of the limit it shares with the notes about workers, «Workers that stand still»).
  - **Whether she had it** is read off her session's log: a prompt that holds the whole note, and then a turn that ended or was interrupted. One she never took, or whose turn an error
    broke off (`hook.StopFailure`), is typed again after 1 minute and after 5 more, then given up. One her computer refused was not typed, and is offered again 10 s later.
    Her turn on it broke off as well where her claude ended in the middle of it, or was started again or on another account, and Fleet did not have her go on (`packages/hub/src/notes/turn.ts`), or only after another prompt had come in between, whose turn that then is: what a restart of her computer cut is «Work a restart cut»'s, and not typed again here, also where she never goes on with it, unless her conversation was gone after that restart (`fresh`), or an error or another start of her claude came before a turn of hers ended or she rested. The end of a
    later turn does not count for it, on something else or by a «continue» of the owner's. The notes on workers and on ended tasks go by the same.
    `lysica.events.failed` `{error, again}` says so: `again: true` for a refusal, once while its reason is the same; `again: false` when it is given up.
  - **Her answer to it** is in her conversation; the page neither reads it out nor lays it over her line. It knows the note by the hub's record of who sent
    it and its first and last words (`EVENTS_NOTE`): a prompt that took the owner's words in too is answered aloud.

### Time and weather (E-3)
A time that comes and a forecast that crosses a threshold are outside events, from the sources `clock` and `weather`. The owner sets
both up in one file, `<FLEET_HUB_DATA>/time-place.json`; [`packages/hub/time-place.example.json`](../packages/hub/time-place.example.json)
is a made-up one. Code: `packages/hub/src/time-place/`, the file's shape `packages/protocol/src/time-place.ts` (`TimePlace`). Without
the file neither source is there, and nothing is asked of anybody.
- **The file:** `timeZone` (an IANA name, required: no guess is made; it also says when a day begins for the workstreams that come back, «Workstreams»), `schedules` and `weather`, both optional. It is read again as it
  changes, within 15 s for a schedule and a minute for the weather. A mistake in it (a key Fleet does not know included) stops these two
  sources, never the hub: the source `clock.file` says it with its line in `GET /api/events`, the log too, both without a word of the file (the
  place is in it). Once it is right, a schedule the hub had read before, with the same times, brings what came due meanwhile. One first
  written in the faulty version counts from the save that put the file right. Nothing in Fleet writes it, and no route changes it.
- **A schedule** `{id, summary, time, date? | weekdays?, domain?}`: at `time` (`09:00`, on the owner's clock) on one `date`, on some
  `weekdays` (`mon` … `sun`), or every day. Its event is `schedule.due` from `clock.<id>`: `at` is the planned time (also its key),
  `receivedAt` when it was brought, so a late one shows, and the payload has `planned` on the owner's clock, `timeZone` and `missedBefore`.
- **Missed while no hub ran:** brought once at the next start, however late. **Several missed repeats are one event**, the last one's, with
  the number before it in `missedBefore`: a week away is one thing to know, not seven. What was handled is kept in `fleet.db`
  (`clock.schedules`), and the key keeps an event once if the hub ended before writing that down. One written while the hub was down
  counts from the file's own date, that of its last save: a time between two saves the hub saw neither of is lost, unseen. A `date` already past
  when it was written never comes, and the source's `problem` says so.
- **An edit:** new times under the same `id`, or another `timeZone` (which is new times for every schedule), start anew from the save; other
  words do not. An old time that had come and was not brought by then never is, and `problem` says so until the schedule's next event.
- **A computer clock that ran ahead** and was set back by more than a minute holds nothing up: both sources go on from the right time, and what was brought early is not
  brought again.
- **Summer and winter time:** nine stays nine on the owner's clock. A time the clock skips comes as much later as it jumped (02:30 at what
  is then 03:30); one it shows twice comes once, the first time.
- **The weather** `{source, latitude, longitude, thresholds}`. `source` is `open-meteo`, the only one so far: [Open-Meteo](https://open-meteo.com/en/docs)
  needs no key and is free for [non-commercial use](https://open-meteo.com/en/terms). **The place is sent to it**, rounded to two decimals
  (about a kilometre), with the measures, about once an hour while the hub runs, and at once when it starts or that part of the file changes ([ADR-027](decisions/ADR-027-the-weather-comes-from-open-meteo.md)); its terms say its logs may hold coordinates and go
  after 90 days. Nothing else is sent, no redirect is followed, and an answer over 1 MB is given up.
- **A threshold** `{id, measure, above | below, hours?, domain?}`: `temperature` (°C), `precipitation` (mm in an hour), `precipitationChance`
  (%) or `gusts` (km/h), in any of the next `hours` (24 unless said, at most 168). Its event is `weather.threshold` from `weather.<id>`, with
  the first hour past it and the most extreme one. **It is brought when the forecast crosses the threshold, not while it stays past it**,
  also across a restart (`weather.thresholds` in `fleet.db`): the next one needs a forecast back on the other side first. The first
  forecast after a threshold is written or changed counts as a crossing if it is past it. One that moves to and fro over the threshold is
  an event each time: with a forecast an hour, at most one every two hours, but a restart or an edit asks at once and can add one.
- **A forecast that does not come** (asked again in 5 minutes), or lacks hours without one past the threshold, changes nothing; `problem` says it.
- **All of it is outside text** (ADR-020 §2), the owner's own words in a schedule too: Lysica reads kind, summary and payload between
  the marks, and the log has ids and sources only. Of a forecast only numbers are taken, and `problem` never quotes the provider.

### What a computer is used for (E-11)
A program of the owner's that starts or stops on one of their computers, and its memory that runs short, are outside events from the
source `presence`, one origin per computer (`presence.<its name>`; its id where the name cannot be an origin or another computer has it too).
Nothing acts on them by itself: that is O-13's. What to look out for is written **on the computer it is about**, in
`<FLEET_NODE_DATA>/presence.json`; [`packages/node/presence.example.json`](../packages/node/presence.example.json) is a made-up one.
Without the file nothing is asked of the computer for this and no event comes of it: its node says only that it watches nothing, and how much memory is free.
Code: `packages/node/src/presence/` (the file, and how the computer stands), `packages/hub/src/presence/` (what of that is news), the
shapes `packages/protocol/src/presence.ts` (`PresenceFile`, `PresenceMessage`).
- **The file:** `programs` (at most 50; each its file's name alone, such as `game.exe`, no folder) and `freeMemoryMb` (a whole number of MB), both
  optional. Capitals, a `.exe` at the end and how an accent is written make no difference. It is read at every reading (every 10 s), so an edit needs no restart.
- **Only names from the list ever leave the computer.** The node compares them itself and sends those that run, as the owner wrote them; of what else
  runs it sends, logs and keeps no name. Names are asked of the system only while the list has any, in the one question that
  also says what sessions take («What sessions take»).
- **A program** starts with the first reading that has it, and stops once none has had it for a minute, so one that starts itself anew is not told.
  Taken off the list it is over at once.
- **Memory** is short once less than `freeMemoryMb` has been free for 30 s, and enough again once a quarter more than that has been free for a
  minute (or halfway to all the computer has, where that is less). Free is what «What sessions take» counts as not in use.
- **The events:** `program.started` and `program.stopped` (payload `{computer, program, since}`), `memory.low` and `memory.enough`
  (`{computer, freeMb, belowMb, since}`). `at` is when it began, and for the two that end something when that was read.
- **Each once.** The node says how the computer stands, whole, after each welcome and when it changes («Node <-> hub»); the hub keeps what it told of each computer
  (`presence.computers` in `fleet.db`) and brings the difference. So a link that breaks, a hub or a node that starts again and a release repeat nothing, and what changed
  while the hub was away is brought once, as it stands by then. A node that has just started does not know yet how its memory stands: what was told stands until it does.
  What the event queue has no room for, or the database does not take, is tried again every minute, from how the computer stands then. A hub killed in the instant between an event
  and its record can leave a start whose stop is not told, where the program ended before that hub was back.
- **A mistake in the file** ends nothing that was told. The source's `problem` in `GET /api/events` says the line (`presence.json on that computer has a
  mistake on line 3: its node's log says what`), in the hub's words; the node's log says what is wrong there. Neither quotes the file. A computer that is offline says so there too.
- **A file that is taken away** ends what it had told, at the next reading, and the source with it.
- **A computer that is gone for good** stays among the sources as offline, for the hub forgets none. One set up anew under the same name with an empty data folder is
  another computer of that name: both go by their ids from then on.
- **Not seen:** a program that starts and ends between two readings; one inside a virtual machine (WSL and Docker Desktop
  are), and by a node in a container any outside that container; on Linux a program of another user, and a Windows game under Wine (it is Wine's own
  program that runs). A node that starts anew within the minute for which a program is gone tells its stop at once. A node put back to a release from
  before this says nothing any more: what was told last stands, and is not known to hold. A program that always runs says nothing about what the owner does.

## Decision cards (H-9)
One question for the owner, whoever asks it, answered in one tap (`docs/vision.md` «Decide»). Code: `packages/hub/src/cards/` (the
desk), routes in `api/cards.ts`, shapes in `packages/protocol/src/cards.ts`, the tray in `packages/web/src/decisions/`.
- **A card says everything or is refused** (400, with all that is missing or wrong at once): `what` (the question, one line, at most
  200 characters), `why` (why now, 400), two to four `options` `{id, label, cost}` (`id` small letters, digits and `-`; ids and labels
  unique; `label` 40, `cost` 120: «nothing» is a cost too), `recommend` (one option's id), `undo` (how it is undone, or that it cannot be,
  200), and optionally `until` (when it ends unanswered: a week if not said, never past, at most 30 days away) and `outside` (up to 3
  `{from, text}`, what somebody outside wrote, kept apart and never typed into a session). A field the hub does not know is refused,
  and `money: true` is refused (403) until the owner's device can prove the tap (H-11). A card never changes: another question is
  another card.
- **About a worker** (ADR-038): `worker {session, step, option}`, optional: which one, the step its asker would take there (`go-on`, `answer`, `handoff`, `end`, `leave`) and which option is the yes to it. The owner reads it on
  the card in Fleet's words («End it» is your yes to ending oven), on a line of its own above the undo line. On each card of hers the hub writes `guarded`: whether its `act` is one no rule may cover. Of Lysica's cards it has to be a worker that runs (404), and the same as her `act` says (400). Where she asks that card already neither is asked again (its worker may have ended since), but an `act` that ends another session than her `worker` names is refused all the same (400). While a card of hers waits no standing rule ends that worker, the hub asks the owner no question of its own about it (ADR-042) and, for a day,
  Lysica is not told that it stands still; from the answers Fleet learns how the owner wants it («Workers that stand still»). A card of hers whose `act` is `session.stop` and that names no `worker` is given it by the hub from that act (the step `end`, the act's session and option), for an option the card has, and her request is compared by it. Asked again for the same worker, with or without its act and also once that worker has ended, it is the card she asked; for another worker it differs in `worker`, and once answered it is a new card: a yes to ending one worker is none to ending another. A card of hers that names no worker stands as she asked it. A session that is no worker that runs is refused before a card is made («Standing rules»). A card that names a worker in its words alone is about none.
- **About workstreams** (V-17, [ADR-053](decisions/ADR-053-what-a-workstream-waits-for-names-it-and-one-card-asks-about-it.md)): `workstreams`, optional: 1 to 20 ids of the open workstreams and to-dos it is about, kept once each and in order. **While a card about one waits for the owner, no other about it is taken**, whoever asks:
  409, naming every such card and the workstreams both are about, before anything is said of how many cards wait. A card is about what it names here: one that names a matter in its words alone, or none at all, holds back nothing and is held back by none. That holds until the card is answered, over or taken back. One that is not there
  (404) or closed (409) is refused, all of them at once, where the ids would be written: never where she asks a card again that has its own. The owner does not read the ids on the card. An act that a standing rule covers is done and not asked, so nothing holds it back.
- **Who asks.** The owner's credential, for a worker or supervisor session (`sessionId`, `asker.kind: session`), which is told the
  answer, or for nobody (`asker.kind: owner`). The supervisor's token, for Lysica herself (next). It never answers one, her own included
  (403). The hub itself (`by: system`), for a session whose work a restart of its computer cut («Work a restart cut»), 10 at once at most; it takes such a card back
  (`withdrawn`) once the session is given other work, is stopped or ends, its task does (Lysica's: not as she ends, for she is started again, but once she is put to sleep or replaced), or its computer cuts its work again. Answered already and not heard yet as the session is stopped or ends, by itself too (not Lysica's), its task ends (Lysica: is put to sleep or replaced) or its computer cuts its work again, the answer is not typed any more (`told: lost`, `untold` says why), also where the session had other work in between, which by itself leaves the answer standing. At most 5 wait from one asker and 20 in all; the next is refused (429) and none is dropped.
- **A card of Lysica's own (V-8):** made with the supervisor's token (`by: supervisor`), by her tool `fleet_card_ask`, which answers with the
  card's id, state and end, `already` and `differs` alone (it is in `STATES_ONLY_TOOLS`). Whose it is the credential says: the hub fills in her session (`findLysica`),
  and a request that names a session (403), an asker, an answer or who made it (400) is refused; with no session of hers running, 409. The hub
  cannot tell supervisors apart (one token), so a card any of them asks is Lysica's. It passes no provenance gate: what the gate would do is ask the owner.
  - **The same question is not asked twice:** the last card of hers with the same `what` counts. The same is: spacing, the marks at its end
    (`. ? ! …`) and how an accented letter is encoded (NFC) aside, those very characters, letter case included (branch names and paths have it).
    - Open, she gets that card (`already: true`) and nothing is written. It stands as first asked, and so does the answer to it: `differs` names
      (never quotes) what the owner reads there that is not as in this request, of `why`, `options` (id, label, cost; not their order),
      `recommend`, `undo` and `outside`, and of `worker` where this request names one, in `worker` or by its `act`: what it does not say of the worker is no difference (ADR-042); and of `workstreams` where both name some, and not the same. `until` is not compared: it says nothing of what a yes is to.
      One thing is written then (V-17): an open card of hers that names no workstream takes those of this request, unless another card waits about one of them, which `differs` says with `workstreams`.
    - Answered, and she has not heard it: she gets it only when nothing differs; otherwise it is a new card, as a yes is only to what the owner was
      shown. An answer given up on (`lost`) is given back so too, for a week after it was given, and only once: that tells the session that is hers now (`asker.sessionId`, `told`, `card.told` with `asked: true`).
  - **It outlives her session:** it is never taken back because her session ended. Once her keeper replaced that session, or it ended or is gone and
    another is hers, the card is that one's (`asker.sessionId` changes, and nothing else of the card). The answer is typed there with
    three typings anew, unless a session of hers it was typed into before took it.
  - **Her prompt** says the answer first, in Fleet's words: `The owner's answer, given on <time>: option «<id>».`, then the question and that option's label
    as quotes from her card. The hub marks that prompt's event with `ownerAnswer: {card, option}` when she took it alone and whole («Who sent a prompt»): its own record,
    which no words and no node can write, only for a card the owner's credential answered. Her page says so, and which, by the option's label, read from the note, without the `\` before an `@` («From Fleet: you chose «…»»; «A note from Fleet: your answer to a card» when the note was cut before it).
    `sentBy` stays `system`, and the gate counts the prompt as `untrusted` as every note, since it quotes the card.
- **The answer:** the first one counts, kept with who and when (`answer {option, by, at}`); the same one again changes nothing, another
  is refused (409). Nobody answered by `until`: `expired`, and the asker is told that silence is no yes. Its session removed, or ended
  ten minutes ago: `withdrawn` (Lysica's waits while Fleet wakes her, not once another took her place), and so is one of hers that said the day of to-dos, once they are over («Workstreams»); a session on a computer
  that is away, or that lists it in a way the hub cannot read («Node <-> hub» 10), still waits.
- **Its asker hears it** as a note of Fleet's (`session.note`, § «A note of Fleet's»), sent and audited as the hub's (`audit.prompt`
  as `system`, reason `decision card`): it begins `[Fleet] This is Fleet itself, about decision card <id>` and quotes the question and the
  chosen option, never `outside`; an `@` that starts a word of theirs goes as `\@`, so Claude Code attaches no file it names. The page
  shows it as a note of Fleet's by the hub's record (`sentBy: system`) in Lysica's conversation («From Fleet: you chose «…»» with the hub's mark of the owner's answer, `ownerAnswer`, whoever made the card; «A note from Fleet» without it), and word for word as the last prompt on a session's panel; never as the owner's words. Its words prove nothing (anyone can type them into a session), so Lysica takes it as news to check: her charter has her act only once, and only on the option `fleet_card` shows the owner chose on a card asked for her (`packages/mcp/src/cards.ts`, `GET /api/cards/:id` with her token: the options' ids, the session it was asked for and `forYou`, which the hub sets by her session's id and never by a name, the state and the answer, then the question and the labels, inside the fence her reads of a worker have (A-3), never `outside`; the gate counts it as reading text from outside, as its maker wrote the question). A card it does not find, that has not been answered or was asked for another session, and one she acted on already, is no answer; an answer on her own card is the owner's yes to that option, once, for the act that card asked, as it was asked there, as their word in her conversation is; never to spending money, which waits for H-11 and is asked in her conversation. `fleet_card` does not say whether an earlier session of hers already heard an answer. It is no read of a worker's question: her yes to a permission still needs that (A-3). It goes in only when nothing is in its way: its computer has reported and takes no release, the
  session is idle, the owner is not writing there, no other prompt of Fleet's nor a resume prompt goes first, and its computer finds
  its prompt box empty. A note its computer refused was surely not typed: it waits and is offered again 10 s later. One that may have
  gone in counts as heard once the session's log shows a prompt that holds every word of it, in its order, however long ago (spaces, characters that
  print as nothing and the lines around a long paste aside, as in «Who sent a prompt»): its opening and the card's id, which anyone can type with another option behind, do not count; else it is typed again, three times at most, a
  minute and then two apart. Until it is heard the card says why not (`told: waiting`, `untold`: `it is not idle (busy)`,
  `words stand in its prompt box`, `its computer runs an older Fleet, …`); after it, `told`; after a week, or three typings never taken,
  `lost`. While a note goes into a session, every other prompt for it waits and is judged after it (a route's, an accepted suggestion,
  what has a session go on after a rotation or a restart, a task's retry), and so do the supervisor's keys; one sent to its computer meanwhile is refused (409).
  Its computer then types none beside it while it is on its way (its Enter held for a question, or in Claude Code's queue: § «A note of
  Fleet's»). The owner's own keys wait for nothing. A lost hook (`hook.lost`, § «Several questions at once») holds back no answer of a
  decision card: that answer is a note, held back only by the session's state and its prompt box; what it holds back is the tray's
  permission card.
- **Kept** in the hub's file (`db.state('cards')`, ADR-016), across restarts and releases; only the hub that holds the port ends cards,
  tells their askers and takes a card or an answer (503 on another). The newest 200 that ended stay to be read back; one whose asker
  is still to hear it is never dropped.
- **Seen:** every open page gets them first in its tray (`cards`, «Browser WebSocket»), each option with its cost, the recommended one
  said so, and the undo line; a session waits on the map while its card is open («Asks you: …»), and says why an answer has not
  reached it. Lysica's digest lists those that wait by `card:<id>` («Her working memory»), and an outside event is `carded` to one by it.
- **Logged:** `audit.card.create` (with the ids of its `workstreams`), `audit.card.answer` `{option, label}`, `audit.card.withdraw`, `audit.card.told` (`asked: true` when she got an answer given up on by asking the same again), `audit.card.lost`; the
  events `card.expired` and `card.untold` (tried and failed, or refused by its computer, once for each reason). None holds `outside`.
  These are all the hub logs of a card (`CARD_LOG`, `packages/protocol/src/cardlog.ts`), and the page says each in plain words.

## Standing rules (H-10)
The owner's yes to a kind of act, so that the next one is done and not asked (`docs/vision.md` D-3; why, and what the owner said yes to:
[ADR-030](decisions/ADR-030-a-standing-rule-covers-only-acts-from-a-closed-list.md)). Code: `packages/hub/src/standing-rules/` (the desk,
[README](../packages/hub/src/standing-rules/README.md)), routes in `api/rules.ts` and `api/cards.ts`, shapes in `packages/protocol/src/rules.ts`.
- **What a rule may cover is a closed list** (`RULE_KINDS`): `session.stop`, to end an idle worker of one domain. An act of a kind in `PROTECTED_KINDS` (`money`,
  `message`: words to another person in the owner's name, `irreversible`, `outside-login`) is asked, and never gets a rule before H-11 (`rule: 'refused'`);
  `money` is refused as a card too (403). Any other kind is a 400.
- **Every rule has its limit:** `{idleHours: 12 to 720, perDay: 1 to 10, days: 1 to 90}`, whole numbers, all three. All rules together do no more than 10 in 24 hours
  (`RULES_PER_DAY`). Without its limit the request is refused (400), and a rule found without one covers nothing (`problem: 'no-limit'`): the owner is asked.
- **Drafted on a card of Lysica's:** `POST /api/cards` with `act {kind: 'session.stop', option, session}` (`option`: the one that is the yes to it) and
  `rule`, the limit. The hub writes the rule's words from the act, the domain's name and the limit; no word of hers is in them. The answer's `rule` says what
  became of the draft: `offered` (once the owner chooses `option`), `standing` (one that can cover something stands already), `declined` (they said not now),
  `not-allowed` (she may end no worker there now: offered only once she may), `not-taken` (she asked this already: the first draft stays), `refused`.
  An `act` that names no worker that runs is refused before a card is made, where she does not ask that question already: 404 no such session, 400 a session that is no worker, 409 one that
  has ended or is being ended under a rule.
- **Offered** for 24 hours after the owner chose that option, to a kind and a domain only the newest, on no card asked before the last such rule was taken back, and only
  while the supervisor may end a worker there (the switch «drives every worker», or one granted to her): last in the tray, counted by nothing, and, where the
  card was answered in a panel that covers the tray (her page, her terminal's), in that card's place there until the panel is closed. **Make it a rule** grants
  it by the words on the page; if it would read otherwise by then, 409. **Not now** offers none for that kind and domain for 30 days. Only the owner's credentials do either.
- **An act that a rule covers is done, not asked.** The next `POST /api/cards` of hers with such an `act` ends the worker and answers `{done: true, rule, session,
  used, perDay}`; no card is made. **A rule gives no power:** arbitration and the gate decide as on `DELETE /api/sessions/:id`. Where she may not end that worker (403
  there) the owner is asked as without a rule (`uncovered: 'not-allowed'`), and a rule for workers she may not end says so (`problem: 'not-allowed'`). A question she asks
  already is the owner's to answer, and no rule goes past it. Nor past a no she has heard: when she asks the very same question again («The same question is not asked twice»), the last
  card of hers with it that the owner answered is looked at first, for as long as that card is kept. Where they chose any option but the yes to the act, an act the rule would cover is asked all the same
  (`asked`), and that no is from then on about the worker she names now too. Which option was the yes, that card's `act` says; where it had none, or its record is spent, it is the one with the label that the yes has now. A second request for a worker that is being ended is a 409. The use is counted, with its audit, before the act is sent, and stays counted.
  The worker is stopped as by `DELETE /api/sessions/:id`: where a task that ended owes its stop, its end is told as the rule's alone («Tasks»), and for work of its that a restart cut it is a stop too.
- **In any doubt it is asked,** and `uncovered` says why (`RULE_WHYS`): `no-limit`, `changed` (the domain is renamed or gone, or Fleet words the rule otherwise now),
  `used-up` (by this rule, or by all together), `not-idle` (for as long as the rule says by the hub's clock and by its computer's own, as that last said what its sessions take; or its computer does not say since when, or has since told of it what this hub cannot read,
  «Node <-> hub» 10; a restart of its Fleet does not start the time anew), `task`, `asked` (a card that named that worker waits, a prompt for it waits for the owner's yes, or the owner chose
  otherwise on one: that no holds for as long as the worker is on record, also once the card is forgotten; or what becomes of work that a restart cut there is not settled, also where they said to leave it), `in-use` (something is on its way to it, a message of the owner's too, for the ten minutes in which it can still go in, unless Claude took it or it was refused with nothing typed: also where nobody can tell what became of it, or it was typed and not taken, for its words may stand in the prompt box, «A message sent twice»; a move
  to another account was asked for in the last two minutes, or the owner writes there), `running` (it takes more than 10% of a core with all it started, or its computer has not said what it takes), `not-allowed`.
  Each is logged (`rule.refused`).
- **A rule that can cover nothing any more** (`no-limit`, `changed`) keeps no other from being offered: the next card drafts it in the words of now, and granting that one
  ends the old one (`replaces` in its `audit.rule.grant`). There is never more than one for a kind and a domain.
- **Taken back** by the owner on her page, or by Lysica at their word (`fleet_rule_take_back`): it holds for every act not sent yet, and `underWay` counts those that
  were. She never grants, widens or renews one. A rule also ends after its `days`.
- **Undone:** an ended worker is started again from its page (`POST /api/sessions/:id/start-again`), unless a task took its folder meanwhile.
- **Kept** in the hub's file (`db.state('rules.standing')`, ADR-016), read again at every act, so a rule taken back on one hub of a release holds on the other.
- **Logged** (`RULE_LOG`, `packages/protocol/src/rulelog.ts`): `audit.rule.grant`, `audit.rule.decline`, `audit.rule.act` `{rule, credential, act, domain, used, perDay}` with the worker,
  `audit.rule.take-back`, each with the rule and the credential that did it (`page-cookie`, `owner-token`, `api-token`); the events `rule.refused` `{rule, why}` and
  `rule.failed` `{rule, error, unsure?}`. On her own session, once the worker's computer answered or nobody can tell: `rule.used` `{rule, worker, name, failed?, unsure?}`. By that
  and by the `audit.card.create` of a card of hers her conversation says what came of a `fleet_card_ask`: «Ended till under a rule of yours», by its name, or «Asked you on a card»; until then «Went to ask you». With
  no such record, how her tool ended tells. An act that the hub had begun (`audit.rule.act`, on the worker) reads as done where the tool went well, and «May not have ended till, under a rule of yours» where it
  failed or her turn was over first (she was stopped, say), until the record comes; for good where the hub died over it. A refused question reads «Could not ask you on a card»; any other, as one she asks already, «Asked you on a card», or
  «Asked you, or did it under a rule of yours» where it named an act. That is one line for one question, also where the hook that she asked comes after the record, held back
  while her computer's link was down with whatever else of hers waited there. A question ends by itself (`PostToolUse`, `PostToolUseFailure`) or, where it was cut, with her turn (`Stop`, `StopFailure`) or, as no hook tells of Esc, by her next
  prompt (`UserPromptSubmit`). One that ended takes no later card, nor an act that began after that; where the page does not have when an act began, one that did not end well may have been it. A record without its question belongs to the
  next one she asked that it can have come of, unless an end without a beginning comes first, as where the page's part of the conversation begins just after it. Four things the events do not tell: a question that was refused, cut, or that she asks
  already, held back between a record and its own question, is taken for that one, and the other reads as one with no word of the hub's; where neither the beginning nor the end of a question ever comes, the next one has no line; where her call
  ended before the hub was done with it (she was stopped, her connection broke, or a helper of hers asked as her turn ended), a card, or an act that had not begun by then, stands beside the line of its question, and the next one has none; and
  where an act began before the hook of its question came, and the hub died over it, that question reads as its tool ended, «Could not ask you on a card», though the worker may have ended. A hook holds
  the names of what the question was given and not its words, so an act comes only of a question that named one, and of two questions open at once an act is told in place of the last that named one (`act`), a card of the last.

## The owner's week (H-12)
How long the owner looked at Fleet, what was asked of them and what the supervisor did. Code: `packages/hub/src/measure/` and
`packages/web/src/measure/`, shapes in `packages/protocol/src/measure.ts`. Only the owner reads it, and nothing of it leaves the hub.
- **Looked at:** a page of Fleet's that is visible and that the owner touched (pointer, wheel or key) in the last three minutes. Each
  page reports its stretches by the name of the route on show (`fleet`, `session`, `workstream`, …; a name the hub does not know counts as `other`), every 15 s and as it is hidden; what the hub
  did not take stays in that browser and is sent when it answers, or by the next page that opens. A moment two pages were
  looked at counts once in `seconds`, and in each page's own number. Times more than 60 days ago or 5 minutes ahead are dropped.
  It is the page's word: whatever runs on a computer that can reach the hub gets the owner's cookie (ADR-013), and could report minutes nobody looked; a node's token can forge the acts too ([threat model](standards/threat-model.md) T-2, accepted in ADR-026).
- **`asked`, `answered`:** decision cards made and answered; permissions Claude Code asked for (each once, by `seenAt` or `at`, less those the supervisor
  answered: the last answer that went through was hers, and the owner typed no answer in the terminal since; answered when the session goes on); and folders the owner let a session into with the button.
- **`acts`:** what the hub audited of the supervisor, less what asks the owner, only reads, is her own notes (memory, workstreams) or stands
  beside an act with its own record (`gate.*`, `vault.grant`), a rule of the owner's taken back, and less what was refused or failed: an answer, keys, an interrupt, a handoff, a
  plugin's tool, a usage check and an act under a standing rule are audited before they run and count once they went through. With or without a card.
- **`uncarded`:** those of `acts` done without a card, which is what the page shows: written down while the supervisor had no answer of the owner's
  that she could still be acting on.
  - **An answer holds from** the owner's tap on a card asked for a session of hers (she can read it before Fleet's note brings it), or from her prompt
    with `ownerAnswer` if the hub missed the tap, or from when she gets one given up on by asking the same again (`card.told` with `asked: true`), though it had ended before. A question Claude Code asks the owner in her own session (a folder's trust they gave with the button too) holds the same way, from when it is asked and again from when they answered.
  - **Until** her next prompt from the owner (`sentBy: human`), or the next answer of theirs that a note of Fleet's brings (`ownerAnswer`), that comes after the turn that took the answer stopped (`hook.Stop`).
    A turn took it when its prompt has `ownerAnswer`, or when the card was told by the time it stopped: a note taken together with another prompt has no mark.
    That is heard as `card.told` or `card.lost`, and at each `hook.Stop` of hers read off the card itself, so one told unheard (by a hub of an older
    release, or as a hub died or could not write) holds until her next turn stopped and the prompt after it, not for good. None of these ends it: a note of Fleet's about anything else (a release, outside events), a prompt nobody sent through
    Fleet (a background agent she started reports so; words typed in her terminal look the same), one of her own, a turn that broke off, her
    session ending, restarting or being replaced (the next goes on with the work), the hub restarting.
  - **Where it cannot tell, the act is left out:** every act while an answer holds is, whatever it was for, and a week's record from before this counts none.
  - **What it misses:** what the owner answered while a hub from before this served, if that hub also gave her the answer; and an act she does for an answer after the owner sent her something else counts as without a card. So do acts the
    owner asked for in words, and those after a card nobody answered in time. The other way round, what she does on outside events or after news of a release, from an
    answered card until the owner's next words or answer to her, is not counted: `uncarded` is then too low.
- **A week** is Monday to Sunday in the time zone the owner's page last said (UTC until then). Kept through `db.state` (ADR-016):
  `measure.days`, `measure.weeks`, `measure.questions`, `measure.answers`, `measure.zone`.
- **Seen:** one line at the foot of the canvas, this week's numbers with last week's in brackets.

## What fails, in numbers (O-4)
What the hub answered with an error, what Fleet could not do and which tools the supervisor used, counted by day. Code:
`packages/hub/src/observe/` ([why](../packages/hub/src/observe/README.md)), shapes in `packages/protocol/src/observe.ts`. The owner and the supervisor alone read it, she with `fleet_counts`, so what
she asked for stands in her conversation with Claude; no outside analytics service gets any of it.
- **`calls`:** every answer of the API's (`/api/…`) with an error status, by `feature` (the hub's own name for the part, `packages/hub/src/api/features.ts`),
  `route` (its pattern: `POST /api/sessions/:id/keys`) and `caller`: `refused` for a 4xx or a 503, `failed` for any other 5xx. An address that is no route
  counts under `none`, and the page's login as `POST /api/login` of no feature. `caller` is who the credential makes them, also where the route is not theirs: `human`, `supervisor`,
  `system` (a session with its vault token), or `nobody` (no credential the hub takes, and every signed route). Nothing else of a call is kept: no id, no address as it was sent, no
  word of what was asked or answered.
- **What comes with a `mark` counts once,** as it ends, however often it is sent («A message sent twice», «An answer sent twice») and also where its caller had hung up by then. Told again it counts no more, nor does an answer that
  says only that what became of a message is not known yet (504, 503 `node disconnected`): a computer that goes away over one message is no series of faults. Nor does an image that is to be sent again because its computer still redials a hub that just started («Images with a message»). That nobody can tell, or that it came too late, is an end, and a refusal (409).
  So these numbers do not show a message that nobody sends again, for its page was closed and that browser opened none since; and a computer that takes messages and never answers shows as one such refusal for each, ten minutes later.
  Counted each time it comes is what was refused before its mark was taken (400, 401, 403, 507, 409 for the mark of another), a bug of the hub's over a message (500), what goes wrong as an
  answer is told again (a bug: 500; what it names gone by now: 404), an answer whose end no hub knows (504), and what ended while a full disk kept that from being written down. A start sent again with its `spawnId` counts each time it is answered.
- **`failures`:** every event whose kind ends in `.failed`, by `kind`. A computer can write any kind of `hook.*`, `session.*`, `account.*` and `node.*`, so of those only what Fleet's own
  code there tells of keeps its name (`account.refresh.failed`, `node.update.failed`, `session.start.failed`), and another counts as `other`.
- **`tools`:** every tool call of a supervisor's session that ended, by the tool's name: `done` (`hook.PostToolUse`) or `failed` (`hook.PostToolUseFailure`). Only the
  computer that reports her session is heard. It is counted under any name in a tool's form, and `fleet_counts` shows her only the names Fleet knows: Claude Code's own tools
  (`askedTool`) and those her `fleet` server has, the plugins' too; every other is in its `other`, as a name in the right form can still be somebody's words (A-3). A tool of hers that the hub refused is in `calls` and in `tools`: the two are never added up.
- **A day** is the owner's, in the time zone their page last said (UTC until then, and on a hub without plugins), by the hub's clock as it hears. `today` goes on; `since` is the first day anything was
  counted, of those kept (null: nothing was), and no day before it is answered, as nothing is known of it. Days are kept for 90 days. When
  their zone moves back over a midnight, what was counted under the later date is answered from when that date comes again (until then `since` can be after `today`).
- **A day holds 200 rows of each list;** what comes under one more name counts as `other` (a call keeps its feature and its caller), and so does a name that has not the form
  of one (`COUNTED_NAMES`).
- **`observe.errors`** `{day, feature | failure, times}` is written once a day for a feature whose calls failed ten times that day, and for a kind of event that came ten times; `times` is how many there were when it was
  written. Refusals never count for it, nor does `other`. The page shows it in the list of events; no card, toast or prompt comes of it.
- **Kept** through `db.state` (`observe.days`, ADR-016). Counts wait in memory and are written every ten seconds, as the hub stands by, as it stops, and after its last answer: a hub
  that is killed loses the last ten seconds at most. During a release both hubs count, and add to the same days; until it writes, what one counted is not in what the other answers. A count that cannot be written is
  one line in the log, is tried again, and changes no answer.
- **What it does not see:** the page's own files, a WebSocket refused at its upgrade, a request the HTTP parser refused, a caller who hung up before any answer (but to what has a `mark`), an answer that began well and
  broke off, and a tool call of hers whose end Claude Code tells of by no hook. What a computer tells twice, because it was killed before it knew it was heard, counts
  twice. Whoever holds the node token can forge the numbers of her tools (by a session of hers it reports) and of the failures a computer tells of, and so can any session on her computer
  those of her tools ([threat model](standards/threat-model.md) T-2, T-4); neither can put a word of its own into what `fleet_counts` shows.

## How the computers hold up (O-19)
Which computer drops out, since when and how often, and how long a key typed in a session's terminal takes, counted by day. Same code and same readers as «What fails, in numbers», shapes there too;
Lysica reads it with `fleet_health`, under the names of the computers and sessions the fleet has now (one it no longer has is left out). No page, card, event or toast comes of it, and nothing acts on it.
Every computer is counted from the first hub that does so, whatever release its node runs; she has the tool once the computer she runs on has the release too, for her MCP server runs from there.
- **A drop:** a computer's link ended, and neither a release nor the end of the hub was why. Shut, asleep, off its network and crashed all count, and so does a computer that dialled again while the hub still
  had its link before open (closed with 4409): the computer noticed first that it was cut. `node.connected` then carries `again: true`.
- **No drop:** a link that closes as the computer restarts into a release, from its `node.update.restarting` until its keeper's verdict (`node.disconnected {update: true}`; one that is taken back restarts twice), also where it is back
  before the old link closed; one the hub closes as it hands over to a new hub or stops; and one that goes with a hub that is killed. A link that ends while the release is still being built there, or waits for its turns, is a drop. A new image
  (`prod deploy`) restarts the hub and the computers of the cluster together: each of those can count one drop of a few seconds then.
- **`awaySec`** belongs to the day it went and is added once it is back, by whichever hub sees it come. A drop told by `again` adds none, for nobody knows how long. What is away is noted at once in
  `observe.gone`, by computer: `{at, release?}`; a note older than that computer's last link, left by a rollback to a hub from before this, is dropped as a hub starts.
- **`now`:** each computer the hub knows: `online`; `since`, when it linked (a release links them all anew) or when it went, null where that is not known (it was linked as the hub ended or was replaced, and never came back); `answersMs`, how long a
  WebSocket ping takes there and back, asked just then, null for one that is away or gives none within 2 s.
- **A key's two ways,** each there and back, only of keys the owner typed (no message, and not what a terminal sends by itself: focus, the mouse): `toComputer`, from the hub having it until that computer answered
  `session.input` (one that never does counts as its 30 s; one refused, for the computer is away, counts as nothing), and `toPage`, a ping to the page it was typed on, sent as it comes, one at a time for each page.
  What Claude takes to draw is in neither. A `sessions` row has both, a `computers` row `toComputer` over all sessions there, and the day itself `toPage` over all sessions, also those that are gone: the owner's own line.
- **In steps, not averaged:** a day keeps how many keys took at most 10, 25, 50, 100, 200, 400, 800, 1600, 5000 and 30000 ms, so two hubs of a release add up. Answered are `halfMs` and `mostMs`, the steps within which half
  and 19 of 20 went, `slowPct`, the share over 100 ms, and `few`, fewer than 20 keys. How many there were is answered to nobody: how much the owner uses Fleet is theirs alone (H-12).
- **A day, and how it is kept,** are those of «What fails, in numbers» (`observe.days`, 90 days, written every ten seconds; past 200 sessions a day their keys count as `other`). `since` is the first day this was counted: a day that
  only a hub from before this wrote is not among `days`, for of it nothing is known. A computer that is not in a day had no drop and no key then.
- **What it does not tell:** why a computer went; whether the hub's own computer slept or lost its line, which shows as the same drops on every computer; a page whose browser gives no answer to the ping. A key typed in
  the seconds after a hub took the port waits for its computer to dial again, and counts as slow. Whoever holds the node token can forge these numbers ([threat model](standards/threat-model.md) T-2), and no word of theirs into them.

## Browser WebSocket `/ws`

- **On connect** the hub sends `{t:'fleet', ...FleetState}`, then deltas: `node`, `account`, `account.removed`, `session`, `session.removed`, `event`, `suggestion`, `words` (what Claude writes just now, «Claude's words»; on connect, one message with all of it) (see `HubToBrowser`).
- **Attach a terminal:** send `{t:'attach', sessionId}`.
  - The hub replies with `{t:'term.snapshot', sessionId, seq, cols, rows, data}`.
  - Then it streams **binary** frames (`decodeTermFrame`) with seq > snapshot.seq.
  - Without the snapshot (its node refused it, or said nothing for 30 s) it replies `{t:'term.error', sessionId, message}` and streams nothing. While the node is linked and the viewer stays, the hub asks again by itself after 1 s, then twice as long each time, 30 s at the most; a node that is not linked is asked as it is back. The `term.snapshot` that comes then ends the error.
  - The client does `term.resize(cols, rows)` and `term.write(data)`, then writes the frames for that sessionId in order.
- **Input:** `{t:'input', sessionId, data}`. This marks human activity, unless xterm sent all of it by itself («Arbitration»). The page sends keys, and what xterm reports of the mouse and of focus (a program that turns focus reports on, `?1004h`, is sent one at once, with nobody's hand on the page). An answer of xterm's to a question the program printed (where the cursor is, what the terminal is, a mode, a colour) it does not send (H-20; `isTerminalAnswer`): it goes unanswered, as while no page shows the terminal. One is sent all the same: the cursor in the first row, columns 2 to 16, whose bytes are those of F3 with a modifier; it counts as nothing. A message may be at most 1 MiB: a larger one closes the socket with 1009 (the hub stays up), so the web UI sends input in pieces of at most 32 KiB (`chunkInput`). Nothing answers keys that arrive. Those that may not have (their computer was away, went away, did not answer in time or refused them) are answered `{t:'term.error', sessionId, message, keys: true}` to the socket that sent them, and the first after that, sent once it was told, that do arrive `{t:'term.typed', sessionId}`, which ends it; what xterm sends by itself (focus, mouse) is answered with neither. The page says such an error for 5 s at the least, until `term.typed` or the next `term.snapshot`, apart from a `term.error` without `keys`, which only the snapshot ends. (A hub from before `keys` leaves it out, and its error stands until the next snapshot; a page from before it does so with any, and passes over `term.typed`.) Keys sent less than 1 s before the socket closed, or with nothing heard since, may not have arrived, and the page sends none that are typed after them to that session until the owner goes on.
- **Resize:** `{t:'resize', sessionId, cols, rows}`, sent by the viewer that is driving.
- **Detach:** `{t:'detach', sessionId}`.
- **Keep-alive:** the hub pings every `FLEET_HEARTBEAT_MS`; browsers answer on their own, and page code never sees it. So a page that heard nothing for 15 s, is looked at again or is back online sends `{t:'ping'}`; with nothing at all back over that socket in 5 s (the hub answers `{t:'pong'}`) it drops it and redials; one that was left and is seen again (H-21) waits for the `pong` itself, and each other word gives that 5 s more; seen once more while it waits, it asks once more and gives it no more time; keys that are typed ask the same after 5 s of silence. A socket that does not open in 4 s is given up for a new one at once, which has twice as long, and so on up to 16 s (one at a time: a browser holds a second handshake to the same address back until the first is through); after one that opened, the next has at least twice the time that took, 16 s at most. Looked at again or back online, the page gives up one older than 0.5 s and begins anew at the shortest of these. A network on which a handshake takes longer than 16 s never gets there. A hub that never answered one is an older release: that one is asked `GET /api/me` instead. The `pong` is also the hub's word that it told all that waits: it sends its greeting (the fleet, then `plugins`, `cards` and the rest) before it reads a page's first message, so the answer to the `ping` a page sends as its socket opens, or as it is seen again, comes after all of it. Only from that answer does the page say that no decision waits (H-22; `told` in its store, which no clock sets and a lost socket or a look away takes back): for a hub that never answers it never says so. What a page asks for by a request of its own must be the hub's answer too. `GET /api/tasks` (a task may wait for the owner's yes): the page numbers its askings as they begin, and the tasks are known by this rule: exactly when the hub is not away, the newest answer of this stretch stands, and no newer asking failed, ran out or is out for more than 2 s. A stretch begins as the page is opened, as it is left or seen again, and as the hub goes or comes back. An answer is taken when it is newer than the one that stands, also after a later asking began. A request without an answer is given up after 10 s: that is a failure, and the page asks again. One that nothing waits for any more (a newer answer was taken, the hub went, the page was left or closed) is given up too: that is no failure, and nothing is asked again for it. So none stays out. And the last `GET /api/resources`: it counts for the computers it names. The hub holds what each computer reported in memory only, and leaves out one that went offline or whose report is older than 120 s, so after it started it names none until each has reported (every 10 s, and up to 100 s apart where a computer is slow to read). The page says that no decision waits only while the reading names every computer that the `fleet` message has online, and that a computer is full only of one the reading names. One that is online and that a reading leaves out is named as not read («Not read: shed.») once the page has known its link for longer than a report may take: a computer is not read exactly when the last `GET /api/resources` the page took answered, none failed since and neither did the hub go away nor was the page left, that reading left the computer out, the computer is online, and the page had known its present link for more than 120 s at that reading. Its link is its `connectedAt` in the `fleet` and `node` messages, which the hub sets anew at every hello of the computer and at nothing else (a hub that starts lists every computer offline until it says hello): the page takes it as an identity and never compares it with its own clock. The 120 s run on the page's clock from when it first saw that `connectedAt` on a computer that is online; they begin anew when it changes, and a computer that goes offline is forgotten. A page that is left and seen again, and one whose hub was away, keep what they know of the links, so the first reading they take says it; they keep it in memory, so a page that is opened anew (a reload, a tab the browser threw away) knows no link and waits its 120 s before it can say it. The reading is a request and the links come over the socket, so while the socket is dead and not yet known to be, a reading just taken is judged against a link from before: a computer that said hello anew and has yet to report can then be named as not read untruly, for at most 25 s on a page looked at all along (15 s of quiet, up to 5 s to the next pulse, 5 s for the `pong`) and about 10 s after a sleep with the page in front; a page that was hidden and is seen again says nothing until the `pong`. The 120 s are the page's own, as long as the hub keeps a report: no message carries them. The reading is at most 10 s old, 19 s where a request for it hangs, and after a reconnect the one from before stands until the next. That a computer is offline the page says from the `fleet` message alone. On hub shutdown sockets close with 1001.
- **Release:** `{t:'hub', hub: HubInfo}` when the release, a release under way or a rollout changes (`FleetState.hub` on connect; its `web` is read then, so a page learns of a rebuilt UI when it reconnects). A hub handing over to a new release closes sockets with 1012; the page redials after 100 ms.
- **Decision cards:** `{t:'cards', cards: DecisionCard[]}` right after `fleet` on connect, those that wait for the owner and those answered whose asker has not heard yet, then `{t:'card', card: DecisionCard}` at each change: it replaces what the page had of that card, and one neither open nor waiting to be heard goes. Only browsers get them (see «Decision cards»).
- **Standing rules:** `{t:'rules', rules, offers}` right after `fleet` on connect, and whole again at each change (see «Standing rules»). Only browsers get them; from a hub that never sends it the page has none.
- **A session's browser** (W-2, ADR-040; `packages/hub/src/views/`): send `{t:'view.attach', sessionId}` to watch the browser a session works in. A session the hub does not know, one without a browser
  and one on a node from before this are answered `{t:'view.error', sessionId, message}` in plain words, and the page watches nothing. Else the page is a viewer: the first one has the hub send the node `view.sub`,
  and the page gets `{t:'view.state', sessionId, open, url?, title?, tabs?}` as it changes and **binary** picture frames (`decodeViewFrame`, kind 2: a JPEG of the tab in front with its `seq`, `width` and `height`),
  the node's bytes untouched. A viewer who comes later gets the latest state and picture the hub passed on. Pictures are never queued: a viewer with more than 1 MiB waiting on its socket gets none until it has room, then the latest one.
  While the node's link is down the viewers are told `view.error` («Its computer is not connected…») and stay viewers: the node is told again once it is back. A session that is removed ends the watch with a `view.error`, and its node is sent `view.unsub`. A `view.attach` said again by a page that watches already is judged anew and answered
  with the refusal, or the latest state and picture (and `view.sub` once more where the node was not reached): «Try again».
  `{t:'view.input', sessionId, ev}` (`ViewInput`: the mouse at a share of the page, the wheel, a key, a text, back, forward, reload) is the owner's hand: the hub passes it to the node only from a viewer of that session and
  only while `SessionInfo.browsing.held` (the session's, or the one it joined) says the owner holds the browser; any other is dropped without an answer. `{t:'view.detach', sessionId}`, or the socket closing, ends it: after the last
  viewer the node is sent `view.unsub`, also where the hub no longer knows the session. A viewer that leaves hands nothing back: the hold ends when the owner hands back, when their view closes or their page goes away (the page then
  calls the hold route with `on: false`), on the node 3 min after their last move, or with the browser; the page that holds goes on watching behind a hidden tab, so a code read in another app can be typed. `view.state` holds a page's own words: it goes to the viewers and is kept nowhere else,
  not in the fleet's state, an event, the audit or anything the supervisor reads. Only browsers get any of this.
- **Plugins:** `{t:'plugins', plugins: PluginState[]}` right after `fleet` on connect, every plugin with its connections and cards (a hub without plugins never sends it), then `{t:'plugin', plugin: PluginState}` when one changed: it replaces what the page had of that plugin. Only browsers get them: the supervisor has the tools (see «Plugins»).

## Node <-> hub `/ws/node`

1. The node sends `hello`, and nothing else but answers until the hub said something: a hub that could not take it in says nothing (11).
   Then it sends `inventory` (its accounts and sessions, and in `starting` the `spawnId`s of spawns whose worktree git is still making; an older node sends none),
   and right behind it the events that waited, in their order. A node from before this sends all of it with its `hello`.
2. The hub replies to a `hello` it kept with `welcome {hubVersion, release, digest?, words?}` (`release`: what it runs, null from a checkout; `digest: true`: it answers `digest.ask` and reads a supervisor's long prompt's `whole`, which an older hub does not say: it is neither asked nor sent one; `words: true`: it shows Claude's words, and only then the node sends `words`, keeps `hook.MessageDisplay` and says `said` in `hook.Stop`; what it kept while no hub was there goes to the next one, also to an older one that a rollback brought back, ADR-043), then sends `rpc` (see `RpcMethods`) and `term.sub` / `term.unsub`; to a node whose `hello` says `views: true` also `view.sub` / `view.unsub` (the first page watches a session's browser, the last one left) and `view.input` (the owner's hand, only while they hold it), and never to another: there a watch, a hold, a read and a `join` are refused by the hub (ADR-040).
3. The node answers each `rpc` with `rpc.result` (same id): `{ok: true, result}` or `{ok: false, error, ownerError?}`. `error` is
   for anyone; `ownerError`, when there, is the same refusal with words a repository may have written (git's own line, a
   folder git named), which the hub gives the owner alone (N-7). An older node sends none; an older hub drops it.
4. While subscribed, the node streams binary term frames for that session. Between `view.sub` and `view.unsub` it sends `view.state` and binary picture frames (kind 2, `packages/protocol/src/view.ts`). The hub takes a picture only of a session of the node that sent it
   (`frameSession`, against its own registry) and of at most `VIEW_FRAME_MAX` (1 MiB), and a `view.state` only of such a session; anything else is dropped. Both go to the pages that watch, and nowhere else. After each `inventory` on a new link the hub sends `view.sub` again for every session of that node a page watches.
5. Session and account changes go up as `session` / `account` messages.
6. Hook-derived and lifecycle events go up as `event`; one raised while the link is down, or not welcomed yet, waits (`outbox.json`). What its sessions take goes up as `resources` every 10 s, only while the link is up (never queued: the next one replaces it). A hub from before it drops the message and keeps the link; a node from before it sends none.
   What the computer is used for goes up as `presence` (`{at, watching, programs: [{name, since}], freeMb, low?: {since, belowMb} | null, mistake?: {line}}`, «What a computer is used for»): whole, last after each welcome once a reading was taken, and at each change of anything but `at` and `freeMb`; never queued, and with the same two rules for an older hub and node. As a supervisor's conversation starts, the node, once the events before
   it are sent, asks `digest.ask {id, sessionId, source, idleSeconds?}` and the hub answers `digest {id, text|null}` («Her working memory»).
   Neither waits for the other: an older peer ignores the message, and an answer that comes late goes nowhere.
7. **Keep-alive:** both sides ping every `FLEET_HEARTBEAT_MS` (their own setting). The hub terminates a node that missed a pong for a whole interval, so its 'close' runs (node offline, pending RPCs fail with 503). The node terminates and redials a link that was silent for two intervals (laptop sleep, network change, a hung hub).
8. **Close codes:** 4400 no hello first, 4401 hello timeout, 4409 replaced by a newer connection with the same node id (a node still alive to see this waits the maximum backoff, 10 s, before redialling; the hub takes nothing more from the replaced link but answers; a node's waiting RPCs belong to the node, with ids unique across hub restarts (seeded from the clock), so a node's answer sent once its new link is up settles a call made before the reconnect and never another (one finished while it was offline is not queued; if the hub still holds the old link, the call waits for its deadline); they fail with 503 when its last link closes, else at their deadline: a daemon that restarted behind a half-open link never answers the old calls, which then wait for that deadline), 1001 hub or node shutting down, 1012 handed over to a new release of the hub (the node redials after 50 ms, and the backoff does not grow). `hello` carries `release`, `keeper` and `worktrees` (optional; an older node sends none), and `worktreesRefusal` when `worktrees` is false: why that computer's git cannot make a session's worktree (missing, or older than 2.31), read once as the node starts; and `guardsTrust` (A-23): the node looks at its screen before it types what is the supervisor's (`by`), and says yes to a folder after a handoff only for a session it saw past that question. Without it the hub refuses her keys but Esc at a setup screen of that node, and her handoff of a session that is starting, at a setup screen or exited. Reconnect backoff: 0.5 s doubling to 10 s, reset on open; the WebSocket handshake times out after 10 s.
9. **The reader:** `account.read {accountId, text, model?}` → `{answer}` (`text`: 1 to 60,000 characters) is one answer to one
   text, on that account's usage (`packages/node/src/daemon/reader.ts`). The node starts a hidden session (role `probe`) in an
   empty folder of its own with `--tools "" --strict-mcp-config --disable-slash-commands`, so it can only answer. It has 45 s
   to be ready and 150 s to answer. A computer runs one at a time: a second is refused with `a reader is already running on this
   computer` (409), whatever its account, until the first one's session has ended, also when the hub no longer waits for that one. A text that begins with `/`, `!` or `#` is refused, and each
   `@` in it becomes `＠`, so it runs no command and attaches no file. Claude Code is told to keep no history of it
   (`CLAUDE_CODE_SKIP_PROMPT_HISTORY`: no transcript, no pasted text, no prompt), and a transcript an older one wrote is
   deleted when the session ends. Once the text is given its screen decides nothing (it shows other people's words): the
   hooks say when it answered or ran out. Neither the text nor the answer is in an event, the session's record or its preview, every
   `session.*` RPC on it is refused but `session.kill`, and `term.sub` streams nothing of it. A full computer starts one all the same
   («What sessions take»). A node from before it answers `unknown method`;
   one on Windows refuses it before it starts anything: it is not a supported computer yet (`docs/hosting.md`), and its stop («Stopping and
   cleanup») was only tried with processes of a test's own, never with a `claude` that holds other people's words.
10. **What cannot be read** is left out and logged, and the link goes on. Versions differ every day: a release moves the hub first,
    and never a Windows computer. Each receiver logs the kind of the message and the fields that are wrong, each once until its process
    starts again (in fleet-keeper, until it starts what it runs again), never what stood in them (`DropLog`, `packages/protocol/src/droplog.ts`): the hub of a computer, a page and
    fleet-keeper, the node of the hub and fleet-keeper, fleet-keeper of what it runs. After 200 different things of one sender it says so
    once and logs no more of that one. An `inventory` is read one session and one account
    at a time (`packages/hub/src/fleet/intake.ts`): one that cannot be read is left out, the others are taken, and the computer counts as
    having reported. What is left out is still on the list, so what the hub knew of it stays as last read, and only what a computer no
    longer lists is taken for removed; of a list with an entry whose `id` cannot be read, nothing the hub knows is. A session's `state` is read
    on its own, in an inventory and in a `session` message: one the hub knew that says `exited` has ended, as any other, and is else as last read. A session
    the hub did not know either (it went back to an older release, and cannot read what the newer
    one wrote of it) is on no page, and counts as there (`Hub.gone`, `packages/hub/src/fleet/unread.ts`): its vault token answers 503 and its grant
    stays, and a task it works on and a card it asked wait. Unless it says `exited`, it runs too: no task gets a worker in its folder (in any on
    that computer, when its folder cannot be read either), it holds its place in the supervisor's budget if it is the supervisor's (by its `id` or its `spawnId`; once
    the link is down as last recorded, like any other), and while it may be Lysica no second one is started. One that says `exited` does none of that, but it too holds back a new Lysica when it may be her and is her current session, or none is remembered: her conversation may be in it. A `hello` whose `protocol` is not the hub's own (`PROTOCOL_VERSION`) is logged once; its link stays.
11. **What cannot be kept.** When the database does not take what a node sent, its `hello` included, for a cause outside the hub (SQLite says
    busy, locked, read-only, I/O error, full or cannot be opened: its results 5, 6, 8, 10, 13 and 14), the hub stays up, logs what is lost and closes that link with one more code, 4500: the node redials after 5 s (one of an older
    release after its backoff) and its inventory says what it has now. A failed `hello` gets no `welcome`, so the events that waited on the
    computer wait on (1). Nothing more is taken from such a link but answers: the event that failed is lost, and so are those on their way
    behind it, whose number the hub logs as the link closes (no event is confirmed; with a node that waits for no `welcome`, that is all
    that waited there). The same failure of one computer is logged once until a `hello` of it is kept. A session or an account that is
    gone is told to the pages, and to whoever waits for it, before it is written. Any other failure on a message, wrong SQL
    and a broken constraint included, is the hub's own fault and ends it, as one anywhere else in it does: a release that fails so is given back by its keeper («Releases»).
12. **What an event may say.** The hub takes from a node only events of the kinds `hook.*`, `session.*`, `account.*` and `node.*`, and
    writes their `nodeId` and their `actor` itself: the link's own node, and always `system`. Any other kind (`audit.*`, `card.*`,
    `release.*` …) is the hub's own to write: it is refused, logged once by its kind (200 kinds of one computer, counted apart from what cannot be read), and the link goes on.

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
     connection after its response (those open at the switch too), ends long polls, and answers a WebSocket upgrade that reached it late with 1012 (and a node link's hello that came after the
     hand-over). A silent connection stays open until the keep-alive timeout the client was told (5 s, closed a second
     later), since closing it sooner could cut a request on its way; one that never sent a request (a browser's spare
     one) stays with the old hub until that is stopped at the commit (or for Node's headers timeout, 60 to 90 s). An API request that still comes on either is answered
     `307` with `connection: close` and its own address as `Location` (relative), so the caller (a `fetch`, in the page and the MCP
     tools) asks the same again on a new connection, of the new hub: to the old one every node handed over is offline. So is
     one whose body was still coming at the switch, once it is read whole; one the old hub was already acting on it answers itself.
     The old hub itself still answers for the page's files (a service worker may not be given a redirected one; `no-store`,
     so the new page is not paired with the old bundle from the browser's cache), for
     `/api/vault/session/…` (read with `curl`, which would take the 307 for an empty secret) and for `POST /api/webhooks/:origin`:
     503 and nothing kept, which a sender tries again after, where it would not follow a 307 («Outside events»).
     Nodes and pages redial at once and land on the new hub. A hub on standby leaves Lysica (her keeper, ADR-008) and
     the tasks to the hub that has the port: they share the database, and two hubs acting at once could each start her.
     Supervisor writes in the first `FLEET_HUMAN_ACTIVE_MS`
     after a hub takes the port (a switch, or its start under the keeper) are refused as if the owner were typing:
     the new hub cannot know whether they were.
  3. Watch for `FLEET_KEEPER_WATCH_MS`: the new hub must stay alive and then have every node the old hub had (they
     get 10 s more to reconnect, 150 s if each one missing told either hub it is restarting into a release of its
     own). If the new hub dies before the rollback, connections go to the old one meanwhile, which serves them as
     on standby, itself (no 307; each response closes its connection; a WebSocket gets 1012 and redials). One the keeper
     had given to the new hub and it had not taken is closed as it ends, unanswered, so whoever opened it can ask again
     (so with any hub that dies, in a release or not). A rotation under way keeps
     its resume prompt in the hub's database until it is sent: whichever hub has the port sends it once the session
     is idle on its new account (within 3 minutes of the handoff). Meanwhile no hub starts another rotation of it;
     once that time is up, a session still limited (its handoff failed) is rotated again. A hub on standby starts no
     rotation, nor reports one the hand-over cut short as failed; rolled back to, it rotates a session that ran out
     meanwhile and is still limited once its node's inventory says so (a link the hand-over had not closed yet: at
     once), so a session the other hub rotated is not rotated again.
  4. Commit (state file, old hub stopped) or roll back: the old hub takes the port back and the new one is stopped
     after 7 s on standby, so a request on its way to it is answered. Another release may be asked for meanwhile.
     A hub stopping ends its long polls at once (timedOut) and lets responses being sent finish (5 s at most,
     answering anything still arriving with `connection: close`).
     If the old hub died meanwhile, the new one keeps the port until the old release has started again.
     After the switch, an RPC to a known node waits up to 5 s for it to reconnect.
  5. How it ended is always told (O-18). If no hub has the port once the new one is ready (the running one died and is
     being started again), nothing is switched and the release failed; one that is back by then goes on with it. What
     the keeper tells while no hub has the port waits for the next one that gets it, in order. Every hub that gets the
     port is also told again how the last 8 ended (`release.again`; a commit only while its release is the keeper's
     current one, so never in a canary), and records each only if no hub did: by its
     `id`, and not when it ended before the oldest event still kept. A commit is taken so only by the hub that runs
     that release, which then moves the nodes, once they have redialled it (5 s at most). The event is recorded before
     Lysica's news of it; if that news cannot be written then, neither it nor a commit's rollout is tried again. A keeper that itself
     restarts remembers no end.
- **Changes:** during the watch the keeper reads what the release changes against the one it replaces from its
  repository: the subjects of the commits it adds, newest first, at most 30 (merge commits left out: what they bring is
  listed itself), how many it adds, and how many the one before had that it has not. Never a commit's body, a pull request
  or an issue. It sends them with `committed`; they are absent when the source checkout ran before or git cannot tell, which
  never holds a release up. The hub puts each on one line of at most 200 characters. The keeper is not released with the hub: until the
  keeper itself is updated and restarted, Lysica hears of a release without its changes, and nothing of a committed
  release that fleet-keeper gave up later; and an end told while no hub had the port, or to one that died before it recorded it, is still
  lost (step 5: what waits for the next hub, the repeats and the ids are the keeper's part of O-18). What updates it is
  `npm run k8s -- prod deploy` in the cluster, and a restart of a bare keeper from the updated checkout.
- **The rollout:** after the hub commits, it updates the nodes one at a time with the `node.update {release}` RPC. The
  order is the node with the fewest live sessions first, and the supervisor's node last. Skipped: nodes on that
  release, offline nodes, nodes without a keeper. The last run Fleet from a folder of its code (`npm run node`; `byHand` in `@fleet/protocol`: no `keeper`, and no `release`), which is meant so and no fault:
  their owner updates them there (stop the node, pull, `npm ci`, start it again: on Windows `npm ci` beside a node that runs cannot delete the `node-pty` that one has loaded, and leaves the folder without most of its packages), and which commit they run the hub is not told. So `skipped` and `release: null` are never shown alone: `fleet_status` gives such a node
  `byHand` and each skipped one of the rollout `why`, in fixed words (that it was offline only where the rollout's `detail` is `offline`; any other that is not by hand now was left out then, and the next release moves it), and the page says it on the computer's row (once the hub runs a release) and as it asks before one, does not count it as behind, and on the canvas counts it apart («up to date, 1 updated by hand»). The rollout stops at the first node that fails. A hub replaced by a
  new release stops its rollout silently (the new hub runs its own); rolled back to, it starts it again once the
  nodes it still had to move have redialled it (5 s at most). A hub that
  crashed and was restarted, or a restarted keeper, does not pick a rollout up: release again (the hub already runs
  it, `current: true`) to move the nodes left.
- **A node's canary** (`node.update {release, humanActiveMs}`): the node has its keeper build the release, then waits
  up to an hour until no session is mid-turn, waiting for permission, starting, logging in, checking usage or typed
  in during the last `humanActiveMs` (the hub's `FLEET_HUMAN_ACTIVE_MS`). Nor switching accounts: in a handoff, at
  its new account's folder-trust question (while Fleet is to answer it), or out of usage in the last minute with
  `autoRotate` on (the hub is about to hand it over). Nor in its first 3 s after a change of state (a prompt may be
  queued behind a turn that just ended). Nor while git makes a spawn's own worktree or removes a removed session's
  (N-7: `<name> (starting)`, `<branch> (its worktree is being removed)` in `waitingFor`). A newer `node.update` meanwhile replaces the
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
  account, in the conversation it was in as it died); one the trial's own stop ends is saved as it is. Otherwise the keeper stops it and starts
  the release before, which resumes the same sessions and is told why once it is up. The hub waits for word from each node it asks: 50 minutes for
  its build (a node waits 45 for its keeper, whose slowest build takes 37), then, once it says it is draining, 65
  minutes (it asks it to wait up to 60 for its turns; a node asked again while it drains says so again), then, once
  it says it is restarting, 5 minutes for the outcome. A supervisor's MCP server is re-pointed at the release it resumes in.
- **Crashes:** a hub or node that dies is restarted (1 s doubling to 30 s). A committed release that dies 3 times in
  2 minutes goes back once: to the release before it if it is built here, else the checkout, and never to the broken
  one again. At start the keeper tries the committed release, then the one before, then the checkout it runs from. A
  hub that exits with code 2 refused its configuration (a mistake in the domains file, «Domains»), which is no release's
  fault: the same release is started again, at most 30 s apart, until it takes it, and never another; a new release that
  refuses it is not switched to. A node that exits with code 2 (bad configuration, or another node, run by a live keeper or none, on its data dir) is
  not restarted. One that exits with code 3 (its data dir held by a node a keeper killed hard left behind, still
  stopping) is started again every 2 s for a minute from the first such exit, not counted as a crash; held still, the
  keeper stops.
- **Keeper channel** (Node IPC, `packages/protocol/src/keeper.ts`): the child sends `ready {port}` (hub), `up` (node,
  after the hub's welcome), `health {id, ok, detail, nodes?, restarting?}`, `release {id, ref, actor}`,
  `prepare {id, release}` and `switch {id, release}`. The keeper sends `conn` (with the socket), `active`, `standby`,
  `health? {id}`, `release.answer {id, ok, release?, current?, status?, error?}`, `release.event {kind, data}`,
  `release.again {at, ended}` (`ended`: a `release.event` or a `committed`; a hub from before it drops it),
  `prepared {id, ok, error?}`, `switched {id, ok, retry?, error?}`, `committed {release, previous, changes?, id?}` and
  `rolled-back {release, reason}`.
  A message either side cannot read is left out and logged, as on the node link (10). A child whose keeper goes away stops. A second signal to the keeper sends a second SIGTERM (a node then kills its
  sessions at once), then SIGKILLs the child's group 3 s later.
- **Events:**
  - `release.preparing`, `release.starting`, `release.switched {from}`, `release.failed {stage, error, running}`,
    `release.rolled-back {reason, to}` and `release.committed {previous}`. The last three end a release and carry its
    end's `id` (none from an older keeper).
  - `release.rollout.started {nodes, skipped}`, `release.rollout.done` and `release.rollout.failed {node, reason}`.
  - On the node: `node.update.preparing`, `node.update.draining {waitingFor}`, `node.update.restarting`,
    `node.update.done {from}` and `node.update.failed {stage: 'prepare'|'drain'|'switch'|'superseded'|'canary', reason,
    rolledBackTo?}`.
  - Every one carries `release`.
  - A node restarting into a release is `node.disconnected {name, update: true, reason}`, and the page shows no
    "went offline" alarm for it: from its `node.update.restarting` until its `node.update.done` or `failed`. One that goes away while
    it still builds the release or waits for its turns did go offline, and is said to. A hub in standby records no node as offline: the node is handed over, not gone.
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

## Work a restart cut (ADR-035)
A node that ends (it crashed, its computer went down or restarted, its release was taken back) ends its sessions with it, and resumes them at its next start.
One that was in the middle of a turn then goes on by itself, once, or the owner is asked. Code: `packages/node/src/session/cut.ts`, `packages/hub/src/cuts/`.
- **What was cut, the node says.** With each worker and supervisor session it saves (`state.json`) what its own end would cut now, `cut`: `turn` while it is `busy`, also under a question that only its terminal shows
  (`gate` over a turn at work, «A question that no hook tells of»), `question` while it is `awaiting-permission`, nothing in any other state (idle, starting, at a login or another screen of a start, out of usage), nor while it is being stopped for good. No hook tells of a turn
  somebody stopped (Esc, Ctrl-C, the page's Interrupt), so Claude Code's session stays `busy` until its next prompt: its turn is over once such a key was typed, no hook of its work came more than a second after it
  and its screen does not say that it works. A stop of the node keeps what was at work as it began; a turn that ends (`Stop`) while its claude is being ended was not cut. The next start says it once:
  `session.resumed {reason: 'node-restart', cut?, cutAt?, fresh?}`, `cutAt` when the session was last seen at work, `fresh: true` where its conversation was not on disk, so it starts anew.
- **It goes on by itself**, the way a rotation has it go on: the words wait in the hub's database (`rotation.pendingResumes`, with `cut: true`) until the session is idle, for 3 minutes at most, and
  every other note of Fleet's waits behind them. That time does not run while the session stands at a gate (a login, its folder's trust, another setup screen, a question that only its terminal shows) or is out of usage: there it asks the owner for that
  itself, and goes on once it is over, however long that took. As every session out of usage, it stays so until it is moved to another account, by a rotation or the owner, or somebody prompts it. They are typed as a note of Fleet's (`session.note`: only into an empty prompt box, sent and audited as `system`, reason `work a restart cut`), once the owner is not typing there; refused by
  its computer with nothing typed, they are offered again 2 s later. They are taken off the list before they are typed, so they never go in twice; where a release, or a crash of the hub, came in between, the hub that serves then waits 15 s for the word that they were taken before it asks the owner. The note opens `[Fleet] This is Fleet itself, not the owner: your computer restarted`, says whether a turn or a question was cut, to look first at what is already done (the step under way may
  have happened) and not to do it again unchecked, then to go on with what it had been asked and no further, and to ask again what had no answer: it is no yes to anything. Where it was last seen
  at work an hour or more before the note goes in (`cutAt`, and what it waited since it came back, at a login or for a hub to hear of it, say; one long command shows nothing of itself meanwhile) the note says about how long, and that what the session had looked up may have changed. Event `cut.resumed {cut}`.
- **Nothing else has it go on meanwhile.** A rotation moves such a session to another account and types nothing into it (`Rotation.cutHeld`; `rotation.complete` with `resumed: false`), be the note still waiting,
  the owner asked or the work left: the note, or the owner's answer, finds it there. A rotation that was under way before the computer said of the cut drops its own prompt. Work given to the session since is a rotation's to carry on, as ever; but not what a note of Fleet's about something else has it do while the card waits: cut short by a rotation, that waits for the owner's answer too.
- **The owner is asked instead**, with one decision card for that session (`by: system`; «Look at what is done, then go on», recommended, or «Leave it there»), event `cut.asked {cut, why, card, twice?, error?}`, when
  it was cut before within the hour (what it does may be what brings its computer down), by its computer's clock or, as that may be hours off and set right in between, by when the hub heard of each (one it heard of over an hour late counts by the computer's clock alone); they had not said yes to the cut before, however long ago that was: their question about it was open or could not be asked yet, or the session had not heard their «Leave it there», or that nobody answered (a yes it had not heard has it go on; what it had heard is over, as is what went with a stop or the end of its work, or was typed three times and never taken where it had other work since: the new cut is judged by itself); it came back more than an hour ago with no hub serving; `FLEET_ROTATE_RESUME_PROMPT` is empty; or the note did not go in (never
  ready in the 3 minutes, words in its prompt box, or typed and never taken: `why` and the card say it in Fleet's words, `error` holds what its computer said). The card calls Lysica's session by her name in force. Only other work takes it back, or the next cut: a note that is taken after all, a prompt, a stop, an end (which of Lysica's count: «It is left»); not a note of
  Fleet's about something else (news of a release, that outside events wait, how another card ended), which Lysica's session is told by the hub's record of who sent it and a worker's by the note's opening. At most 10 such cards wait at once; where the owner cannot be asked yet, `cut.left` says so once (`unasked: true`), nothing has the session go on, and they are asked as soon as there is room.
- **It is left**, event `cut.left {cut, why, fresh?}`, when it took another prompt since; somebody stopped it, or its task ended, after its last prompt (a stop that did not go through counts); it is Lysica's session and the owner put her to sleep, or another session took its place (`lysica.asleep`, `lysica.retired`, `lysica.superseding`: her keeper stops it); it ended (not Lysica's: her keeper starts her again in the same conversation, and ends her itself to give her a new charter, so her note or her card waits for her); or it is `fresh`, as it knows nothing of that
  work.
- **Its task waits with it:** until it goes on, or while its card waits, could not be asked yet, or was answered «Leave it there» (or by nobody), no check is run and no retry sent for a task it works on; another prompt ends that, and so does the task's own deadline.
- **Kept** in the hub's file (`db.state('cuts')`, ADR-016) until it is over, for a day at least from when the hub heard of it, and for as long as an answer of the owner's on its card has not been heard; what came of it is read off the session's log. Only the hub that holds the port decides and types: it goes on with what the hub before it left, and with cuts that hub only
  wrote down (`cuts.seen`, the last event looked at): of all that the log got since, the newest 500 returns are read, at once, and of each session's cuts among them the last two. An event that names a session of another computer is passed over, and so is one that the log has already: a computer that was killed tells again what it did not know was heard. A node from before this says no `cut`, and a hub from before it does not read it: the session comes back idle, as it did.
- The page says each in plain words on the timeline. A toast says that a session goes on by itself, one toast for all of one computer that do so within a minute, or that its work stays cut where nothing else says so. Where it asks, its card in the tray says it, and no toast.
  Her answer after such a note is to what the cut turn was on: cut in her turn on outside events, it is not read out either (ADR-032).

## Session lifecycle (node)

**Spawning `claude`**
- Arguments: `--session-id <uuid> -n <name> --settings <file>`, plus `--model` / `--permission-mode` if given, plus `--mcp-config <file> --append-system-prompt <charter>` for supervisors.
  Their `fleet` server has `alwaysLoad: true`: its tools load with the conversation, never behind `ToolSearch` («Exempt a server from deferral»,
  <https://code.claude.com/docs/en/mcp>). `--strict-mcp-config` is not passed: the servers of her account and folder load too (ADR-007, «The gate's known gaps»).
- Resume: `--resume <uuid>` replaces `--session-id`, the uuid being that of the conversation the session is in (below; used after a node restart, event `session.resumed` («Work a restart cut»), a handoff, or `session.revive`: the hub
  starting an exited worker or supervisor session again on its own account, event `session.revived`; the charter, MCP
  server and model it sends replace what the session was first started with; `session.handoff` takes the same fields,
  and every handoff of Lysica (a rotation, the owner's, the keeper's move) carries them).
- Environment: `TERM=xterm-256color`, `COLORTERM=truecolor`, `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` («A handoff and whose conversation it is»), `CLAUDE_CONFIG_DIR=<account dir>`. `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT` and the hub's `GEMINI_API_KEY` are removed, and so are Fleet's own secrets: `FLEET_NODE_TOKEN`, `FLEET_API_TOKEN` (the supervisor's MCP server gets it in its own config), `FLEET_OWNER_TOKEN`, `FLEET_HUB_PASSWORD`, `FLEET_MONGO_URL` and `FLEET_PG_URL` (they carry passwords), and any inherited `FLEET_VAULT_URL`/`FLEET_VAULT_TOKEN` (a granted session gets its own).
  This strip guards against careless leaks (a printed environment, a log, a transcript), **not against a hostile
  session**: a session runs as the node's own uid, so it can read the node's token from the node's (or, in Docker,
  tini's `/proc/1/`) `environ`, the supervisor's API token from its fleet MCP server's, every account's login under the
  node's data dir, and the keeper's releases and repository. A session has the node's full rights; sessions under
  their own uid are tracked debt (ADR-012, Consequences).
- A supervisor also gets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`: her memory is Fleet's, never files of Claude Code's own.

**The conversation a session is in** (`packages/node/src/session/conversations.ts`, `packages/node/src/daemon/conversation.ts`). Its first one has the session's own id. Claude Code goes on
under another id after a `/clear`, a `/resume`, a `/branch`, and where somebody answers «This session belongs to another account» with a copy (Fleet starts its sessions so that this is not asked: «A handoff and whose conversation it is»); its `SessionStart` hook then names that one's
transcript (`transcript_path`; `source` `clear`, `resume`, `fork`). Every start of the session again (a node's restart, a revive, a new launch of Lysica's, a handoff) goes on in the one it was in last:
- **The id** is the transcript's file name, taken only where it is a plain session id (a lowercase UUID, as Claude Code gives them), and gone on in only where `<id>.jsonl` lies in one of its account's
  own project folders: the session's folder there, else the one Claude Code last named, if that is one folder under `<account dir>/projects`. A `/clear` begins one with no file yet: it counts only where its transcript is named in such a folder. Any other name changes nothing.
- **Where that transcript is not there** (a copy nothing was written of yet), the one before it is gone on in, back to the last `/clear` or the session's start, and no further: until something was
  said after a `/clear`, a start begins an empty conversation under the id that `/clear` gave (`--session-id`), and what was cleared does not come back by itself (`/resume` in the terminal still finds it).
- **Where Claude Code would not go on in it** and ends with status 1 before its start hook, saying at the start of a line that it runs in the background (and naming `claude attach` or `claude agents`) or `No conversation found`, the
  one before it is started at once, as far back as above. With none there, or where that is the session's own first and open in another session, the session ends (`exited`) and stays in the one it was in, to be tried again. Two exceptions: where `No conversation found`
  is said of what a `/clear` began and no prompt was taken there, an empty one begins under a new id; and where what a `/clear` began runs in the background, that `/clear` is taken as typed there, not in the terminal, so the ones before it count as well, back to the `/clear` before that.
  **Limit:** the owner's terminal can be the one that showed it: ← on an empty prompt moves a conversation to the background, and it can be opened again in the same terminal. After a `/clear` there, a start while what it began still runs in the background brings back what was cleared, also where something was
  said since, and only the node's log says so. To end there instead would stop every session whose copy was cleared, though nothing was in its terminal.
- **A copy in the background** (`/fork`) and an agent have the session's hooks too. The next prompt taken in the terminal, or the next `/clear` or `/resume` typed there, says which of its conversations the session is in, also after a `/clear` or a `/resume` in the copy; from then on
  what is said, cleared or chosen in the copy changes nothing. A `/clear` and a `/resume` count for the conversation that the `SessionEnd` hook before them (`reason` `clear` or `resume`) names, as Claude Code documents it, not measured: typed in one that the node knows for none of the session's (it left it, or no hook told of it), they change nothing; where that hook did not come, they count as the terminal's.
  A `startup` never moves the session (it names the one Fleet asked for, or an agent's), nor does a `compact` of another's. **Limits:** until the terminal has said so after a copy was made, whoever made it, a start goes by what was named last: the copy, also one that has finished (it holds all that was said before it), or what a `/clear` or a `/resume` in it led to.
  No hook says whose a prompt is: one taken in an earlier of the session's conversations counts as the terminal's, and a prompt, a `/clear` or a `/resume` in a later one changes nothing from then on, until the session is started again. That is wrong where it was a copy's prompt, `/clear` or `/resume`, and the terminal had gone on after that copy by a `/clear` or a `/resume` whose `SessionEnd` hook
  did not come, or by a `/branch` (Claude Code documents no such hook for it), with no prompt between: a start then goes on in the copy, or in what that `/clear` began (empty, where nothing was said there) or that `/resume` chose; and where a copy or an agent went over to an earlier one of the session's by `/resume`. Of several copies made with no prompt in the terminal between them, the node can take the wrong one.
- **Never two sessions in one conversation, as far as the node knows** (somebody typed `/resume` and chose another session's): a session goes on in one of another running session's only where it is its own first;
  the other one then goes back to the one before. In one that neither began, the one started first goes back, whoever's copy it is. Its own first one, where another session is in it now, is refused instead: `could not revive <name>: its conversation is open in the session <other>: end that one first`.
  On a handoff to an account where another session, an ended one too, is in it, the session takes a copy under a new id (whether Claude Code finds a conversation in a file whose lines carry the id it had is not measured: where it does not, the session ends, and the one it had is still on the account it left). While both run, nobody keeps the owner from choosing one conversation in two terminals.
- **Saved** as `conversations` in `state.json`, 20 at most. A session an older node saved has none: it goes on in `transcriptPath`, the last transcript its hooks named, only where that was written later than the session's own, which a copy in the background or an agent is not
  once the terminal went on. **Limits,** at that first start: one of those that wrote later than the terminal is gone on in, and one cleared with nothing said since comes back in what was cleared. A node of an older release passes the field over and resumes the session's first.

**Submitting a prompt:** the text is pasted as one block (bracketed paste) without its escape characters (U+001B, U+009B), which
could end the paste early and be typed as keys; then Enter. It is refused, with nothing typed, while the session asks something,
by its state or by any menu on its screen, read at that moment: a question whose options have no numbers counts too, told by its marked option
and `enter to confirm` in the place of the box (409 `It asks to choose from a menu in its terminal: choose or close that first`); and while Claude Code's `/usage` page stands there, which asks nothing and takes no words, also where its footer has no room on the screen
(409 `It shows its settings and usage page in the place of its prompt box: close that first, with esc, in its terminal`). If a question or that page opens between the paste and the Enter, the Enter
waits until the prompt box is drawn again, for as long as the question stands and 10 minutes at most after it, and is pressed only after another look at the screen, only into
the same process and only behind the words: where the box is back without them and still is 2 s later, none is pressed, as nothing of theirs stands there to send (nothing is said where their `UserPromptSubmit` came, or the box has the hint of the queue once somebody typed in the terminal: somebody's own Enter sent them); else the event `session.submit.undelivered {reason}` says so, without the prompt. Nor is it pressed, whatever the box shows by then, once somebody typed a key at the terminal while that box was drawn without the words, or a frame was half drawn (an Enter or an Esc writes none, and one that can answer a question counts as typed at that in a frame half drawn):
what stands there can be theirs alone, half a sentence, so 2 s after the box is back the event says so (`somebody typed into its prompt box, which did not show the words then: …`), and the hint of the queue is then no sign that the words were sent. **Limits:** a key goes by what the screen showed as it came: one typed ahead,
while the question was still drawn, counts as typed at the question, and where that one took the words, what such keys left in the box counts as them; and words drawn only after such a key stand there with it, said not sent. And a no to the question can stop the turn it stands in, which may bring a message that waited in Claude Code's queue back into the box: Fleet does not read which words stand there, so where the question had taken the prompt, the Enter sends that message again, and nothing says that the prompt is gone; where it had not, the Enter sends both as one, also where the prompt is the supervisor's. A second Enter, for one that
was swallowed (no `UserPromptSubmit` for 4 s, the session still idle), is pressed only into a drawn prompt box, and that hook waited for 6 s more. None is pressed, whosever the words are, once somebody typed a key at the terminal since the first (an Enter is none), whatever the box shows: it would send what they wrote, maybe half a sentence; nor once a key that stops a turn went in since, by whoever (an Esc or a ctrl-c there, the page's Interrupt, the supervisor's): the box can show again what they stopped, such as `/compact`, and it would start that anew. The answer is then as where it was pressed and nothing came. None is pressed for words of the supervisor's that are gone from that box: the hook, which can come late, is waited for as long all the same. No Enter, the first or the second, is pressed for
hers once somebody typed a key into that box, in shell mode too, since her paste, by the key and not by what the box shows (it can show late, or stand half drawn, where every key counts, also one typed at a question; a key typed while the box was not drawn went to what stood there): `{accepted: false, reason}` and
`session.submit.undelivered` with the same `reason`, `somebody typed into its prompt box before anything said that it was taken: …`: `… what stands there now has to be sent or cleared, in its terminal`, or, where the box is drawn without words and still is 4 s later with no
`UserPromptSubmit`, `… that box is empty now, and nothing says that Claude has it`. An Enter of theirs that sent both, a key of its own typed behind her words, is `{accepted: true}` once its hook came, 4 s at most. While
the session works no hook comes before its turn ends: it is `{accepted: false, queued: true}`, with no event, as both wait in Claude Code's queue (told by that Enter, with the session at work, a question open or the hint of the queue in its box), also where they typed on
after it. Not where they had cleared the box before it (a ctrl-c, or the box seen without words as a later key came), nor where words stand there with no key typed after it: it was a new line. The answer says how the box stood then: an Enter of theirs that comes
later still sends hers with it, and nothing tells of that, so `fleet_send_prompt` has her look before she sends it again. Where what opened is an offer over the prompt box («Screens»), the box is drawn under it and is looked at: with no words in it 2 s after the paste, whoever's
they are, nothing is held: `{accepted: false, reason}` and the event, `It began to ask something as this was typed, and its prompt box does not show the words: …`; nor with words that somebody typed there while it had none, which is said at once, in the words above. The page puts the owner's words back in its box with that, and a note's record has that `reason` and no `queued`. An Enter that was held was answered `queued` before: then the event alone says it (on the page of a session whose owner was told that their words wait, the line then says that nothing says Claude took them), and no other prompt goes in until it is known. Nothing is pasted into a box in shell mode («!» where its mark was, as 2.1.353 draws it), whoever sends it, as it would run behind
what stands there: 409, `It is in shell mode, …: what stands there has to be sent or cleared first, in its terminal`. A prompt of the owner's that starts with `!` goes into the prompt box and runs, as if they had typed it. A question whether to trust a folder that `/cd` or `/add-dir` opened refuses a prompt as what it is: `It asks whether to trust a folder: answer that first, in its terminal`.
`session.submit {by: 'supervisor'}` says that the words are hers, whoever sends them, and `session.spawn {by}` the same of its first prompt: they go only into a prompt box the node sees with no words of somebody else's in it (409 `It has words in its prompt box that are not part of this, …`), once what was
last typed there had time to show, and their Enter waits until that box shows them, 2 s at most («What of the supervisor's goes in»); a node before it drops the field, and types them where any prompt goes.
`alone: true`, there and with `session.note`, says that they are Fleet's own for the worker of a task the owner filed: a retry, or the brief it was never told («Tasks»). They go in with nobody's in the same way: the same 409 where words stand in the box, the owner's or Lysica's,
once what was last typed there had time to show; the same wait before their Enter; and no Enter, first or second, once somebody typed there (`reason`). Nothing else that holds hers holds them: on a screen Fleet cannot name they are typed as any prompt. What stands there of them is not hers to go on with. A node before it
drops this field too. The owner's keys (`session.input`) are never held: each goes into the terminal as
it comes, also while a prompt goes in, so it lands where the screen stands then (a key typed at a dialog answers that dialog, never a
screen drawn later). Keys typed into the box between a prompt's paste and its Enter (into a session at work, and for the supervisor's words and Fleet's own, its Enter waits until its words
show in its box, 2 s at most from its paste), or while that Enter waits for a question, go in with the prompt, those two excepted, and keys typed into a box without its words (above). Prompts sent through Fleet go into a session one at a time: none is pasted while another is being typed (from its paste until it is
taken, by a `UserPromptSubmit` that holds its words, whole, as its paste carries them (no escape character; a key typed into its box meanwhile may join its first or last word): another, a report or what waited in the queue, takes nothing of it, nor a short one such as `no` inside a longer word; or, typed while the session works, or behind another prompt that took its turn with its box seen without its words after its Enter (a dialog that hides the box all that while leaves it said not taken: nothing on the screen then tells Claude Code's queue from a dialog that took its Enter; and behind another prompt a box drawn without its words counts even where its words never showed, as a loaded machine draws a paste late, so one whose Enter went into a dialog is then said queued), in Claude Code's queue: its box, waited for until it shows its words, showed them before its Enter and is drawn without them after it,
empty or with Claude Code's hint that a message is queued, and no second Enter is pressed for it; else until its wait to be taken is over; its
Enter held for a question, or for the prompt box to show again, included), as two pasted before an Enter go in as one, nor while a note of
Fleet's is on its way into the session (below). It waits for its turn, 10 s at most, and goes in after the one before it (taken, or in Claude
Code's queue, one per line), or is then refused with nothing typed (409), by what it takes for the one ahead of it to go in, whichever it is (a
note, a prompt). One sent with `session.submit {wait: false}` waits for none, and is refused at once: the hub's for the supervisor, and a
task's retry, whose sender's right to prompt was judged as it was sent (the owner may take the grant back meanwhile); sent again, it is judged
again (a node before it drops the field, and waits). Each refusal holds `already under way`, which the hub of the release before answers with a
409 too: `another prompt of Fleet's is already under way into it, …`, with `send it again once that one is in`, where that one goes in by
itself (its Enter pressed or on its way, or in Claude Code's queue); `… may stand in its prompt box until a key is pressed there …`, with
`open its terminal to send or clear what stands there, then send it again`, where it waits for a key there (a note's words not drawn gone from
its idle session's box, or an Enter held for the prompt box to show again, which its screen may never show as one). A question opened meanwhile,
by the screen as it is then, refuses it at once. Keys typed into its terminal (`session.input`, but what xterm sends by itself: focus, the
mouse, its answers to the program's questions) after it was sent (one with a mark: first sent, «A message sent twice») refuse it when its turn comes, in the same step as its paste would be, with
nothing typed (409: `typing into its terminal is already under way: keys came in since this prompt was sent, …`): they may stand in its box, its
Enter would send them with it, and whether its sender may prompt it was judged before them (a human typing wins: arbitration).
Known limits, not built: words that left the box for Claude Code's queue are typed no more, but can come back into it, recalled by Up (Claude
Code's `Press up to edit queued messages`), maybe by Esc (`session.interrupt` writes it, and it counts as no key); the next prompt pasted joins
them there (a real Claude Code run would show it: queue a message while it
works, press Up or Esc, send another through Fleet, and read the prompt it takes). And `… may stand in its prompt box …` sends the owner to its
terminal: where its box is never recognised again, the Enter held for it waits 10 minutes, every prompt behind it refused until then, whatever they
did there; where it is recognised later, that Enter sends what they typed there meanwhile (a real Claude Code run would show it: hold an Enter at a screen Fleet does not know, such as
shell mode, then type there and leave it).

**Keys** (`session.input {sessionId, data, by?, asked?}`): the owner's go in at once. `by: 'supervisor'`, set by the hub from the credential and never read from a request, has the
node hold them to its screen («What of the supervisor's goes in»), with `asked` the question the hub judged them by. A node before it drops both, and types them; a hub before it
sends neither, and they are typed as the owner's.

**A handoff and trust** (A-23): Claude Code keeps trust per account, so the new one can ask again whether to trust the folder. The node says yes there, once (event `session.trust.auto`),
only for a session whose prompt box it saw, or a prompt taken, since it last started on the account it leaves, and which does not ask it now; else the owner is asked. The yes ends with that start: as its prompt box
stands, as it takes a prompt, or as it is typed. A session that exited before the node last started was not seen, so the owner is asked (where the hub itself moves Lysica because her session ended, in a folder they let her into, it answers: «Her base camp»). One that just started, after a restart of the node too, is
`idle` by its `SessionStart` hook before the node read its screen (one that was at a limit as the node stopped stays `spawning` until then): a handoff of a running session waits, 5 s at most, until its prompt box or a question of its start (trust, login, text style) stands
there or it takes a prompt, and then decides as above. A question that only stands in its terminal (`otherFolder`, `gate: other`: «State transitions») holds back no handoff and no restart of the node: its state is judged by what goes on under it. Whether it may go to that account is judged before this wait and again after it. Stopped, removed or ended meanwhile, it is not handed off (409). Beside all this it asks whom the other account is logged in as, and nothing here waits for that («A handoff and whose conversation it is»).

**A handoff and whose conversation it is** (ADR-036): since 2.1.339 Claude Code asks «This session belongs to another account» before it goes on with a conversation that was started under another login, so after a restart
whose account was logged in anew, and by inference after a handoff or a rotation. By the program's own words a session that runs while its account is logged in anew may be asked at its next prompt (not seen, not tried). Its marked option ends the session. Every `claude` the node starts has `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`, which its changelog says turns that off
(not tried with the real program), and what a session starts inherits it.
- **With it** a restart, a revive, a handoff and a rotation go on in the conversation the session was in last («The conversation a session is in»), under the login that is there: Claude Code makes no copy and gives no new id (as fake-claude plays it; what the real program does beyond its changelog's sentence is not known). A session that stood at the question goes on the same way at its next start.
- **Where the question comes all the same** Fleet never types an answer: it is `gate: other` («A question that no hook tells of») and waits for somebody at its terminal. Of Lysica's keys only Esc is taken there, as at any question, and there it ends the session. «Copy to …» goes on in a copy under an id of its own, which the session is in from then on; the conversation it was copied from stays as it was.
- **A session that was copied already** goes on in its copy at every start, on whichever account, as in any conversation it was in last («The conversation a session is in»), and is asked nothing there either.
- **It is told** on the session's page, decided at each start of its claude (`packages/node/src/session/managed-session.ts`) and as it starts, before anything can have been sent: where it is started again in a conversation, under another address than its last claude was started under, the node emits `session.login.changed {account}`, the account's name in Fleet and no address. So once a move, whether a restart, a revive, a handoff or a rotation
  made it, and never for one that begins with nothing in it. The address is saved with the session (`login` in `state.json`); one saved without it (an older node, a login that told none) says nothing at its next start and is known from then on.
- **Asked just before:** an account can be logged in anew outside Fleet, so the node runs `claude auth status` for it first (`packages/node/src/daemon/account-book.ts`, `asked`). At the node's own start each account is asked once, before any session is resumed. A revive and a handoff, a rotation's too, ask the account they start on and give it 5 s at most; several at once share one check. A handoff asks as it begins, takes every step as it would without, and waits for what is left of the 5 s only once the old claude has ended: a prompt that one took in such a wait would be lost.
  Between its two claudes the account it comes from is not removed («account has running sessions»), and where the one it goes to was, the session is started again where it was. One that had ended and was started again meanwhile is not handed off.
  Where it fails, or is not over by then, the address that was known counts and the session starts (an answer that comes later is taken for the next start). Where it says that nobody is logged in, nothing changes: `claude` shows that itself. A session stopped or removed in that wait is not started. A new session waits for no check: one runs beside its first start, so that its next start holds the login against the right one.
  Of two checks of one account the one begun last counts, whichever answers first. The start that follows by itself where Claude Code would not resume a conversation asks nothing again. A check that still runs as the node goes down is ended with it (SIGTERM, SIGKILL after 1 s), since its own limit, 15 s, would go with the node.
- **Limits:** only addresses are compared, so the same one under another organization is not noticed (nothing in this repository shows that `claude auth status` names one);
  one that moves to an account whose address is not known says nothing; a session whose account is logged in anew while it runs, or whose start got no answer in time, says so at its next start, if that one gets its answer; a new session whose check failed, found nobody logged in, or took longer than 5 s, on an account that had been logged in anew outside Fleet before, can say it once at its next start though nothing changed; a conversation chosen with `/resume` in its terminal is not looked at.

**A handoff and prompts:** from the start of a handoff until the claude on the new account is started, no prompt goes in, whoever sends it, a note of Fleet's neither: 409 `a handoff of this session is already under way`, with
nothing typed. One already being typed as the handoff begins goes with the claude that is stopped: if its Enter was not pressed yet it is not pressed any more, and the answer is `{accepted: false, cut: true}`, never
`queued`, also where that claude just took it or had it in its queue, or where somebody typed behind it and Fleet still looks for what became of both. `cut` says that it is to be sent again. The owner's words are then back in the box they were sent from, the session page's or Lysica's (but not what
answers a login's question), and `fleet_send_prompt` tells the supervisor to send hers again. A spawn's first prompt the node types again itself, once the session is idle on the new account, also where its Enter still waited behind a question or it stood in that claude's queue; the event `session.initial-prompt`
comes only then. A task's objective that the hub tells a worker once more is told again too («A worker that was never told its task»). No other is sent again because of it: not an accepted suggestion (it counts as accepted, and its event says to check the session), a rotation's resume prompt, a task's retry or any other note of Fleet's (it counts as
one that may be in). Known limits: keys typed into its terminal meanwhile still go into the claude that is stopped, and what they sent is cut with it; once that one has ended they are refused (400 `session is not running`) until the next one is started, for up to 5 s where the check of the other account's login still runs. A handoff that goes back to its own account asks for that one's login too: up to 5 s more. Cut as those keys is a prompt answered `queued` before the handoff began that still
stood in that claude's queue, and nothing says so (but of a spawn's first one, above). One that still waits for its turn behind another as the handoff begins is not cut: when its turn comes it is refused as above, or, where the new claude runs by then, goes
into that one, also while it starts. A prompt that claude took just before it stopped stands in the conversation already, so sent again it stands there twice. And where the handoff is refused after its wait, as that account
is gone or needs a login by then, or its stop failed («Stopping and cleanup»), the claude runs on: a prompt whose Enter was pressed can still be taken there, and one whose Enter was not stands in its box, where the next
one joins it (a spawn's first prompt, typed again there, joins itself; one that was taken there is not typed again), though both were answered `cut`. On Windows nothing typed reaches a claude whose stop failed: its console is closed by then.

**A spawn's first prompt** (a task's objective among them) belongs to the run it was given to. A handoff carries it on, as above. A stop for good (the owner's, the supervisor's, Fleet's own as its task ended), also one
that fails, gives it up, and so does an end of its `claude` whose place no other takes (`/exit`, a crash, a start on the other account that failed): whatever is started in that session later, and however soon, is typed
nothing of it. The event `session.initial-prompt.skipped` says so, with the reason `its session was stopped, or ended, before it went in`; where it was pasted by then,
`… before anything said that it was taken`.
- **Its time** (`packages/node/src/session/first-prompt.ts`) is 5 minutes to be idle (`FLEET_FIRST_PROMPT_MS`), and the whole of it anew from the first moment it was idle, for its prompt box to take the prompt; a handoff begins both again for the claude that takes the place, and its own time is not counted. While the session stands at
  a question (whether to trust a folder, a permission, a setup screen, a menu; one Fleet does not recognize is none) the time stands still, however long and however often: it waits for the owner. The supervisor's goes in only at the prompt box («What of the supervisor's goes in»); the owner's own as soon as the session is idle, behind what
  is typed there in that moment. One that was refused with nothing typed is tried again until its time is over, whosever it is then only at a prompt box with no words in it. Over, it is given up with what is so in that moment: `it did not come to its prompt in time` where it never was idle, else
  that words stand in its box or that it is in shell mode, that it is at work on something else, that its account is out of usage, or that it shows no prompt box Fleet can see. It is given up at once, with that as its reason, where somebody typed behind it and nothing says that Claude has it (above).
  Where the session takes those words from somebody else meanwhile, the wait ends with nothing typed and no event.
- **Once it is typed** it is followed until it is in: as long as its Enter waits behind a question that opened in that moment, or as it waits in Claude Code's queue behind another turn, however long those take. `session.initial-prompt` says `accepted: true` only then. Where that Enter is never pressed, as
  its prompt box was not seen again for 10 minutes or somebody typed there, it is given up with that as its reason; a stop, an end and a handoff are as above. Where the Enter was pressed, and the session then did nothing for 10 s with nothing to say that it was taken, nobody knows: `session.initial-prompt`
  says `accepted: false`, `why` that it was typed and that the terminal shows whether it was taken, and `unsure` is true. Nobody sends that one again by itself, the hub neither, as it may be in.
- **It is kept.** `SessionInfo.firstPrompt` is `{text, why, unsure?}` from the spawn until the session takes a prompt that has its words in it, whole, in their order and as a paste carries them (without ESC and `\x9b`), whoever sent that; `why` is null while it waits to go in, or to be taken, and then the reason. It is saved with the session: a node that starts
  again types none of an earlier run's, so one that still waited is given up then (`Fleet on its computer was started again before anything said that it was taken`), with the event. One that claude took in the moment its node ended, with nobody there to hear it, is given up too: sent again, it stands there twice.
  Known limits: a first prompt of a word or two that stands whole in another prompt is taken for sent with that one. Where the hub told a task's worker its task again, and nothing says that that one was taken, `why` stays as it was: the
  page and `firstPromptUnsent` then say that Fleet sends it again by itself, which it does not a second time; the task's next check judges it as if it had been told.
- **Who sends it then:** the hub a task's objective, as long as that task is at work («Tasks», «A worker that was never told its task»); any other nobody by itself. The session's timeline says «First prompt was not sent», and its page «It has not had its first task» (of an `unsure` one «Nothing says that it has its first task»), with why, its words, and (but for a
  task's that the hub sends again, and a session that ended) a button that puts them in the page's prompt box, before what is written there: the owner sends them from there as any others. It is no card, is not amber and is counted nowhere. Lysica reads `firstPromptUnsent: true` in the status tools, and the words and why, fenced, with `fleet_last_message`.
  Of a task's worker the flag says in its place that Fleet sends it again by itself while the task is at work, so that she does not send it too, and of an `unsure` one that it may be in.
  A node of an older release tells none of it.

**A message sent twice** (`mark`; `packages/hub/src/api/marks.ts`, `packages/node/src/session/marks.ts`): a message of the owner's that comes with a mark, a text of 1 to
64 characters that its page made up for it, is typed into its session at most once, however often it is sent, and whichever hub or node process hears it. Its words are
`words` and not `text` then, so that a hub from before marks, which would type them each time, answers 400 and types nothing.
- **An answer that stands has the `mark`** in its body, a refusal too, and is else the whole of what the same words get without one: `queued`, `cut` or a `reason`, or the refusal with the record it names. The same mark sent again gets that answer again, word for word, though the session would take the message by now;
  sent while the first is still on its way it waits for the same answer. The hub's own checks («409, and nothing is typed») are made once, for the first. An answer without it is one of two kinds.
  This request was refused, and nothing was typed for it: 400 (no words, a mark or an `age` that is none), 403 (the supervisor's), 409 `this mark came with another message`, 507 (below), and 401 without a login. Or what
  became of the message is not known yet, and it is to be sent again: 504 (`what became of it is not known yet: its computer does not answer`; `node rpc session.marked timed out`, where that computer had it and said nothing for 30 s; `not sent yet: Fleet has just started, and its computer is not back`, for the
  first 20 s of a hub, in place of the refusal of a computer that is away), 503 `node disconnected`, 500.
- **`age`** says how long ago the message was first sent, in ms (none: just now); where the hub had it before that, that counts. So a message sent again is as old as it is, and what came into its session since wins over it, as over any
  prompt («Submitting a prompt»): after a Stop (the events `audit.interrupt` and `audit.kill`, whoever gave it) it is refused with `A Stop came after this was sent, so nothing was typed: …`, and after keys typed into its terminal with
  `Keys came into its terminal after this was sent, …` where this hub passed them on, else by its computer, which is told the age too, counted up to when it is told.
- **What the hub keeps** (state `prompts.marks`, for 7 days, and until the next message with a mark comes; both hubs of a release change it): the session, when, the answer, and a SHA-256 of the words, by which it refuses a mark that comes with other words or for another
  session (409); of what is sent to a login or at a setup screen no hash either. It is written before anything is typed: where it cannot be, 507, and nothing is typed. The computer writes the mark down too before it types, and refuses the same way where it cannot (a full disk, or another program that holds its `marks.json`: 400
  `not sent: its computer could not write down that it was going to (ENOSPC)`, the system's code and never its own words, which hold the path), though the same words without a mark would go in. In what waits in Lysica's `prompts.sent` a message sent again stands once, and no more once it is known that it was not typed.
- **Before the hub refuses a message itself** that has an `age` and of which it has no record (for a Stop, for keys, for what its session asks), it asks the computer what became of it: the record may be gone with a backup that was restored over it. What the computer knows of it is the
  answer then. In the first 20 s of a hub it waits for that computer (504, above); where it is away after that, or knows no marks, the refusal stands.
- **Where the hub does not know**, for the one before it ended between the typing and its answer or the line to the computer broke, it asks the node before it looks at
  anything else, since the message may be what changed what its session takes. The node has the marks it was given in `marks.json`, written before it types and once it is known what became of each. It
  answers what the first got, and the hub then writes the `audit.prompt` the first did not (nor the hub before it, during a release); or that it never had this mark, and then the message goes in now, by all the rules for a prompt.
  A `marks.json` that is there and cannot be read, damaged or held by another program, is not taken for one without marks: of a message first sent before that node started it answers `unknown`, and goes on doing so for 7 days
  once the file is written again (`lost` in it). One that is only held is read the next time.
- **`unknown`**: 409 `{error, unknown: true, mark}`, nobody can tell whether it was typed, and it is not typed any more. So it is where the node ended with the message in its hands, or cannot read which marks it had;
  where the session is gone, or a node of an older release was given the message, and no answer came within 35 s of the first request (the hub waits 30 s for a node).
- **An `age` of 10 minutes or more**: only what became of it is asked. A message that neither the hub nor its computer has ever had is refused (409 `It never arrived, and that is too long ago to send it now by itself`); of one the hub has a record of, but
  not what became of it, the answer is `unknown` where its computer is away or does not know marks. Either way it never goes in from then on.
- **A node of an older release** answers `session.marked` with `unknown method` and has typed nothing. The hub writes that down and sends the message with `session.submit`, once, and never again.
- **The supervisor** gives no marks (403): what `fleet_send_prompt` sends again is judged again. Fleet's own notes and prompts have none, what it tells a task's worker among them (`alone`), nor have the words of an accepted suggestion on their way to its computer; a session's first prompt goes
  in with its start, which has an id of its own («A start sent twice»). A mark changes nothing of how words go in: the owner's go in with what is typed behind them (so they never get a `reason`), as they do without one.

**Images with a message** (ADR-044; `packages/hub/src/api/pictures.ts`, `packages/node/src/session/pictures.ts`, `packages/protocol/src/pictures.ts`): the owner can send images to a worker, with words or without. First each image goes to the session's computer, then a message names them.
- **The way there.** The page gives the hub one image at a time (`POST /api/sessions/:id/pictures`, a JSON body of at most 15 MiB, read for the owner's login alone). The hub reads its type from its bytes, never from a name or a declared type, names it by the first 32 hex digits of its SHA-256, and hands it to the node in pieces
  of at most 192 KiB (`session.picture {sessionId, id, size, from, data}` → `{got, done}`), each after the answer to the one before and one image at a time for each computer, so that terminals and heartbeats go between them. `got` says how much is there: after an answer that was lost, or with the same image sent again, it goes on from there; a computer that does not get a whole piece further four times in all, or says what cannot be, is given up (502). No name of a file goes to the hub.
  Behind the one that goes to a computer at most 8 wait for it (`WAITING_MAX`), each in the hub's memory as its bytes alone. One more is refused (503, `too many images are on their way to that computer already: try this one again in a moment`): the page says that on the image, with its button to try it again, and does not send it again by itself. One whose request is closed before its turn is dropped at once and makes room;
  one whose turn it is goes on, for the page sends it again and is then told that it is there. Bodies that are still being read are not counted.
  In the first 20 s of a hub a computer that is away may be on its way back, so an image for it is not refused, as a message is not («A message sent twice»; `mustBeBack` in `api/common.ts`, one rule for both): 504 `not sent yet: Fleet has just started, and its computer is not back` (`NOT_BACK_YET`). It waits in no line. The page sends it again every second or two, which costs none of its three tries. After that it is refused, 503.
- **What the node keeps.** The piece that ends an image has its size, its SHA-256 and its type checked again there. It is a file in `sessions/<id>/pictures/`, `<id>.<png|jpg|webp|gif>`, in a name of Fleet's own; `part-…` while it is not whole and `new-…` until its path is pasted with a message. The files go with the session as it is forgotten, and the whole folder `sessions/<id>/` of a session the node does not know goes as the node starts.
  What was pasted with no message, whole or not, goes once it is a day old, and not at that moment but as the next new image for that session is whole there, or as the node starts. So does an image of a message that was refused with nothing typed; its day begins anew as that message comes to be typed. One whose path was pasted stays with the session, also where no Enter followed. A message that names one that is gone is refused, 409, and says which by its place.
  A session keeps at most 200 MiB of whole images, those that no message took included; what is not whole is not counted, and is at most 10 MiB each. The oldest make room, by when each was last added or sent: an image that is there already is new as it is added again. One that another program holds is passed over for the next oldest, and only where what is held leaves no room is the new one refused. What the system refuses of a file is said by its code alone, `its computer could not keep the image (ENOSPC)` or `It was not able to read the images on its computer (EBUSY), so nothing was typed: send this again`, never with its path, which is in the node's own log.
- **The message** is one with a mark («A message sent twice») that has `pictures` and, for its words, `caption` in the place of `words`, so that a hub from before this answers 400 and never sends the words alone. The node is given it by `session.pictured {sessionId, mark, age, text, pictures}`, whose answer has the sizes of the images; `session.marked` tells what became of it, as of any.
- **How it is typed.** Claude Code takes a pasted line that ends as an image's path does for that image, and writes `[Image #1]` in its place once it has read the file. So two pastes go in and one Enter: the paths, one a line; then, once the prompt box shows one `[Image #n]` for each and nothing else (12 s at most), a line's end and the words, or nothing for a message without words (an empty paste would have Claude Code
  read the computer's own clipboard). It goes in only into a prompt box Fleet reads as empty, in its turn, and is refused as any prompt is, and then as Fleet's own words for a task's worker are: 409 where words stand there. Where the box does not come to show the images, or a Stop, a question or keys come before the Enter, none is pressed: `{accepted: false, reason}`, which says that the images may stand in the box and how it is cleared.
- **What stays in the box** (`packages/node/src/session/leftover.ts`). A prompt typed behind images that did not go in would carry them. So from then on every prompt is refused at once, 409, whoever's and with images or without, also one that waited its turn already. It ends as the box is seen without them: empty, or with greyed text of Claude Code's, also a hint that Fleet does not know; or as its claude ends. Nothing of it is kept, for the box ends with the node too.
  Words in the box count as theirs, for an image can stand out of sight among them. Shell mode has its own refusal, and in the box of a helper a prompt goes as ever: neither ends it, for the images can still stand where they were. A box that is not drawn is waited for as a turn is, 10 s, and then the refusal says so. A handoff that fails leaves them there too, with the claude that stays.
  The way out is the terminal: one Ctrl-C there, a key of the page's too, clears the box of images, paths and words while no turn runs; at work it stops the turn, and another is needed later. A second one right after ends Claude, which the refusals say; the first one, that of the message itself, asks to press it only if images or paths are seen there, for the box may be empty. Fleet does not press it, for the same reason, and because it would take words somebody typed there. Claude Code goes on reading a pasted path whatever is pressed, and its images come into a box that was cleared already:
  so before all of them were seen there an empty box counts only a minute after the paste, and not while Claude Code says «Pasting…» under it. Where nothing of a message with images stayed, prompts go in as ever.
  In one paste a line of the words that ends as an image's path does could be lost beside the images. In a paste of its own it is what it is in any prompt: the image, where that computer has such a file, and else words.
- **What is kept of it elsewhere:** `audit.prompt` has `pictures`, their sizes, beside the words; no content and no name. A prompt that Claude took holds `[Image #1]` where an image went in: `withoutPictures` tells those lines from its words, for the page.
- **A node of an older release** (its `hello` has no `pictures`, `NodeInfo.pictures`) is sent nothing: 409, and the page says so in the place of the picker. Rolled back in the middle, it answers `unknown method` and has typed nothing: the same 409.
- **Seen with a real Claude Code** (2.1.358 on macOS): two images with words sent to the API (a PNG of 88 KB, a JPEG of 4.5 MB); two pasted in the page with words that ended in the name of an image file, read in order and the words whole; ten images without words; and the files gone after the session was forgotten; a Stop as ten images went in: nothing sent, the ten in the box, the next text refused, the box empty after one Ctrl-C, and one image with words sent then received alone. Beside Fleet, with no model behind it: all the images of a paste come into the box together, «Pasting…» until then, and what Ctrl-C and Esc do there.
  Nothing was seen on Windows or Linux. Where `[Image #n]` is drawn another way no Enter is pressed, and the owner is told.

**What the page does with a message** (`packages/web/src/data/sent.ts`): it gives each a mark and sends it until it has an answer that stands. An attempt is given up 1.5 s after the page has a new
connection to the hub, or after 35 s, and each later one is given twice as long as the one before, up to 140 s. While the page has no connection it sends nothing. Until it has the
answer the message is kept in the browser (not one to a login or at a setup screen, P-3), one with images under a key of its own (`fleet.sending.pictures`, the others `fleet.sending`): a page from before images, there again after a rollback, reads only the other, and would send such a message as its words alone. It shows nothing of it; the next page that knows images goes on with it. A page opened anew goes on with all that wait, in the order they were sent, as it starts, whatever it opens on; their words are shown as on their way, and nothing else is said of them.
Then the page says what the answer says, in the box the message was sent from or, where that is not on screen, in a toast that names its session: words that were refused, cut, or of which nobody can tell are back in the box, in the
order they were sent and before what was written since, and why is said of each under that box for as long as they stand there, also where the box is drawn only later, until the page is loaded anew. At the line to Lysica, in her conversation,
a toast says it as they come back too: a question of hers can take the place of that line. Words that could not go to her at all, and those she did not take though they were typed (a command of Claude Code's), are back there with why in the same way; the latter, where a page before this one sent them and that line is not on screen, only in its toast. A message sent again from her conversation («Send as yours») that is known not to have gone in is there again on the page that sent it, with its button, and not in that line. That a message waits to be read is said by an answer to a message sent again only where its session still works or asks, and took other words last; and no longer than its session is at work or asks. Messages to the same session go after one that is being sent again, in their order. From 10 minutes on a message goes in no more: what the owner wants may be another thing by then. An answer without the
message's mark says nothing of one that was sent before; from 10 minutes on it ends the asking, but for a 401, and nobody can tell. A message with images waits 60 s at first, and comes back with them. To a hub from before
marks (400) it goes once without its mark (one with images does not go): its answer lost there, nobody can tell, and it is sent to no hub again. A message of more than a megabyte is not sent.

Known limits:
- Where two messages go at the same moment and only the first is lost, the first goes in after the second.
- A hub that is killed as it hears that a prompt was read has no event of that, and the computer sends it no second time: the page says rightly that the message went in, and `audit.prompt` has it, but the session's timeline and Lysica's
  conversation do not show it as read.
- A computer of an older release cannot be asked: where its link broke, or the hub ended, before its answer came, nobody can tell, and the words are back though they may have been read.
- A message to a login or at a setup screen is not kept: a page thrown away before its answer came says nothing of it.
- The tab a message was sent from has a quarter of a second to say what became of it before another tab does. Where it hears of a refusal later than that, both put the words back, so that they stand there twice.
- A message that a restored backup of the hub's data no longer has is said never to have arrived when it is asked for after 10 minutes: its computer is asked only about a mark the hub knows. Before that it is not typed twice, and not
  said to be refused though it was typed, where its computer is there and of this release or later, and so knows it. Where it was read before the backup was restored, that is in no log any more, and no page shows it in the conversation.
- A Stop or keys that come while a message is itself on its way over a slow network do not win over it: its `age` is that of the moment it left the page, so what the network then takes is not in it.
  Nor does a Stop win over one that is at the computer already and waits there for its turn behind another prompt (10 s at most), with a mark or without: it goes in after the Stop.
  The other way round, a Stop pressed before a message but slower on its way wins over that message when it is sent again: of the Stop the hub knows only when it arrived. Then nothing was typed, the words are back with a reason that is not true («A Stop came after this was sent»), and it takes one more tap.
- Keys typed into its terminal before this hub started are known to its computer alone, and one of an older release does not look for them: there the message goes in behind them.
- A computer whose power is cut can lose the marks it wrote last, with nothing damaged (they are not forced to its disk): a message it had just typed, and whose answer the hub had not heard, is then typed again.
- A refusal of a message to a session that is gone is said in its toast alone, with 200 characters of its words: its box cannot be opened any more.
- At most four toasts stand at a time. What was said in one while nobody looked at the page is gone when four others came after it: the words and why are in their box all the same.

**A note of Fleet's** (`session.note {sessionId, text}` → the same answer as `session.submit`): what the hub types by itself (release
news and that outside events wait for Lysica, the end of a decision card for the session that asked, what has a session go on whose work a restart cut) goes in only where nothing would go in with it. The node types it as a prompt, but refuses it, with nothing typed and
its reason as the error, unless the session is idle, no other prompt of Fleet's is on its way (one being typed, an Enter held for a
question, a spawn's first prompt not typed yet), no key went into its terminal in the last 2 s (it may not show yet), and its prompt box
is drawn and empty: one line, the mark at its start (the box's first line as the classifier finds it: the lines of a draft are set in
further than the rule that closes the box, so none of them is taken for it), that holds nothing but the caret, or only a hint Claude Code is
known to draw (`Try "…"`, whatever stands between the quotes: 2.1.112's code and 2.1.358 draw it, 2.1.353 drew none in the session's own box; cut by its last quote only where a `…` in the
terminal's last column cuts it, as 2.1.358 does in a narrow one). It is told by how it is drawn, in one of two ways. Its first letter is inverse under Claude Code's
caret at the box's start and drawn apart from the rest, the rest all drawn alike in a style no typed word has, dim or a colour of its own
(2.1.353 draws the agent view's hint grey, `38;2;168;168;168`; 2.1.112's code drew its hint dim). Or no caret is drawn, and it has from its first letter to its last one style of
those 2.1.358 gives a hint, dim in the terminal's own colour, or `38;2;95;95;95` or the palette's 8 not dim (in its light themes), with the terminal's own cursor shown on its first letter, as where Claude Code is told to use that (`CLAUDE_CODE_NATIVE_CURSOR`), or hidden, as where the terminal lost the focus
(`docs/spikes/tui-web/results/2026-12-24-hint-windows`). What stands in a box has the caret behind it;
a theme may draw typed words in a colour of its own, and the caret over them in the terminal's colour, as 2.1.353 draws it over its hint, so
greyed cells that are no hint Fleet knows, have no caret before them in any other style, or are broken into lines, refuse it as unsure (as words where a sign or a space comes first). No caret may stand elsewhere in the box (the
terminal's cursor, where it is shown, or an inverse cell); the terminal's cursor shown at the box's start allows nothing in the box but such a hint: any other text there, greyed too, is words. A caret at
the box's start, the inverse cell or that cursor, on a sign (`/`, `@`, `[`, `-`, `#`), on a space before words, on a letter alone, or on a
letter drawn as the rest stands on words, but for the terminal's cursor on such a hint. Anything else reads as words. A hint that says a prompt would
go elsewhere refuses it too, with a caret or none: the agent view (`describe a task for a new session`), an agent on view (`Message @…`), a queued message
(`Press up to edit queued messages`). It looks twice, 150 ms apart, and pastes in the same step as the second look
(`packages/claude/src/box.ts`, `packages/node/src/session/note.ts`). The owner's keys are never held for it: those typed into the box between
its paste and its Enter (a fraction of a second; longer where its Enter waits for a question or is pressed again) go in with it, and the prompt
then is nobody's message: it holds `[Fleet]`, at its start or behind keys typed in front of it (Home, then a letter), and a prompt that
holds `[Fleet]` anywhere is `untrusted`; her page shows this one as nobody's, never as the owner's words; the owner sees it in the terminal.
A note is on its way from its paste until a prompt that holds all its words, in their order, is taken (alone, with keys typed against it, or
with prompts queued beside it), its claude ends, or, its typing over (taken or not, its Enter held for a question included), its session is
idle with its box drawn empty (nothing of it there, nothing in Claude Code's queue), as read whenever its screen is read or a typing ends, a
prompt waiting then or not: a later turn that is not the note's holds nothing out. Meanwhile no other note goes in, and no prompt sent through
Fleet is pasted (above): one would join it in the box or in Claude Code's queue, and she would read the owner's words as Fleet's. Keys that take
the note out of the box in that moment (Up, which may recall an earlier prompt; ctrl+u) leave its Enter to send whatever stands there then,
as with any prompt of Fleet's. A node from before it answers `unknown method` and types nothing.
The objective of a task goes in the same way to a worker that was never told it («Tasks»), without `[Fleet]`. The hub then says `wait: false`: keys that may not show yet are given no time, and it is refused at once, as
the task may end meanwhile; and for a task Lysica filed `by: 'supervisor'`, which holds it to all that her words are held to («What of the supervisor's goes in»), for the owner's `alone: true` (above). A node from before these drops them, and types into an empty box alone all the same.

**A session's own worktree** (N-7, ADR-025), off unless the spawn says `worktree: true`. Made and removed by
`packages/node/src/workdirs/worktree.ts` (git run by `packages/node/src/workdirs/git.ts`), judged by the pure rules of
`packages/node/src/workdirs/worktree-rules.ts`, and kept by the daemon in `packages/node/src/daemon/worktrees.ts`.
- Where: `<repository>/.claude/worktrees/<name>-<8 of the session id>`, on the new branch `fleet/<the same>`, from the
  commit checked out in `cwd` (a detached HEAD included: the branch starts at that commit). `cwd`'s uncommitted changes
  are not in it. The session runs in the same subfolder of it as `cwd` is of the repository. Asked from a linked
  worktree, the new one goes beside it, in the main checkout. `<name>` is the session's, reduced to `a-z0-9-` (of a name
  that is a path, its last part).
- `SessionInfo.worktree` is `{path, branch, base, repo}` (`base`: the commit; `repo`: the main checkout), each folder
  spelled as the node resolves folders (`workdirs.resolve`), so the session is in its repository's domain («Domains»).
- Roots: the repository's main checkout must be inside the node's roots, and the worktrees' folder, links resolved, inside
  that checkout. A `.gitignore` there keeps the worktrees out of the shared folder's `git status`.
- Refused, with nothing started and never the shared folder instead: `cwd` in no repository (or in a bare one, or in
  `.git`: `it needs a folder in a git repository`), no commit yet, a subfolder the last commit does not have, the branch
  taken, git missing or older than 2.31, git past its time limit (90 s for the checkout), or `cwd` inside a worktree
  being removed. The hub answers 400 with the node's reason, told twice: in Fleet's words, naming of folders only the one
  asked for (where git refused, `git's own words are on the owner's page`), and for the owner with git's own line, cut to
  200 characters, and the folders it is about. A repository can make git say anything (a file's name, a `.git` file's
  gitdir), so the supervisor, whose `fleet_spawn` answers count as Fleet's own words (ADR-024), reads only the first; her
  refused try is on the owner's timeline (`audit.spawn` {failed, worktree: true}) with git's line. A node whose git is missing or older than 2.31 says so in
  its `hello` (`worktrees: false`, `worktreesRefusal`), asked once as it starts: the hub then refuses with 409 and that
  reason without asking it, and New session and `fleet_spawn` say it before the start. It waits 4 minutes for such a spawn (`WORKTREE_SPAWN_MS`),
  30 s for any other.
- What the node refuses anyway (shutting down, the account, its caps, a browser profile in use, a worktree being removed)
  is checked before git works and again after it, in the same step as the start: the time git takes lets in nothing
  the limits refuse by then. A refusal after git takes the worktree away as below.
- Git runs without a shell, on a fixed argument list, without the repository's hook scripts (git looks for them in the
  null device, `/dev/null`, on Windows `\\.\nul`, where nothing can be put; a `post-checkout` that installs dependencies
  does not run; a hook the owner defined in their own git configuration does), without `GIT_*`, `FLEET_*` or Claude variables,
  with `GIT_OPTIONAL_LOCKS=0` (a read ended at its limit leaves no lock behind), and so that git
  fetches nothing by itself: `GIT_NO_LAZY_FETCH=1` for a git that knows it, for any other `GIT_ALLOW_PROTOCOL` set to a
  name made up for each call (a fixed word, `none` too, is a transport the repository can define through
  `alias.remote-<word>`) and an empty `fetch.bundleURI`. Submodules are not checked out, nor looked into.
- **The settings a repository itself defines are allow-listed.** A folder can arrive with its `.git`, and git would run
  what its settings name as the node's user before anyone answered whether the folder is trusted. So a worktree is made, and
  a removal goes ahead, only when every setting of the scopes `local` and `worktree` is on a short list
  (`workdirs/repo-settings.ts`, each with the values it may have; why, and which ordinary repositories that refuses: ADR-025
  decision 10): what git init, clone, push -u, sparse-checkout and worktree write, husky's `core.hooksPath` (Fleet's own
  `-c` overrides it), gh's, VS Code's and its GitHub Pull Requests extension's notes, `user.name` and `user.email`; a remote's address only as https, http or
  ssh, its host never starting with a dash, and a branch's remote only as such an address, `.` or a name not spelled as a folder. Any other refuses, known to git or not, and so does every `include` and `includeIf`, whether or not its file is
  there. The node lists them with `git --no-pager config --list --show-scope --no-includes -z`, which starts no program
  (where git gives one the scope `unknown`, as Apple's does its own file, once more with `GIT_CONFIG_NOSYSTEM=1`, and that listing decides),
  before any other git there; again just before the checkout, before a start that failed is taken back, before each status
  of a removal and before git's own remove and branch delete; in the main checkout, and in the worktree once there is one.
  Found: a start is refused (`the repository's own git settings (.git/config) hold one that is not on
  Fleet's short list of settings that run no command`; for the owner alone `No separate copy of <folder>: …` with the setting's name, what
  it means and the two ways on: start with the separate copy off, or look at that setting first if they did not set it. Never a command that takes it out, whichever setting it is: what depends on one
  cannot be known. Without git-crypt's filter secrets are committed in plain text, and without its `fetch.prune` the user's own opposite one deletes work never pushed) and a
  removal keeps the worktree with those words, no name. Not listable, or none listed as the repository's own (`local`;
  git lists the user's alone where it takes the folder for no repository): a start is refused (`it needs a folder in a git
  repository`) and a removal keeps the worktree (`Fleet could not tell whether anything would be lost`), with why. The user's and the system's own stay allowed: Git LFS installs
  itself there; after `git lfs install --local` the repository is refused, and still after `git lfs uninstall --local`, which leaves
  `lfs.repositoryformatversion` (seen with git-lfs 3.1.4). Still open:
  a setting changed between the look and git's own read, and a flaw in git itself.
  Removals in one repository (a worktree, then its branch) go one at a time; making a worktree waits for none of them
  (git's own locks keep each worktree's entry and branch apart), and what only reads does not wait.
- While git works the spawn is under way: a node update waits for it, and for each removed session's worktree from the
  moment its session is removed until what became of it is said (a stop ends a decision's git and its answer, not a
  removal's). A git past its limit, or under way when the node
  stops, is ended with every process it started (not what a git that already failed left running: the error says so), and
  only those: its process group, or on Windows, which has none, each process reached from git by parent pid that started
  at or after git and its parent, by its own pid, from a reading of every process, and only if a second reading just
  before the signals still lists it with the same start and parent (never `taskkill /T`, which follows a
  dead parent's pid, given again, to processes git never started; a reading that fails ends git alone, and the error
  says git may still be writing). It waits 5 s for git to end, counted from when git was told to (after the first
  reading on Windows, which takes up to 5 s itself), and then says git may still be writing. Then
  what it had half made is taken away (60 s at most; 20 s when the node stops, and what is left then stays). Every
  such spawn carries a `spawnId`, which the node's inventory lists in `starting` until it settles. A hub replaced by a new
  release meanwhile answers 503 and the session still turns up once git is done, so look before asking again (the same request with the same `spawnId` starts nothing twice).
- If the start fails after git worked, the node takes the untouched worktree and its branch away; if git refuses
  because something in it changed, or git would not end or could not delete it in time, they stay and the error says
  where. A node that is killed or crashes in the middle can leave one too. One git never finished is locked by git itself:
  `git worktree remove --force --force <path>` deletes it, for a worktree no session ran in (if git says its `.git` does
  not exist, delete the folder first and run it again), then `git branch -d <branch>`.
- **Removing the session removes its worktree only when nothing would be lost; otherwise the worktree stays, and Fleet
  says where and why.** However the session goes: its forget (`POST /api/sessions/:id/forget`: the Remove button, or the
  supervisor under drive) or the removal of its account. The session's record goes once its files are gone. The node answers the forget
  once it has decided, `worktree: {path, branch, fate: 'removing'|'kept', reason?, tip?}` (`removed`, with the reason, for one
  whose folder was already gone: there is nothing for git to do), after git calls that only read,
  all under one limit of 45 s, within the hub's 60 s wait for such a forget (`WORKTREE_FORGET_MS`). Git then removes
  it, under no time limit, and Fleet never stops it. What came of it is the event `session.worktree` (`data`: `{path,
  branch, fate: 'removed'|'partly'|'kept', reason?, tip?}`), sent once for each such session, kept or not, in the node's
  queue of events that waits out a lost link (`outbox.json`). The page shows it whole among the last events of its list («Everything», Activity):
  the session by the name in the branch, the folder and the reason. Where the reason is only that the work could not be confirmed in the main
  branch (`unconfirmedReason`, `packages/protocol/src/shell.ts`, one spelling for the node and the page), the command it ends in (`git worktree
  remove <path>`) stands apart, with `-C <repository>` so that it works from any folder, and a button that copies it. Any other reason that names it
  (files that git ignores and no commit holds, a setting nobody vouches for) stays words: the command would delete what nobody looked at.
- It stays when any of these holds, and the first one is the reason, in Fleet's words:
  1. it is not where Fleet makes worktrees (`<repo>/.claude/worktrees/<a-z0-9->`, on `fleet/<the same>`, the repository
     inside the roots, links resolved): a hand-edited `state.json` deletes nothing;
  2. another session on that node runs in it;
  3. the session's own claude still runs (the pid of its last claude alive, with the session id on its command line;
     on Windows, where no command line is read, alive is enough. A session whose stop failed («Stopping and cleanup») is
     not exited, and the node refuses to forget it until its claude has ended);
  4. a setting its repository itself defines is not on Fleet's list (above), before git is asked anything else of it; or `git
     status` shows changes not committed or new files (the reason counts them);
  5. git ignores anything there but whole folders, at any depth, that one command rebuilds: `node_modules`, `.venv`,
     `__pycache__`, `dist`, `build` or `target`, named exactly so (the owner's rule, ADR-025; no setting changes it). A
     `.env`, a report under `tmp/` or a `coverage/` keeps it, and the reason names the first three and how to remove it
     by hand once none is needed: delete them first, then `git worktree remove <path>` (which would delete them itself,
     and on Windows through a junction among them). Git outside Windows reads a link as a file, so there a
     `node_modules` that is itself a link stays: a new file (4) where the repository ignores `node_modules/`, which
     matches only folders, or an ignored file that is none of those folders (5) where it ignores `node_modules`;
  6. it is no longer on its branch;
  7. a file in it that is there on disk is one git is told not to check for changes (`assume-unchanged` or
     `skip-worktree`, read from `git ls-files -v`): neither `git status` nor git's own check would see an edit in it
     (the reason names the first three; such a file left out of the folder, as a sparse checkout leaves it, holds none);
  8. a link in it is where deleting could pass through it: git on Windows deletes through a junction (npm's `file:`
     dependencies and `npm link` make them) as through a folder of the worktree, so there any link in it but inside the
     folders of 5 keeps it, and elsewhere a link on the way to one of those folders does (the reason names the link);
  9. Fleet cannot confirm that its work reached the main checkout's branch (the repository's `HEAD`). It counts as
     merged when its branch never moved, when its commits are in that branch, or when every file the branch changed
     stands in that branch as the branch left it (a squash or a rebase merge). A squash merge whose files that branch
     changed again since reads like work never merged, so the reason says only that Fleet could not confirm it, and gives
     the command to remove it by hand once it has (`git worktree remove <path>`, after deleting what git ignores in it,
     which the reason names: git would delete it, on Windows through a junction in it);
  10. git did not answer in time, or failed, or its folder could not be looked at (no access, a drive offline: only a
     path where nothing is counts as gone). Fleet's words, then git's last line, 200 characters at most.

  Past 1 to 3, a worktree whose folder is already gone counts as `removed`; its branch stays, and the reason says so.
- The removal: in the repository's turn the status and the files git is told not to check are read once more, and 4
  to 8 are checked again (git itself checks for changed and new files, not for ignored ones nor in such a file): if any
  holds now, it is `kept`. Then Fleet deletes the folders of 5 itself, taking a link in them away and never what it
  leads to, reads both again (nothing git ignores may be left, and 4, 6 and 7 hold as before), on Windows looks once
  more for any link in it (a junction put in place of a tracked folder while Fleet deleted, which no status there
  shows), and runs `git worktree remove`,
  without `--force`. Its fate: `removed` when the folder is gone; `kept` when git refused, with git's line (a locked
  worktree, or one with a submodule, which Fleet does not look for), or when Fleet could not delete one of those folders
  (the rest is whole); a reason after Fleet deleted those folders names them; `partly` when git deleted part of the folder, then gave up
  and no longer lists it as a worktree (what is left is plain files, each in a commit). Only after `removed`, only when
  its commits are in the main checkout's branch by ancestry, and only when that checkout is on a branch (`git branch -d`
  measures against `HEAD`, which a detached checkout holds alone), `git branch -d` deletes the branch; it refuses an
  unmerged one, and the branch then stays and the reason says so. After a squash or a rebase merge, or from a detached
  main checkout, the branch stays. `tip`, the branch's last commit, undoes a removal: `git branch <branch> <tip>`, then
  `git worktree add <path> <branch>`.
- What is not guarded: between Fleet's last look (the status and the files git is told not to check, and on Windows
  the links, all read again once Fleet has deleted the folders of 5) and git's own remove, a process
  Fleet does not track (one the session left running, say) can still write there. Git itself refuses a changed or new
  file then, but deletes an ignored one, and on Windows follows a junction put there then (one in place of a tracked
  folder, to a copy just like it, shows nothing in `git status` there). Fleet's own cannot: the session's claude has
  ended, another session in it keeps it, and nothing starts in a worktree being removed. In the same way a command
  that turns up in the repository's settings between Fleet's look at them and git's own reading, moments later, runs: a
  process on this computer, or whatever synchronises the folder, can put it there.
- What Fleet does not look at: commits a session made on a detached HEAD in its worktree and then left (by checking its
  branch out again) are reachable only from that worktree's own HEAD reflog, which `git worktree remove` deletes. Once
  the worktree goes they are found only with `git fsck --lost-found`, until git's gc prunes them (by default after two
  weeks). Keeping every worktree whose reflog holds a commit no branch has would keep any where a session rebased or
  amended, so Fleet does not.
- A node that stops waits for a removal under way, within its 20 s to stop («Node process»). One that ends first, or is
  killed meanwhile (every stop on Windows is), says so once at its next start: `kept` if nothing of it had been deleted
  yet (`the node stopped before anything of it was deleted`), else `removed` if the folder is gone, or `partly` (`the
  node stopped while it was removed, and git may have gone on removing it`: git runs apart from the node, so what is
  left of it, if anything, is in its folder, and its branch stays). For this it notes each such worktree in
  `removing.json` in its data dir (mode 0600) as its session is removed, before anything of it is read, marks it decided
  before it answers the forget, and again just before anything is deleted: one killed while it decides, whose forget
  the hub got no answer to, says `kept` too.
- Fleet merges nothing. A resume, a revive and a handoff run in the same worktree; a session whose worktree was deleted
  does not start again (`working directory no longer exists`).
- Older processes: the hub asks only a node whose `hello` has `worktrees` (409 otherwise: an older one would drop the
  field and use the shared folder), and `fleet_spawn` refuses when `GET /api/fleet` does not show it (an older hub). An
  older hub drops `worktree` from a forget's answer and stores `session.worktree` as any other event; an older page
  says nothing of a worktree that stays.

**The generated settings file**
- `hooks` for UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest, Stop, StopFailure and Notification: `{type:'http', url:'http://127.0.0.1:<port>/hook/<sid>', headers:{Authorization:'Bearer <secret>'}}`.
- MessageDisplay and PostToolBatch the same, with `timeout: 1`, for a worker whose Claude Code is 2.1.152 or later («Claude's words»). An older one is not given it: before 2.1.101 an event that Claude Code did not know made it ignore the whole file.
- A session with a browser: one more `PreToolUse` group, for `^mcp__playwright__.*` alone, to `/hold/<sid>` with the same header («Every session has one», the owner's hold).
- SessionStart and SessionEnd: `{type:'command', command:'<node> <relay> <url> <secret>'}`. Real Claude Code does not call HTTP hooks for SessionStart.
  The relay prints what the node answers a SessionStart with, when it is `{hookSpecificOutput: {hookEventName: 'SessionStart',
  additionalContext}}` (Lysica's digest): Claude Code adds it to the conversation and holds the first prompt until the hook ends.
- `promptSuggestionEnabled: false`: after a turn Claude Code can suggest a next prompt, grey in the empty box, which Fleet cannot tell from a draft. Its own notes would wait while it stands, and where the terminal's own cursor
  stands in that box, what Lysica sends would be refused too. Each one is also asked of a model, on the account. (`CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION` in the node's environment wins over it. That variable also draws the hint in a box before its first prompt; whether this setting takes that away too was not measured.)
- `claudeMdExcludes: ["**/.[pP][lL][aA][yY][wW][rR][iI][gG][hH][tT]-[mM][cC][pP]*/**", "**/[pP][lL][aA][yY][wW][rR]~*/**", "**/[pP][lL][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]~*/**"]` (`.playwright-mcp` under every letter case, with a stream's name after it, and by either shape of short name Windows gives it: Claude Code holds a pattern against the path as a read spelled it, and a link to the folder under another name is not covered), for every session: a page names the files a session's browser downloads into that folder of the working folder, and Claude Code takes a `CLAUDE.md` beside a file it reads for the project's instructions («Every session has one»; measured, `docs/spikes/tui-web/results/2026-12-27-planted-rules.md`).
- `statusLine`: `{type:'command', command:'<node> <statusline-relay> <url> <secret>'}`.

**State transitions**
- `spawning` → (screen classifier) `gate` → SessionStart or idle prompt box → `idle`. `stateAt` is when it came into its state; a session that was `idle` as its computer's
  Fleet restarted and goes `spawning` → `idle` as it is resumed keeps the earlier one, as it did nothing in between (a handoff, a start again or a prompt starts it anew). A session that is started again while it is told to be at a limit (its node started again) stays `spawning` at its SessionStart until its screen is read: its notice there → `limited`, its prompt box without it → `idle`.
- `UserPromptSubmit` → `busy`; `PermissionRequest` → `awaiting-permission` (`pendingPermission.summary`: the file, command or address, a plan as its text (then, as JSON, what else was given with it, but for where it is kept), a question of Claude's own as it is read (each part, `(several can be chosen)` where that is so, and its answers numbered under it, each with its description), else the tool's whole input as JSON; up to 4,000 characters, then how many are missing (a plan and what was given with it each by itself); characters that print as nothing are written out; `pendingPermission.brief`: the same, but of a tool without such a field only its arguments' names, and no event or audit carries more than that; `pendingPermission.seenAt`: when its dialog was first read, where that was told, under that `at`, before the hook came and gave it another, or before it was asked anew in its place: the tray sorts and dates its card by it; absent otherwise and from an older node, and no answer is judged by it); `PostToolUse` or `PostToolUseFailure` of the very call that was asked about (tool and input) → `busy`, or the next open question (another call's ends nothing); `Stop` → `idle` (sets `lastMessage`). Neither `Stop` nor `UserPromptSubmit` ends a question whose menu stands on the screen.
- **Several questions at once** (agents side by side): the card (here and below the tray's permission card, never a decision card of H-9's) is the one whose dialog is on the screen, by its title or question where one tool has that dialog, and by the call's own words: a command or an address under the title, all that is drawn of it (one with a sign under it that it is cut is not all), and right under a shell command the line Claude Code draws there: its description where the hook gave one, by its first 12 letters (where it is cut, as far as it is drawn), however many blank lines stand before it or in it (a command's own last line break draws one), and nothing at all there is not it; else Claude Code's own (`Run shell command`, `Run PowerShell command`) or nothing, up to the first blank line (another line there is a longer command's; Claude Code's explanation stands after a blank line), what prints as nothing (a zero-width space, a carriage return) counting as nothing and a cut start shorter than 12 characters telling nothing; a command is whole only where no sign that Claude Code cut it stands under it, blank lines between or not: no real screen of that sign is recorded, so any line that begins with `…` is taken for it (`…`, `… +3 lines`, or more after that), but the call's own description (a description that is cut counts only where its line ends in `…`); a plan by all of its letters in its frame (Claude Code draws its markdown without the marks); a file's name, with its folder where that is drawn; an MCP tool's call that is written out there (`server - title (MCP)(name: value, …)`), by just the names and values it was given, each whole or as far as it is drawn (after a «…» the rest of the line can be gone), another call of its server written out there speaking against it, and by a title that is its name as a whole; of any other tool, or drawn another way, each value it was given, and an MCP tool's server. On a dialog whose tool Fleet knows, another tool's call is its own only where that one runs a command (Monitor draws a command's dialog), never by a file, an address or what an MCP tool was given. **Where two that differ can both be the dialog, however much better one fits, it does not tell**, and neither is answered. What the sandbox asks by itself is no call's. Two calls are one only where they were given the same, a shell command's description aside (it says nothing of what is run; two calls whose difference the dialog does not show, such as a timeout, are not one, and are answered in the terminal until one of them ends); a question seen on an MCP tool's dialog with one title is not that of a dialog with another. Judged anew at every look. The only question there is also takes a dialog that Fleet cannot read (not one of its own tool's that speaks against it), if none was seen for it yet and that one says so (the command, file, address, server or the tool's name stands there as a whole) and speaks for nothing else: no other tool's title, no call written out, not the sandbox's own question about a connection. Else the card stays and an answer is refused. Two looks show one dialog where its words are the same, or where one has only its end, with more than its question on it, or within 3 s of a new size of the terminal one ends as the other does, or where one has Claude Code's explanation opened (all of the other's, at any width, then a blank line and more), both with their top. A question that left with its dialog seen still can be a look of it without its top, or with only its question, until the prompt box is drawn. **A question is ruled out only by what speaks against it** (another tool's dialog, other words): one that was seen with another dialog has this one only if all its words stand on it, and while they do not it can still be the one that is asked, so nothing else is answered. The very dialog that another question's words then claim was not its own, and it waits for that; once another question's dialog took its place it was answered in the terminal, and it is the card again only with its own dialog. One that was answered is over once the prompt box stood there, its call has ended, the dialog speaks against it (what the sandbox asked: it is not its dialog) or another question's words stand on it. Until then its key can have been lost and its dialog be drawn anew (in another size, or with its explanation opened, which Claude Code can do by itself; a dialog whose top is off the screen shows only its question, which any dialog can end in): a question that waits beside it is the card, and is answered only once the dialog speaks against the first one (one that may have been a dialog nobody could read, once the prompt box stood there, only by its own words); 5 s after its answer the first one is asked again if the dialog has all its words or is the very one it was answered on, its top on the screen. **A hook most often comes before its dialog, but the dialog does not wait for its answer** (anthropics/claude-code#12176), so a late one can follow it: an answer from the card in the first 250 ms of a dialog waits them out and the dialog is judged again, for a hook that would come just after it; an answer given without the card it is for is judged against the card the session shows. After a permission's hook (or one that does not say its event) was cut off on its way, was malformed or failed in the session (event `hook.lost`), no dialog is answered from the tray's permission card for 10 minutes, as long as a known call is remembered, not even the one that stood there then: the lost call's own dialog can look just like it and come in its place, and the screen cannot say sooner that it will not come (the spinner can be off a short screen, and a background agent's dialog comes after the turn). Limit: any hook that comes after its dialog (Claude Code gives a hook 5 s, its timeout, so a node that stalls longer loses it without a trace) can leave a dialog taken for another question.
- **A question of Claude's own** (`AskUserQuestion`) comes as a permission and is none: its options are answers that Claude wrote, so none is a yes or a no, whatever its words. No answer to a
  permission types one, whoever gives it (the page, the tray's permission card, `fleet_answer_permission`: all go through `POST /api/sessions/:id/answer`; no decision card of H-9's answers a session's question): choice 1 or 2 is refused, 409,
  nothing typed, «choose in its terminal», and choice 3 is Esc. The hub refuses 1 and 2 where its node told that tool, and the node (`packages/node/src/session/questions.ts`, `chooses`) by the tool the hook named or by the menu that stands
  there: a box or tabs before its title (`☐`, `←`), «Type something», «Chat about this», «Submit answers» or a `[ ]` before an option. A menu that no hook told of, with a title that is not on the screen or none of a permission's, takes no
  yes either: Fleet cannot see what kind of question it is, and says that. Limit: where a hook told of another tool's call, and the menu has none of those signs, it is that call's dialog as far as Fleet can tell, and is answered by the words of its options: an MCP server's form with
  the call's words on it is one such.
  - **Its no goes to it alone:** the question on the screen has to be one of the parts its hook gave, or to have the tabs of one with several parts, and of two that wait it has to be known which one stands there; else the no is refused, as another question can be drawn before its hook
    comes. (Compared without what the card spells out, and one too long for its card as its call gave it, up to 10,000 characters; a longer one is dismissed in its terminal.) So of one with several parts Esc is taken at each of them. (Where the mark is on «Chat about this», under a rule of its own, no question is seen; then the only one that waits is taken to be it.)
  - **A node says that it does this** (`dismissesQuestions` in its hello). To one that does not, an older release, which looks for a no among the options' words, the hub sends a no to such a question as `session.interrupt`, the bare Esc. That node does not look
    at what stands there first. And one that it only read off its screen, with no hook, it tells as another tool's: there it still answers by the options' words.
  - **To choose one of its answers** is the owner's, in the terminal, or the supervisor's on purpose: `fleet_keys` at a permission («What of the supervisor's goes in») takes one digit or Enter from her where her grant lets her act and a read showed her this question (ADR-024, ADR-029), and is audited as keys.
  - The page and the tray offer no yes for it: its terminal, or «Dismiss the question». Claude Code's own line under one says «Esc to cancel». Not known: whether Claude's turn goes on or ends after that Esc, which was not tried on a real one, nor was one with several parts seen drawn.
- **What the sandbox asks by itself**, whether a command may reach a website, is no call's, and no `PermissionRequest` tells of it: all of that question is read off its
  dialog (read by `packages/claude/src/classify.ts`, judged by `website.ts` beside it). `tool` is `the network` (`NETWORK`: Fleet's words, which no tool can have for a name), `summary` the website as the dialog names it (2.1.341 draws no
  port), `always` the option that stops the asking, in Claude Code's own words, with what stands behind the name in it; null where the dialog has one that cannot be read, absent where it has none. On a narrow terminal the name is put together from its lines, where each but the last reaches
  the terminal's edge. Whoever asks chose that name, so it is told only where all that the frame holds is one name (a line that ends sooner, a second `Host:`, a sign that no host's name has: then it is
  not) and the option names the same one, or `*.` and its end (one that is cut, names none or is not there says nothing against it, if the frame is on the screen from its top). Else nothing is guessed: the summary
  says that Fleet cannot read it, and quotes the option only where that has one name, in one piece, that is not at odds with what the frame shows. So nothing that whoever asks wrote reaches the card but the letters of a name.
  Once the name does stand there, the question is asked anew with it: a new `at`, the same `seenAt`.
  Another website is another question; the count beside the title (`1 of 2`) is no part of it. While its dialog stands it is the card, also where a call waits behind it, and an answer to that call is
  refused. Limit: a name with a line break or a control character can draw any dialog it likes, one for another website too, and the screen cannot tell; nor can it where a space stands right where the terminal's
  line ends, or where, with all of the frame off the screen, the name ends in the program's own words for every project («Screens»). What rules all of these out is Claude Code's own check before it asks, and nothing in Fleet: a name is
  letters, digits, `.`, `_` and `-`, or an IP address. That check is the same in every published version of its sandbox (`@anthropic-ai/sandbox-runtime`) that has the message `Denying malformed host:` (0.0.43 to 0.0.84, the newest on
  2026-12-23); 2.1.341 has that message in its strings, and which of those versions it holds was not read. And on a terminal too short for its question (7 lines at 45 columns) there is no card, and it is answered in the terminal; no answer to a call that waits is typed into it, which its last line tells.
- **A question ends** as the prompt box is drawn and its menu has been gone for 700 ms; as its menu is gone for 3 s after an answer Fleet typed, or for 700 ms after its turn ended. One whose dialog was never seen ends after 5 s, where the prompt box is drawn or its turn is over; it is remembered for 10 minutes, and is back if a dialog with its own words is drawn (answered only where no waiting question can be that dialog); so is one after a no, in the terminal or from the card, which forgets nothing that was not drawn: an agent that the no did not stop can still draw its dialog, and no other question that dialog could be is answered on it (the cost: for those 10 minutes a later call that its dialog does not tell from such a one is answered in the terminal). One that left before its dialog was known is back wherever a dialog does not speak against it (one of its tool that shows too little to tell, such as one cut before its words tell, or one with no top on the screen), and while it is, no other question is answered on that dialog, nor the tray's permission card read from the screen; such a refusal says that a call is kept in mind. The same call asked again is another question (hooks most often come before their dialogs, and a call that left can have been let run in the terminal, whose end must not end the new one). **A question can be asked anew** (A-23): where its dialog is drawn again after the prompt box stood, however short, or still stands 5 s after an answer or after keys that can answer (an Enter, a digit, shift-tab, Esc last; anyone's, `session.interrupt`'s Esc too), it can be the same call's, asked again, whose hook is still on its way: the card gets a new `at` (`seenAt` stays), and an answer that names the old one is refused. For those 5 s after such keys any yes to it is refused, and its card stays; a no is typed. That dialog takes no answer given to another call it could be the dialog of either: for 10 minutes where nothing told how the first one ended, else (its call ended, or Fleet typed the answer) for the 5 s after it was drawn in which its hook can still come, which an answer waits out. A dialog whose top is off the screen can be that of any call of the last 10 minutes that is over and that it does not speak against: there a yes to a call that waits waits out those 5 s and is looked at again as it is typed (409 if what stands there came meanwhile), and a no goes at once, so it can reach the repeated call, where it allows nothing. Limit: a yes read for the first of two equal calls can go into the second's dialog where the first one's question still stands as that is drawn; it allows the same call with the same words. A dialog that is not recognised ends nothing. A call that ended (`PostToolUse`, `PostToolUseFailure`) ends the question of the call given the same (where none was, one with the same words): of two with the same words, the other one waits on. Then: `idle` if the turn ended beside it, else `busy` after a yes or while the spinner is drawn, else `idle`.
- A permission dialog on the screen while `idle` or `busy` → `awaiting-permission`; with no hook yet, the question is the dialog's own sentence until its hook comes, and it is over as soon as another dialog stands there. A start, a handoff's too, begins with an empty screen and no question.
- **A question that no hook tells of** (F13; `packages/node/src/session/stands.ts`): any other menu, or a question whose options have no numbers, that stands in the place of the prompt box for 5 s with no
  key typed there meanwhile and no spinner beside it → `gate` with `gate: 'other'`; whether to trust another folder than the session's own, as `/cd` and `/add-dir` ask, → `gate` with `gate: 'trust'` and
  `otherFolder: true`. It is told over `spawning`, `idle` and `busy`, which go on under it: as the prompt box is drawn, or as the question has been gone for 700 ms, the state it would have without it is told. Both are answered in the
  terminal alone: the page's card for them only opens it, `POST /api/sessions/:id/trust` refuses `otherFolder`, and the hub never answers it for Lysica's base camp. An older hub or an open older page drops
  `otherFolder` and shows the button of a start's question, which the node refuses. Not told: a list without a number, a marked option and `enter to confirm`, such as `/resume`'s search; and a menu with a line
  of the conversation (`⏺`, `●`, `✻` first) above its mark and no rule at the screen's edge between, which can be one that a worker's answer quotes, as where the whole conversation is shown (ctrl+o, never recorded; the dialogs recorded in a running session have that rule). Nothing is typed there all the same.
- **An offer of Claude Code's own over the prompt box** («Screens») is such a question too, though the box is drawn: `gate: 'other'` after the same 5 s, and from the first look nobody's words go in (the owner's, the supervisor's, a first prompt, a brief, a note of Fleet's), no
  answer to a permission is typed, and of the supervisor's keys only Esc; what waits goes in once it is gone. Fleet picks none of its options. It is known by its shape alone, never by its words, and one of another shape is not told: from a rule at the screen's edge, as wide as the one that closes the box, down to the box every line is set in: a title, two or more
  options that count from 1 under each other, no mark but on one of them, and `enter to confirm` as the last paragraph. The conversation can hold all of that but the rule, as Claude Code sets each of its lines in or draws a sign before it. Limits: on a terminal so short that its
  rule is off the screen it is not known, and the box counts as free, as before; and words pasted in the very moment it comes, before the node has read it, are not held back: their Enter waits where the box under it shows them, and they are given back where it does not («Submitting a prompt»). What the owner types while it stands counts as
  typed into the box behind words of the supervisor's or of Fleet's own that wait there, as it is not known which of the two takes a key: no Enter of Fleet's is pressed behind them then. An Esc alone, whoever's, does not while the session is at rest under it, as it writes nothing in either: once it took the offer away, they go in. At rest is `idle` with no spinner drawn, where a hook said that the last turn ended, or none told of a turn since its claude started.
  Else the Esc can stop a turn, which can bring an earlier message back into the box in front of them: then no Enter is pressed. So it is while a turn waits at a permission, also where its dialog never came and the state is `idle` again after 5 s («A question ends»), and where what was asked was allowed in the terminal and no spinner shows. No hook tells that
  somebody stopped a turn, or ended it with a no: from then until its next turn has ended, an Esc at the offer keeps the words back though no turn runs, whichever state is told. The event `session.submit.undelivered` says each time that they were not sent; Lysica, answered `queued` by then, is told nothing more. Two
  cases the box cannot tell: where a draft of the owner's stood in it as the offer took the paste, that draft counts as the words, and the Enter sends it; and once somebody pressed Enter there, or typed behind words that stood in it, the hint of the queue counts as the words sent by them, also where another message is what waits.
- **Keys typed as a dialog appears** (F27): keys that can answer one, typed where the node's last look at the screen showed none, count as typed at the dialog read next, unless the prompt box still stood 250 ms after them: its
  yes is refused for 5 s, as after any such keys («A question can be asked anew»).
- A limit notice on screen, or a `StopFailure` that has one as its `last_assistant_message` or whose `error` has `limit` in it (`rate_limit`), → `limited` (also marks the account `depleted`). Screen and hook are read alike (`packages/claude/src/limit.ts`): the
  limit and when it ends (`You've hit your session limit · resets 3am (UTC)`), the same words at every width, put together from the lines that a narrow terminal breaks the notice into. What else a notice says behind
  those, and what Claude Code offers under it, is left out, as nothing tells where that ends. `You've hit your limit`, with no name, is one only with its time behind it. A `StopFailure` of a limit in other words is told as `Usage limit reached`.
- **One notice is told once.** While it stands there the session keeps the time of its limit, whatever size its terminal takes, and whichever of screen and hook tells it first, also where the hook has only `Usage limit reached` for it: the fuller
  words are kept. Where such a hook comes first, those are the words of the notice that stands under the last prompt of the conversation, also where an old one had the very same; the notice above that prompt is the old one, and gives this limit no hour. So it does where its node starts again and the resumed conversation draws the notice: its account is not told again, and the session goes from `spawning` to `limited`, never `idle` between them, whichever of its SessionStart and its screen comes first. A `StopFailure` more than a minute after the limit was told tells of a turn that ended just now, so
  that is another limit, with a time of its own. A notice the session went on after (a prompt was taken; a handoff, a revive; another limit was told) stays an old one: on every width, where the owner scrolls back to it, and where its node starts again and the resumed conversation draws it (the node saves the last 50 of each session). After a handoff or a revive any notice that is drawn before a hook tells of a turn is such an old one too, also where only a hook without words had told of it: nothing ran there yet. Between a new size and
  Claude Code's own drawing for it the terminal alone breaks the lines, inside a word too, so a notice is known by its words without their blanks, and by their start where no more can be read. One that is first read in such a moment has all its words as
  soon as they are read; the account's `depletedReason` and the `account.depleted` event keep the first ones. Of several on the screen the last one counts.
  Limits: a later limit with the very words of an old one (the same kind, ending at the same hour), or with no more than their start, is told by the hook alone. Where that hook had no words, and neither has the notice any that Fleet knows, an older notice under its own prompt, to which the owner scrolls back, lends this limit its hour. On the terminal's alternate screen, which Claude Code draws on, one that gets narrower and then wider again before Claude Code has drawn once loses what its lines held beyond the last width: there an old
  notice can read as one of another hour and be told as a new limit (2 of 6,000 such pairs of sizes, tried at random). So it can where a whole screen is drawn over the old one without clearing it first, as what stood beyond the new width is read with it (about one pair in eight, tried so); the run that was recorded, on Windows, clears it after every new
  size. And no check proves that a real notice is cut as the tests cut it: none was recorded. They draw it as 2.1.112's published source sets it, and Fleet's own model of the terminal cuts it; a look while Claude Code has drawn only half of its screen is in none of them.
- **A plan that Claude Code refuses** (ADR-058): a `StopFailure` whose `last_assistant_message` is, from its first word to the ` · ` before the address, one of three refusals (`planRefusal`, `packages/claude/src/refusal.ts`): `Claude Code can't use your Claude subscription, usually because …` (the plan ended or a payment is past due; the same of an organization's, or no seat in it) and
  `Claude Code isn't included in your plan` → `limited`, with those words as the `message` of its `limitHit`, whatever the hook's `error` says (of a session that reads other people's messages for a plugin, no more than up to the first comma); the account is `depleted` with them as `depletedReason` and `depletedUntil: null`. No screen tells it: a tool's output and pasted words can stand where Claude Code draws it. No field says it either: `planRefused` and `accountRefused` (`packages/protocol/src/plan.ts`) tell it from an account out of usage, and everything that asks for `ready` treats both alike.
  Nothing guesses an end. The account is `ready` again (`account.recovered`) once a reading of `/usage` has figures below 100 %, the node's own included, or once a turn that began there after the last refusal ended with a `Stop` (`reason: "a turn went through"`). Logged in as somebody else it is `ready` at once too, told by `account.login.changed` alone. Figures at 100 % make it out of usage as any other. A reading without figures, the same login again and a statusline change nothing; the error of a reading that found no figure at all then says that a payment can take a few minutes to count; one that found older figures, or was told to wait, says so, as for any account (ADR-058 has the table). While it is refused, one more refusal, from whichever session, is no event of the account's.
  The hub moves the session as one out of usage, and types no note of its own (`session.note`) into a session at rest there while no other account of that computer could take it on. That is nothing on its way into the session: a standing rule covers an idle worker there as on any account. The owner has one card for the account and none for each session that stopped on it.
- PTY exit → `exited`, unless Claude Code would not resume that conversation and another start follows at once («The conversation a session is in»).

**Starting can fail** (checked before node-pty, which would only report "exited 1"): the working directory no
longer exists, or `FLEET_CLAUDE_BIN` is not an executable (`claude binary not found: …`).
- On spawn: the RPC fails with that message and no session is left behind.
- On resume after a node restart, or on a handoff: the session becomes `exited` with event
  `session.start.failed {reason, error}`; the other sessions still resume and the node still starts.
- If `claude auth status` cannot run or prints nothing readable, the account keeps its status and the node emits
  `account.refresh.failed {error}`: a broken binary never makes a logged-in account look logged out.
- **An account's usage** (ADR-047) comes from its sessions' statusline and from `/usage`, read in a hidden session that types nothing else, so it spends no token. That is done when asked (`POST /api/accounts/:id/probe`) and by the node itself
  (`packages/node/src/daemon/usage-clock.ts`): each account every `FLEET_USAGE_CHECK_MS`, also while sessions work there and while it is out of usage. Not while it needs a login or its login is `unknown`, nor beside an open login of it or another
  hidden session on that computer, nor while less memory is free there than the owner wants (`presence.low`, «What a computer is used for»); within 15 s once it is logged in, or logged in as somebody else, or a minute or so where others wait before it: a look every 15 s reads one. A failure is tried again after one interval, two, four, but at least once an hour; the node's log says the first of a row, no event does, and each has `claude auth status` asked.
  A reading types `/usage` and takes the week's figure, and the five hours' where they stand there, as soon as two looks a quarter of a second apart show the same and the page does not say that it still asks (`Refreshing usage…`: the figure over that is an older one; `Loading usage data…`), nor that what it shows is older or a part (`Showing last-known usage`, `Couldn't refresh usage data`, `(couldn't refresh)`, `Partial usage data`: such a figure would be taken for how the account stands now, so none is), whatever else it goes on reading below. It knows the page by its row of tabs, and by its footer only where
  those are not on the screen: 2.1.358 draws 38 lines, and what has no room is not drawn (a check's own terminal has 100 rows). It waits by the clock: a minute from its Enter while the command is seen at work or the page asks for figures, 15 s where neither is so, and 80 s in all, as the hub waits 90 s. Where it gives up it leaves with Esc as well, but at a question, and its error says which it was
  (`the usage page did not come: …`, `the command /usage was still at work after 60 s`, `the usage page was still asking for its figures …`, `the usage page could not refresh its figures: …`, `the usage page showed no figures …`).
  Where the page says `The usage page is rate limited until 9:12am.`, or in other words that it is limited, also beside older figures, that account is told to wait, which is no failure: nobody asks for it again before that minute is over, the owner's own check and Lysica's included, which are answered at once with no `claude` started (409 `It is told to wait: Claude Code says that the usage page is rate limited until 9:12am, by its computer's clock. It can be checked again once that is over`), and no
  `r` is typed there. The time has no date and no zone: it is the next such time by its computer's clock, up to 12 hours on; any other, or none, is an hour from then, and is not said on (`… is rate limited, with no time that Fleet can read. It can be checked again an hour after it said so`): Lysica hears no words of a screen in it. It holds for that account under that login alone. Nothing of the account changes for it: its figures stand with when they were read. The node's log says the first of a row of these too, apart from failures; of each kind, the first since the node started is one.
  The last check of each account is kept in `state.json`: a node that starts again waits as it would have, whether that check worked, failed or was told to wait, and whatever a statusline said since.
  Of all these checks one runs at a time on a computer: another that is asked for has its turn after it. Where a login of the account is open it is refused (409 `a login of <name> is already under way: finish or close it first`), and one that runs, or waits for its turn, when a login is opened is ended (409 `the check of its usage was ended: a login is already under way there`). Figures read while the login changed are dropped.
  The node's own reading makes an account `ready` only where its figures had it at 100 %, it is `depleted` for that, or its plan was refused (above); one that a notice stopped below that waits for `depletedUntil`. Any reading that finds it still at 100 % sets `depletedUntil` anew (the reset where it is known, else an hour on).
  That guessed hour makes an account whose own figures had it at 100 % `ready` only where the node reads none by itself (`0`, `presence.low`, a login left open, two failures in a row): else the next reading does.
  A statusline changes nothing where a window it speaks of is over, or where it has less of the same window used than was known (more than a point); where it says nothing new, `usage.observedAt` stays.
  A reading whose panel has no five hours drops the figure from before, unless its reset is known and still to come. Of an account logged in as somebody else, the figures read before are dropped, and the reading that follows says whether it is still out of usage; seen logged out in between, it is `ready` at once. `DELETE` of an account ends the node's own reading first; any other session there refuses it.
  The hub's pick of an account («the most headroom») goes by the week's figure and then the five hours'; one that is not known, or whose window is over, counts as 50 %. An account last read at 100 % in a window that is not known to be over, so `ready` by that guessed hour alone, comes after every other. Lysica is started again on such a one of her own, and a task's worker on such a one of the task's (the `accountId` it was filed with, or where its worker before was started), only where no other there has usage left.
  The session of the node's own reading sends no event, and a limit notice on the screen of any reading changes nothing: its panel is what counts. Any reading is started with `--strict-mcp-config`, `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` and `DISABLE_AUTOUPDATER=1`, and a transcript of it is deleted. `usage.observedAt` says when it was last read, and the page shows it, from 75 minutes on without a level's colour; `fleet_status` gives it as `usageReadAt`, beside figures whose window is not over (`usageNow`). `fleet_status` says `planEnded: true` of an account whose plan is refused, and never its words.
- If it names another address than the account had, the node emits `account.login.changed {from, email}`, once: the account's sessions go on under that login. An account that is logged out, or whose login tells no address, keeps the one it had, for the login that comes next. Only addresses are compared («A handoff and whose conversation it is»).

**Stopping and cleanup** (`stopPty`, `terminateTree` in `packages/terminal`)
- Stop = SIGHUP to `claude` (what a closing terminal sends), up to 4 s for it to exit (it runs SessionEnd hooks), then
  SIGKILL. Then everything it started is ended too: its process group (the PTY child leads its own) and every
  descendant seen before the stop and again before a SIGKILL, including ones that moved to their own process group:
  SIGTERM, then SIGKILL after 1 s. A remembered process is signalled only if the same pid still runs the same command
  line. Fleet never signals its own process, its ancestors or its own process group.
- **On Windows**, which has no signals, a stop closes the session's console instead (`packages/terminal/src/winstop.ts`). Windows itself
  then tells each process that has that console, `claude` and what it started that kept it, as a SIGHUP would: one at a time, the newest
  first, each with 5 s before Windows ends it and tells the next. After the same 4 s `claude` alone is ended by its pid, which is its own
  for as long as node-pty holds the process open; a process beside it that ignored the hang-up can have used up those 4 s, and then its
  SessionEnd hooks do not run. What left the console (started detached, or with a console of its own) is not ended: `terminateTree` does
  nothing there. Before Windows 11 24H2 (build 26100), where closing a console holds up the whole node until all in it have ended, `claude` is
  ended at once instead: those hooks never run, and what shares its console can live on.
- **On Windows each terminal has a copy of node-pty's native part to itself** while its process runs (`packages/terminal/src/winnative.ts`).
  In the one list that node-pty 1.1.0 keeps for all of them, two processes that ended in one moment crashed the node, whether stopped or ended by
  themselves. The copies (`conpty.1.node`, …) are written beside the original in `node_modules` as they are needed, and stay there; where one cannot
  be written, that session does not start, and the refusal says why. Each is loaded by its whole path, once that very file was found the same as
  the original, byte for byte, or was just written from it.
- **A stop that is over while `claude` still runs has failed.** `session.kill` is answered with 409 `the stop failed: its claude is still running
  on this computer (process 4242)`; the session stays in the state it was in (so a restart of the node brings it back), and another stop tries again. A handoff then starts nothing on
  the other account and changes nothing: 409 `handoff failed: the stop failed: …`. If that `claude` ends later, the session is shown `exited`
  then. On Windows nothing typed reaches it any more, a prompt neither, though the session still shows its state: its console is closed. For a login, a usage check or a reader the node's log says it, and what was asked of it is answered as ever.
- When `claude` exits by itself (`/exit`, a crash), its process group and the processes the last scan saw are ended
  the same way: the session is over and nothing can reach them.
- Stop is idempotent. A kill (owner, supervisor, or Fleet's own as a task ended) always wins over a handoff or node shutdown already under way: the
  session ends `exited` and the handoff fails with 409 `the session was stopped during the handoff`. So it is until the `claude` on the other account is
  started, also where the one it leaves has ended and what that one started is still being ended; from then on the stop ends the new one. A session that somebody
  started again after such a stop, as the hub does with Lysica (`session.revive`), runs on where it was, and the handoff fails the same way; one that was not stopped is not revived between its two `claude`s (409, as for a second handoff).
  A session that had ended before is not waited for, though what its last `claude` started may still be being ended: only the check of the other account's login is (up to 5 s). A stop in that wait fails the handoff the same way, one after the start ends the new one.
  Started again in that wait it stays where it is, and the handoff fails with 409 `the session was started again during the handoff`; one that is stopped while its own start again waits for the login is not started: 409 `the session was stopped as it was being started again`.
  Removing a session between its two `claude`s is refused (409 `session is still running; kill it first`).
- One handoff of a session at a time: a second one meanwhile (asked by another hub during a release, say) fails with
  409 `a handoff of this session is already under way`.
- While the node shuts down it refuses spawn, handoff, login and probe (`node is shutting down`, 503).

**What sessions take** (O-12, `packages/node/src/resources`, `packages/protocol/src/resources.ts`)
- A session is its `claude` and everything it started: its process tree and group, and what outlived the shell that
  started it, once a reading saw it there. Every 10 s the node asks the operating system once for all sessions (nothing
  while none runs, unless the owner has programs looked out for: «What a computer is used for» goes by the same answer) and sends each one's memory in MB (1024 x 1024 bytes) and its CPU since the reading before in % of
  one core (250 is two and a half cores; null in its first reading), with the node's own total.
- Memory is what its processes hold for themselves, in RAM or paged out, so sessions can be added up and one the computer
  paged out because it ran short takes no less: Linux `Pss_Anon` + `Pss_Shmem` + `SwapPss` of `smaps_rollup`, where a page that
  several processes share (a program that forked, a browser) is split among them, or `RssAnon` + `RssShmem` + `VmSwap` of `status`,
  which count it whole in each, for a process the node may not look into; Windows the private bytes
  committed (Task Manager's «Commit size»: more than its «Memory», as it counts what a process asked for and has not used
  yet). macOS has only `ps`'s resident size, which counts shared program files too and so reads higher, and leaves out what
  macOS compressed or swapped, so on a Mac that runs short it reads lower.
- The node's total is the computer's, or on Linux the container's or service's own where a cgroup v2 above the node has
  a limit (`memory.max`, `cpu.max`); under cgroup v1 it is the whole computer's. Its `memMb` is RAM in use, so the sessions
  of a computer that pages can take more than that.
- A command that starts and ends between two readings counts on Linux only, where its parent is given its CPU time.
- The cost, measured: Linux 6 ms per reading with 300 processes (`/proc`, no process started), and 1 to 9 ms more, off the node's
  own thread, for each process of a session; Windows 10 to 40 ms with
  650, through one hidden PowerShell that stays while sessions run or programs are looked out for (35 to 65 MB; the first answer takes 0.5 s; the programs' names add nothing that shows: 10 ms with and without, 590 processes); macOS two
  short commands per reading (`ps`, `vm_stat`), not measured. Readings take a twentieth of the time at most: a slow one
  moves the next one away, by 100 s at most. One that fails or takes over 5 s, whatever part of it stalls, is logged once and not
  sent, and holds nothing up: its late answer is dropped, and no other is asked until the system lets go of it. A read that the Linux
  kernel never answers also keeps the stopping node from exiting by itself: Docker, Kubernetes or the keeper end it after their grace.
- The hub keeps each node's last reading in memory only: nothing in the database. It drops one when the link closes or
  after 2 minutes without another.
- Each reading says in `node.refuses` why the node would refuse a new worker at that moment: the first sentence of the refusal (no
  session's name is in it), or null. A limit that cannot be read, `FLEET_MAX_SESSIONS` too, is told this way, with `limitMb` null; one that cannot be measured is
  not, as no reading is sent then. `fleet_status` shows it as `refusesWorkers`. Once a session of that reading has stopped, the hub leaves its memory out of `node.sessionsMb`, and the refusal too once what remains is within the limit, in
  `GET /api/resources` and for the tasks that wait, until the next reading; a limit that cannot be read goes on refusing. That sum gives no room by itself: the node is asked again for a waiting
  task, and its own check decides.
- **The limit** (`FLEET_MAX_MEMORY_MB`): while the sessions together take more than it, new work is refused with 409:
  `node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: build
  2100 MB, web 1400 MB, api 900 MB. Stop one to start another`. New work is a worker's spawn, and the revive or handoff of
  a worker that is not running. A hidden session (a usage check, a reader) is in the total and not among the named, since `fleet_status`
  does not show it. Where the limit holds without those that can still end by themselves the refusal names none and says to wait: `node memory cap held: … (FLEET_MAX_MEMORY_MB). A short check of Fleet's own is
  running, and ends by itself. Ask again in a few minutes`. One no longer ends by itself once its stop failed and it runs on,
  or once it is 240 s old, longer than any lasts. Where that passes the limit, nobody waits for it: `node memory cap reached: with a check of
  Fleet's own that did not end, its sessions take … (FLEET_MAX_MEMORY_MB). Restart that computer to end the check, or stop a session there` (the last part only where that makes room: such checks alone are within the limit).
- **Never refused by it:** Lysica (her spawn, revive and handoff: the owner frees memory by asking her), a session
  resumed when the node starts (a restart or a release must bring back all it had), the handoff of a running session
  (it takes what it took, and keeps its place while it has no claude), a login, a usage check or a reader. Nothing that runs is stopped or paused. What a restart resumes comes back
  all at once, also after the system killed the node's container for its memory: idle, without what it had started. That
  this then fits is not measured.
- **A reader counts and is never refused** (`account.read`, «Node <-> hub»; it is a hidden session, role `probe`). While it runs, what it takes is
  in the sessions' total, and it holds a place like anything that just started, so a worker may have to wait for it to end. The limit does not stop
  it: a computer runs one at a time, it is over in about 210 s at most (45 s to be ready, 150 s to answer, and some 15 s to take the text and
  to end), it has no tool to start anything with, and somebody waits for the summary, which would fail just while the computer works hardest.
- A start asks for no reading and waits for none: each is judged on the last regular one, about 10 s old at most where the
  system answers quickly, up to 105 s where it is slow, and never over 2 minutes (below). So what a session took on since is not seen
  yet; one that ended since counts no more, and one that started since holds a place. Nothing waits between a spawn's arrival and
  its session either: a hub that loses the link as it asks finds the session when the node is back, and starts no second one.
- **One check for both limits.** `FLEET_MAX_SESSIONS` (`node session cap reached (8)`, 409) and this one are asked together, before
  a spawn, a revive and the handoff of a worker that is not running. The session cap counts every session that runs but usage checks and readers,
  and holds for Lysica's spawn and revive too, not for her handoff. A session between the two claudes of a handoff counts for both.
  A `FLEET_MAX_SESSIONS` that cannot be read refuses what a `FLEET_MAX_MEMORY_MB` that cannot be read refuses, and nothing else: `node session
  cap unreadable: FLEET_MAX_SESSIONS=8x is not a whole number from 0 to 1000. No new work starts on this node until it is fixed`.
- **What just started holds a place.** A claude takes a few MB as it starts and hundreds later, so until a reading taken a minute after its
  start a session counts as what the older ones take on average, 700 MB at least, or as what it takes where that is more. Several starts
  asked for at once, by a spawn, a revive or a handoff, then pass only as far as there is room for them grown. Past the limit by that count alone, the refusal is `node memory
  cap held: its sessions take 3505 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 1 just started and will grow, so they count as
  7000 MB for now. Ask again in a minute`. It is an estimate: the sessions can still pass the limit, the last one let in by what it grows to,
  and any that grows more or later than that; nothing is stopped for it.
- **A limit that cannot be measured is not lifted.** While readings fail the last one holds for 2 minutes (counted from the
  node's start if none ever worked); after that new work is refused with 409 `node memory cap not measurable: …`, which says
  what the system answered, until a reading works, the limit is unset or no session runs. What is never refused stays so.
- Every one of these refusals starts with `node memory cap` or `node session cap`, and the hub knows them by that
  start alone: 409 whatever follows, since a session's name is free text. Which kind it is stands before the colon (`packages/protocol/src/room.ts`, `roomKind`):
  `node memory cap reached`, `held`, `unreadable` or `not measurable`. A refusal over the session cap has no kind: the page marks the computer for one that cannot be read, and shows its words as they are. Else the page goes by the kind: `reached` and `unreadable` mark the computer as needing the owner; `held` does not, as it is over in a minute or a few (what just started has grown, or a short check of Fleet's own has ended; one that did not end is `reached`, and the page says so); no computer is marked for `not measurable`, which comes with no reading: a refused start and a task that waits say it. A task meets them by waiting (see «Tasks»).

**Node process** (`packages/node/src/main.ts`)
- SIGINT, SIGTERM, SIGHUP (terminal closed): stop every session as above, keep them "running" in `state.json` so the
  next start resumes them, release the lock, exit 0. A second signal, or a stop still running after 20 s, SIGKILLs
  every session's process group at once and exits. On Windows it kills none and exits: each session's console closes with the node, and Windows
  ends what runs in it, as above.
- An uncaught exception takes the same graceful path and exits 1. An unhandled promise rejection is logged and the
  node keeps running.
- After a crash or SIGKILL of the previous daemon, before resuming anything: a `claude` from the last run that is still
  alive (it ignored the hangup, or is still shutting down) is ended with its tree, if its command line still names
  the session id; processes listed in `procs.json` that still run the recorded command line are ended. Event
  `session.orphan.reaped {pids}`. Limit: a process that leaves claude's process group in the moment between the last
  look and claude's death is not seen.
- At each start, a worktree's removal that the last run left under way (`removing.json`) is reported once as
  `session.worktree`, `kept`, `partly` or `removed`, and dropped from the list («A session's own worktree»). No git is
  run on it again: what is left stays for the owner, where the event says.

**Hub process**: SIGINT, SIGTERM, SIGHUP close every socket (1001), the HTTP server and the database, then exit.
`EADDRINUSE` is reported plainly. An uncaught exception is logged and exits 1; nodes keep their sessions and redial.

## fake-claude test switches

- A prompt `env NAME` answers `env NAME=<value>` (or `(unset)`): what reached the session's environment.
- A prompt `plan …` opens the plan dialog; a no ends that turn with no hook.
- A prompt `bash <command>` opens a command's dialog, with Claude Code's tip; the command is never run.
- A prompt `use <tool>` fires that tool's `PreToolUse` and `PostToolUse` hooks and nothing else, as Claude Code does for its own (`ToolSearch`, for one). A group's `matcher` is read as Claude Code reads it (none, empty or `*`: every tool; only letters, digits, `_`, `-`, spaces, `,` and `|`: a name or a list, compared whole; else a regular expression), the call waits for its `PreToolUse` hooks, and one that answers `permissionDecision: 'deny'` stops it: no `PostToolUse`, and the answer is `Denied <tool>: <reason>` (fake-claude's own words: no real screen of a denied call is recorded).
- A prompt `browse <url>` opens a page in the session's browser as Claude Code calls a tool of an MCP server (W-1, ADR-040): the call is `mcp__playwright__browser_navigate` with `{url}`, it waits for its `PreToolUse` hooks and a `deny` stops it as above; then the `playwright` entry of `--mcp-config` is started as a child over stdio (its `command` and `args`, its `env` over fake-claude's own, in the working directory; at the first call and once, kept for the calls that follow), asked `initialize`, `notifications/initialized` and `tools/call browser_navigate`, and `PostToolUse` follows with what the tool answered. The answer is `Opened <url>`; where the tool fails, the server does not answer or the config names none, `PostToolUseFailure` in the place of `PostToolUse` and `Could not open <url>: <the first line of why>`. The server ends with fake-claude: its input closes, and one that has not left 3 s later is ended through its own handle. The line drawn for the call (`⏺ playwright - browser_navigate (MCP)(url: "…")`) and the answers are fake-claude's own words: no real screen of an MCP call is recorded. With `--tools ""` it is only words.
- Started with `--tools ""` (a reader's session), it answers a prompt with the first fenced `json` example in it, and creates no file and calls no tool.
- A prompt `context` answers with what its SessionStart hooks told the conversation (or `(no context)`): a hook's
  `additionalContext`, or plain output, whole up to 10,000 characters and past that as a file's path and the first 2,000. A
  prompt typed while those hooks run waits for them. `/clear` starts a conversation that knows nothing, under a new session id;
  `/compact` keeps the conversation without what it knew; both run the hooks again (`source` `clear`, `compact`). A `--resume`
  still knows it, and says `seconds_since_last_response`.
- An `email` in `<configDir>/.fake-credentials.json` says whom that folder is logged in as. Then each line of a transcript names it (`account`), and a `--resume` of a conversation begun under another one asks whose it is
  (below), but not with `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`, which every session of Fleet's has: then it goes on in that conversation, under the login that is there. With `"asks": true` beside the `email` it asks all the same, for what Fleet does then. Without an `email`
  nothing asks: real Claude Code asks wherever the two logins differ. `<configDir>/.fake-goes-on.json` keeps the pairs it is not to ask about again.
- `FAKE_CLAUDE_DELAY_MS` (turn delay), `FAKE_CLAUDE_ANSWERS` (JSON, `{"words": "answer"}`: what it answers to a prompt that holds these words, in place of the echo; a list in place of the answer is a turn step by step: `say <words>`, `write <words>` (not ended yet), `use <Tool>`, `early <Tool> …` (calls made together, whose hooks come before the words that precede them), `apart <Tool> …` (the same, each ended before the next begins), `refuse <Tool>` (a call that may not run, which only `PostToolBatch` tells), `cross <words>` (the answer, whose words come after its `Stop`), `helper <words>` (a turn begins by itself after this one, with these words in an agent's report), `wait <file>` (until it is in the working folder); the last words are the answer), `FAKE_CLAUDE_READ_MS` (how long it reads the images of a paste, 60), `FAKE_CLAUDE_PCT_PER_PROMPT` (usage per prompt), `FAKE_CLAUDE_LOG` (debug log); `<configDir>/.fake-usage.json` sets usage, and with `"refused": true` that its plan has ended or is unpaid.
- Beside the figures in `.fake-usage.json`: `"tall": true` draws the `/usage` page of 2.1.358, `"limitedUntil": "9:12am"` the one that was told to ask no more, and `"workMs"` is how long the command is at work before its page comes, none without it.
- `FAKE_CLAUDE_LINGER=1`: start two helpers that do not exit with fake-claude (one in its process group that ignores SIGHUP and SIGTERM, one detached in its own session) and write `{claude, sessionId, helpers}` to `<cwd>/.fake-claude-procs.json`.
- `FAKE_CLAUDE_STUCK=1`: ignore SIGHUP, SIGTERM and a closed terminal (a claude hung while shutting down).
- In a paste with a line that ends as an image's path does (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`), each such file it can read shows as `[Image #1]` in its prompt box, 60 ms later, and the other lines stand behind them as words. The answer then begins `Saw image/png of 11 bytes`, one after another, so that a test sees which bytes arrived.
- `print <bytes>`, one more step of a list in `FAKE_CLAUDE_ANSWERS`: written to its terminal as they are, as what a command of a worker's prints can be, a question to the terminal among them (H-20).
- Processes started by these switches exit on their own after 120 s.

## Screens fake-claude must reproduce

These are taken from the real 2.1.341 spike (`docs/spikes/tui-web/results`). The
classifier in `packages/claude` matches these strings, so keep them verbatim. A gate or a permission dialog stands where the
prompt box was: while the box is drawn, the same words are only quoted. The box is the one that the last rule on the screen closes;
the session's name can stand in its upper rule.

- **Trust:** `Quick safety check: Is this a project you created or one you trust?`, with options `❯ No, exit` and `Yes, I trust this folder`, and footer `enter to confirm · esc to cancel`. The default selection is "No, exit"; Down then Enter trusts.
- **Another folder's trust** (`/cd <folder>`; the words are from the strings of 2.1.355, it was not seen drawn): in the place of the prompt box `Moving to a new directory:`, the folder, `This session hasn't worked here before. Is this a directory you created or one you trust?`, the options `❯ No, stay put` and `Yes, move here`, with no numbers, and `enter to confirm · esc to cancel`. No hook tells of it. What a yes shows is not recorded: fake-claude draws its box again and stays in its folder.
- **Another account** (as an owner's computer showed it on 2026-12-24, on resuming a conversation begun under another login; no numbers before its options): under a rule of `▔` over the whole width `This session belongs to another account`, `Started as    <email>` and `Logged in as  <email>`, then `❯ Exit Claude Code`,
  `Change login`, `Copy to <email> and continue`, `Continue, and don't ask again for <email> → <email>`, and `enter to confirm · esc to exit`. A copy goes on under a new id in a file of its own (`SessionStart`, `source: fork`). What the second and the last do beyond their words was not seen: fake-claude opens its login screen, and goes on in the conversation itself.
  fake-claude runs the `SessionStart` hooks of the resume while it stands: inferred from the seconds in which the node called two such sessions idle first, not measured (a prompt box drawn before the question would look the same).
  When it comes to a session of Fleet's, and what Fleet does then: «A handoff and whose conversation it is».
- **An offer over the prompt box** (seen on 2026-12-26 with 2.1.358, once a turn had ended; no hook tells of it): the one menu that does not stand in the place of the box, but right over it: a rule as wide as the terminal, a title, a line on it, `❯ 1. Yes`, `2. Not now`,
  `3. Don't show again`, `enter to confirm · esc to cancel`, then the box with its rules and its footer. Fake-claude draws it as a turn ends whose prompt ends in `then offer`, with words of its own; a digit, an Enter or Esc takes it away, and anything else typed there is lost. What real Claude Code does with a prompt that is typed there is not known.
- **Onboarding:** `Let's get started.` and `Choose the text style that looks best with your terminal`, with the theme list; Enter continues.
- **Login:** `Select login method:` with `❯ 1. Claude account with subscription · Individual, Team, or Enterprise`, `2. Anthropic Console account · API usage billing` and `3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI`.
  - After choosing 1: `Browse to the following URL to sign in:` plus a URL, then `Paste code here if prompted >`.
  - Entering a code (fake: any non-empty code) shows `Login successful. Press Enter to continue…`.
- **Main:** header `Claude Code v<ver>`, `<Model> · Claude Max`, `<cwd>`; a prompt box between two `─` rules starting `❯ `; footer `  ⏵⏵ <mode> mode on (shift+tab to cycle)`.
  - The box as 2.1.358 draws it where it shows the terminal's own cursor (recorded raw on Windows, `docs/spikes/tui-web/results/2026-12-24-hint-windows`, `dark-native`): that cursor
    (`ESC[?25h`) behind what stands in the box, and no caret drawn; in an empty box a hint, dim (SGR 2) to its last letter, the cursor on its first. Fake-claude's is always `Try "how does <filepath> work?"`, cut with `…` in the last column of a narrow
    terminal, and drawn until the conversation has its first prompt: after a turn was not recorded, as the run had no account, and there its box is empty. On every other screen the cursor is hidden. Not drawn: the caret of 2.1.358's other way, an inverse cell with the cursor hidden (as 2.1.353). What is typed or pasted is drawn in the terminal's own colour, never dim. With `!` as the first sign typed, shell
    mode draws `!` where the mark was, the hint behind it.
- **Agent view** (← on an empty box; Esc returns): `Your session moved to the background · enter to open · esc to return · ctrl+c twice to exit and end it`,
  the sections `Needs input`, `Working` and `Completed`, and a box between two dim rules that holds the hint `describe a task for a new session`, its
  first letter inverse under the caret, the rest grey (`38;2;168;168;168`, not dim); footer `enter to return · space to reply · ctrl+x to remove · ? for shortcuts`.
- **Turns**
  - Busy: `✻ Thinking… (esc to interrupt)`.
  - User line: `❯ <prompt>`.
  - Answer: `⏺ <text>`; done line: `✻ Baked for 1s`.
- **Permission:** `Do you want to create <file>?` with options `❯ 1. Yes`, `2. Yes, and switch to accept edits…` and `3. No`.
- **Command** (drawn by 2.1.271 on macOS at 120 and 45 columns; the record is `TIP` and `TIP_45` in `packages/claude/src/screens.testkit.ts`): `Bash command`, right under it at the same column `Tip: auto mode handles these prompts for you — choose "switch to auto mode" below`, an empty line, the command and its description set in, then `Do you want to proceed?` with `❯ 1. Yes`, `2. Yes, and always allow access to <folder>…` (not for every command), `3. Yes, and switch to auto mode · auto mode handles these prompts for you` and `4. No`. The tip is no part of the command, and choice 2 of an answer («stop asking») never takes «Yes, and switch to auto mode», in this dialog or in another: where there is no other such yes, the answer is refused.
- **Plan** (as 2.1.341 drew it on Linux, 2026-12-23): under a `▔` line `Ready to code?`, `Here is Claude's plan:` and the plan, without the marks of its markdown, between two `╌` rules; at the foot of the screen, under a `─` rule
  that is set in, `Would you like to proceed?` with `❯ 1. Yes, and use auto mode`, `2. Yes, manually approve edits` and `3. Tell Claude what to change`, `shift+tab to approve with this feedback` under that; footer `esc to cancel`.
  fake-claude draws the strings of 2.1.353 instead, one under the other below a `─` rule: its last option is `3. No, keep planning`.
- **Other tools** (form not recorded): title `Tool use`, then `<server> - <tool> (MCP)(<key>: <value as JSON>, …)` or `Web Search("<query>")`, `Do you want to proceed?`.
- **Connection** (as 2.1.341 drew it on Linux with its sandbox on, 120 columns, 2026-12-23; not seen on a narrower terminal): under a `─` rule `Network request outside of sandbox`, at the right of that line `1 of 2` where more than one question
  waits, a blank line, `Host: <host>` between two `╌` rules, a blank line, `Do you want to allow this connection?` with `❯ 1. Yes`, `2. Yes, and don't ask again for <host>` and `3. No, and tell Claude what to do differently`; footer
  `enter to confirm · esc to cancel`. The program's strings have ` in any project (user settings)` right behind this dialog's own (2.1.341, 2.1.355 to 2.1.357): Fleet reads the second option with that behind the host too,
  which was not seen drawn (fake-claude does not draw it). For its first quarter of a second no option has the mark. No `PermissionRequest` comes with it, only a `Notification` some seconds later (`A sandboxed command needs network access`; fake-claude sends none). After an Esc the command fails and
  the turn goes on. In fake-claude: `reach <host> [<host> …]`.
- **Limit reached:** `You've hit your weekly limit · resets Dec 16 at 10pm`, behind `  ⎿ ` and a no-break space. Where the terminal is narrower, its words go on in the next line, set in under its first. Not recorded: that is how 2.1.112's
  published source sets it, and how Claude Code was recorded to break its own texts at 60 and 30 columns (`docs/spikes/tui-web/results/2026-12-20-box-windows`). By that source the time has its zone behind it (`(Etc/UTC)`), and a dim line can stand right under
  the notice, in the same place (`/upgrade to increase your usage limit.`); fake-claude draws neither. Its `StopFailure` has the notice as `last_assistant_message`, as the [hooks reference](https://code.claude.com/docs/en/hooks) says.
- **Plan refused:** `Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)`, the words as a live session had them on 2026-12-31. Where they stand and how they are broken is taken from the limit notice, the `error` of their `StopFailure` (`unknown`) and that a
  `UserPromptSubmit` comes before it are guesses, and so is the `/usage` panel without figures (`No usage to show`): none was seen. Fleet reads none of the four.
- **`/usage`**
  - Tabs line `Settings  Status   Config   Usage   Stats`.
  - `Current session`, then a bar line `<bar>  <n>% used`, then `Resets 3pm (Etc/UTC)`.
  - `Current week (all models)`, then `<bar>  <n>% used`, then `Resets Dec 16 at 10pm (Etc/UTC)`.
  - Footer `←/→ to switch · esc to close`.
  - As 2.1.358 drew it (2026-12-31, read off the screen of three checks; `packages/claude/src/usage-panel.test.ts` has it whole): under the tabs a picture of three lines, `Current week (all models) · Up to 2x`, the bar, `Resets Jan 5, 2027, 9pm (Etc/UTC) · day 3 of 7`, a second week for one model, `What's contributing to your usage?` with
    `✻ Scanning local sessions…`, drawn anew for 15 s and more, `Usage credits`, `Session` and the footer: 38 lines, cut at the terminal's last row, with no `Current session` on any of the three. For a moment first it had an older figure and `Refreshing usage…` in the place of some of it. On a busy computer the command was at work for 20 s before that (`❯ /usage`, a spinner, `esc to interrupt` under the box).
  - In the place of the figures: `✘ The usage page is rate limited until 9:12am.`, then `Session` and the footer `←/→ to switch · r to retry · esc to close`.
  - Not seen drawn, so not where they stand, and not in fake-claude; read out of the program (2.1.356 to 2.1.358): `Loading usage data…`, `Showing last-known usage`, `Couldn't refresh usage data`, ` (couldn't refresh)`, `Partial usage data`, `Per-model breakdown unavailable`, `rate limited until `, `requests temporarily limited — try again in a moment`,
    `Claude is temporarily limiting requests to the usage page (not your usage limit). Try again in a moment.`, and `Remote cost unavailable (`, which is about a cloud session's cost alone.
