# @fleet/hub

`fleet-hub`: the one server everything meets at. It serves the web UI, holds the registry of nodes, accounts and
sessions that nodes report, relays terminals to browsers, answers the REST API the browser and the supervisor use, keeps
the event and audit log, moves a session to another account when its own runs out, and keeps Lysica, the commander and
the fleet's only supervisor, awake, with her studio and voice on the owner's Gemini key (ADR-005, ADR-008). Under
`fleet-keeper` it serves the connections the keeper hands it, takes part in canary releases and rolls them out to the
nodes (ADR-006). It keeps the owner's vault of non-Claude secrets and the grants that let a session read some of them
(ADR-010), and reports the health of the master's MongoDB and Postgres with pgvector when configured (ADR-012). Level 2
([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol`, `@fleet/gemini`, `@fleet/vault`, `@fleet/datastores` and
`@fleet/web` (to find the built UI), never `@fleet/node`.

## Interface
- The process: `bin/fleet-hub.mjs` → `src/main.ts`, configured by `FLEET_HUB_*` and the other variables in
  [`docs/spec.md`](../../docs/spec.md) «Configuration». Its surface is HTTP: the web UI, `/api/*`, `/ws` (browsers),
  `/ws/node` (nodes). Under `fleet-keeper` (`FLEET_KEEPER=1`, with an IPC channel) it does not listen on the public port:
  it serves the sockets the keeper passes it, listens on a private `127.0.0.1` port for the keeper's probe, and speaks
  the keeper channel (`@fleet/protocol`'s `keeper.ts`).
- `@fleet/hub` (`src/index.ts`), for tests and tooling: `Hub`, `createServer`, `Auth`, `loadSecrets`, `Db`, `HttpError`,
  `LysicaKeeper`, Lysica's parts (`lysicaCharter`, `findLysica`, `planKeep`, `MediaStore`, `LYSICA_NAME`, `LysicaDeps`) and
  the rules (`pickAccount`, `arbitrate`, `waitPredicate`, `waitTimeout`, `rolloutPlan`).

## Boundary
The hub never runs `claude` and never sees a Claude credential (P-3): it holds only its own secrets
(`<data>/secrets.json`: cookie key, node, API and owner tokens; no owner password, ADR-013) and, when set, `GEMINI_API_KEY`, which
it sends only to Gemini and never to a node, a session, an MCP config, a log or a response. Vault values leave it only
in the answer to a reveal or a read by a credential allowed it, and a session's vault token only in that session's
spawn; neither is ever in an event, an audit, a log or an error (ADR-010). It reaches nodes only
through the messages of `@fleet/protocol`, over the links nodes dial in.

## Ports
SQLite through `node:sqlite` (`store/`), the WebSocket links (`ws`), the filesystem for the web UI's `dist/` and
Lysica's pictures (`<data>/lysica/media/`) and her persona file (`FLEET_LYSICA_PERSONA`, default `<data>/persona.json`), the vault through `@fleet/vault` (`<data>/vault.db`, its key in the OS keychain
or `<data>/vault.key`; unopenable: its routes answer 503 with why), MongoDB and Postgres through `@fleet/datastores` (`FLEET_MONGO_URL`, `FLEET_PG_URL`; opened lazily, a store down only makes `GET /api/datastores` say so), Gemini through `@fleet/gemini` (null without a key: those routes answer
503), and the clock. Configuration comes in as `HubConfig`, built from the environment in `main.ts` only.

A feature that must remember something takes `db.state('<feature>', parse)` (`store/state.ts`, ADR-016): JSON by key, kept
across restarts and releases. Its shape grows by optional fields only, since two releases share the file; a value both
hubs of a release change is changed with `update`, in one transaction, never read on one and written back from what it read.

## Domain
Who may do what (`rules/arbitration.ts`: the owner always; the supervisor never on login or probe sessions, never while
the owner types, only with the drive grant or, for workers, the owner's "Lysica drives every worker" switch), which
account takes over a depleted session (`rules/rotation.ts`), which accounts are at the owner's per-account session cap
(`rules/caps.ts`: running workers and supervisors plus starts not answered yet; `Hub.rpc` refuses a spawn, revive or
handoff onto a full account with a 409, every pick skips it, and a rotation it blocked runs once a place frees up),
what the supervisor may still spend (`rules/budget.ts`, V-4: its workers at once, its starts an hour and its studio
calls a day, from its own records in `store/budget.ts`; past one, a 429 that says when a place frees),
what a wait waits for (`rules/wait.ts`), and in which order
a release moves the nodes (`rules/rollout.ts`: least to lose first, the supervisor's node last), and what a spawn may
ask of the vault and a browser (`rules/vault.ts`: secrets that exist, the supervisor only those open to agents; one
live session per browser profile per node). The credential decides the actor (`auth/`): the cookie and owner token are
the owner, the API token is always the supervisor; a session's vault token (`vault/`) opens `GET /api/vault/session/:name`
and nothing else.

## Inside
Components behind their `index.ts`, in one direction: `errors.ts` and `rules/` ← `store/` (with `grants.ts`, sessions' vault
grants, `profiles.ts`, the browser profiles on record, and `budget.ts`, what the supervisor spent), `auth/` ← `lysica/` (her
charter, the owner's persona file, finding her session, what keeps her awake, the words she is told a release in, the picture store) ← `fleet/` (`hub.ts` the registry, events,
audit and RPC; `rotation.ts` moves a session whose account ran out and sends its resume prompt; `caps.ts` the
per-account session cap's starts in flight and its 409; `budget.ts` the supervisor's budget: what it spent, its workers by spawn id (where each runs, and starts a node did not answer, for nodes whose sessions the hub cannot see now), its holds in flight;
`recall.ts` sessions and accounts as last reported, listed after a restart while their computer is away; `keeper.ts` keeps Lysica awake, and names the sessions of hers it replaced, which the gate leaves out while their computer is away; `news.ts` what became of Fleet's releases and she has not heard, `teller.ts` tells her, never over a message the owner has not sent (`drafts.ts`); `prompts.ts` who sent each prompt Lysica takes (A-17): only what a route sent has a sender, every word of it, a long one's too; nothing typed in her terminal is kept, and words sent once are somebody's once on either hub of a release; `nodes.ts` the node links;
`relay.ts` browsers and the
terminal splice; `sockets.ts` heartbeats; `releases.ts` the release desk and the rollout) ← `memory/` (what of the
events becomes memory, the feed that records it, embeds and prunes; RFC 002 §3), `tasks/` (the task runner: briefs
to workers, leases, outcomes by done-check; RFC 002 A-4), `vault/` (sessions' vault tokens: minted, hashed, checked,
dropped with their session; ADR-010), `datastores/` (MongoDB and Postgres opened lazily, their health with a timeout, errors redacted; ADR-012) and `keeper/` (`channel.ts` the hub's end of the keeper
channel) ← `api/` (`server.ts` plumbing and upgrades; `fleet.ts`, `sessions.ts`, `accounts.ts`, `suggestions.ts`,
`lysica.ts`, `persona.ts`, `memory.ts`, `tasks.ts`, `release.ts`, `vault.ts`, `datastores.ts`, `state.ts` the routes; `router.ts`, `common.ts`, `http.ts`) ← `main.ts`.

`digest/` (A-17), above `workstreams/` and below `api/`: what Lysica is told as her conversation starts. `records.ts` is what
goes in, in which order and whose words may, pure, with the port the decision cards (H-9) fill (`CardSource`, none until then); `text.ts` fits it into
`DIGEST_MAX` and says what was left out, pure; `digest.ts` reads the records, decides whether a start gets one and counts it for the provenance gate. Her
computer's question arrives in `fleet/hub.ts` (`digestFor`, set in `main.ts`); her tool's route is `api/digest.ts`.

`workstreams/` (A-21), beside `tasks/`: the owner's objectives, each with its timeline, its next step and its end. `rules.ts` is
what one accepts (whose words, which parent, when it may end, how long), pure; `store.ts` the records, on `db.state`;
`follow.ts` writes the end of a linked task on them, when it happens and again after every pass of the task runner, for one that ended
on a hub already replaced. Its routes are `api/workstreams.ts`.

## Verification
`npm --workspace @fleet/hub test`: credentials and actors (`auth/auth.test.ts`), the rules and node-error mapping
(`rules/rules.test.ts`), handing node links over without dropping a call in flight and the release desk's owner switch
(`fleet/fleet.test.ts`), Lysica's charter and picture store (`lysica/lysica.test.ts`), what keeps her awake
(`lysica/keep.test.ts`, `fleet/keeper.test.ts`; across a release, `fleet/keeper-release.test.ts`; told of a release once, `fleet/keeper-news.test.ts`, in `lysica/news.test.ts`'s words; its stand-in hub
`fleet/keeper.testkit.ts`) and routes (`api/lysica.test.ts`),
her persona: the built-in one byte for byte without a file, the safety layers out of its reach, a broken file (across a
restart too) and copied before a change replaces it, an edit by hand audited, a newer release's keys and kept persona left for it, a rename that keeps her session (`lysica/persona.test.ts`, `fleet/keeper-persona.test.ts`, `api/persona.test.ts`),
the owner-only routes and forget's arbitration and audit (`api/routes.test.ts`), the web UI's files and their caching, and a stop that lets a download being sent finish (`api/http.test.ts`);
handing over to a new release and being rolled back to: late links sent on with 1012, the typing window after a hub
takes the port, resume prompts and rotations across hubs, a rollout resumed, typing holding a supervisor release
back, a keeper's connection served on standby, a silent node left out of the nodes the hub reports to its keeper's health check (`api/handover.test.ts`); long polls ended at once by a stop, a hand-over, a hang-up or a removed session,
what they answer then, and a wait asked wrongly refused with a 400 (`api/waits.test.ts`); the per-account session cap
on spawns, picks, handoffs, revives, starts in flight, inventories and rotation retries (`api/caps.test.ts`; its state
alone, `fleet/caps.test.ts`); the supervisor's budget on spawns, task filings, handoffs that restart and studio calls, in
flight, a spawn answered late, a canceled task's worker, across a restart, a node not reported yet (503), Gemini failures billed or not, never the owner's (`api/budget.test.ts`; its state alone, `fleet/budget.test.ts`; a filed task's worker
waiting for a place, `tasks/tasks.test.ts`); the vault's routes, grants at
spawn, the session token on its one route (dead while its session is exited; a supervisor's grant only while the secret
stays open to agents), a browser profile refused while held, and no value or token in an event, a
log or a data file (`api/vault.test.ts`, with its rules in `rules/vault.test.ts`); the datastores unconfigured, up, down, slow and recovering, with no URL, user or password in the answer or the log, and against real servers when `FLEET_TEST_PG_URL` and `FLEET_TEST_MONGO_URL` are set (`datastores/datastores.test.ts`). The suites under `api/` share a real hub, server and stand-in node (`api/world.testkit.ts`).
Workstreams: what is refused, loops, the timeline that only grows, a linked task's end and a rollback (`workstreams/workstreams.test.ts`); the source from the credential, the audit without words, outside words out of the list and refused on the record, a close undone, a restart and a release, with a task that ends during it (`api/workstreams.test.ts`).
Her digest: its size at the edge, what gives way, words held back, each state in which a session waits for the owner, for which session and when (`digest/*.test.ts`); over a real link, after a `/clear`, before and after she read a worker, and with prompts nobody sent through Fleet, hers under the API token, what is typed in her terminal, a long message with a report behind it, a tool that failed, tools looked up, and a login code typed in her terminal or sent from the page at a login screen found in no file, event nor memory (`api/digest.test.ts`; how a prompt is matched to its sender, and for how long one waits, `fleet/prompts.test.ts`).
What a restart and a release keep (`api/state.test.ts`; the door alone, `store/state.test.ts`).
The page's door without a password, against DNS rebinding, other origins and forms (`api/login.test.ts`, its rules in `auth/browser.test.ts`). The e2e suite runs the real hub: auth boundaries (`platform.spec.ts`), arbitration and audit (`supervisor.spec.ts`),
Lysica with a fake Gemini (`lysica.spec.ts`), her conversation reset (`digest.spec.ts`), her persona (`persona.spec.ts`), rotation (`rotation.spec.ts`), restarts (`durability.spec.ts`), clean
shutdown (`hygiene.spec.ts`) and canary releases under `fleet-keeper` (`release.spec.ts`).

## Observability
Every event nodes report and every audited write is in SQLite (`/api/audit`, `/api/sessions/:id/events`) and streamed to
browsers; the vault's are `audit.vault.*` by name; a release's steps are `release.*` events and the owner's or supervisor's request is `audit.release`. The
process logs to stderr with a `[fleet-hub]` prefix: where the vault key lives (never the key), what is wrong with the persona file (once; also the event `lysica.persona.failed`), a datastore going up or down (never its URL), socket errors, dropped peers, failed requests (a 500
is a hub bug and is logged with its stack).

## Documentation
[`docs/spec.md`](../../docs/spec.md) (routes, auth, arbitration, close codes, «Releases») and
[ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md). A new route goes in the
route file of its area with its line in the spec's REST block (`G-DOCS-SYNC` checks both ways) and an e2e test; a new
decision about who may act goes in `rules/` with a unit test, then into the route through `guard`.
