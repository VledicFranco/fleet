# @fleet/mcp

The `fleet` MCP server: the tools the supervisor (a Claude Code session the owner starts; Lysica is one, ADR-005) uses
to see and drive the other sessions, her studio (pictures and search through the hub's Gemini), and the plugins' tools,
which the hub lists and this server passes on (ADR-017). Every tool is a call to the hub's REST API with the API token, so
the hub's policy, grants, arbitration and audit apply, and the supervisor can never widen its own permissions (D-3). Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports only `@fleet/protocol`.

## Interface
- `@fleet/mcp` (`src/index.ts`): `registerFleetTools(server, client)` registers the sixteen `fleet_*` tools
  (`fleet_status`, `fleet_digest`, `fleet_list_sessions`, `fleet_spawn`, `fleet_send_prompt`, `fleet_wait`, `fleet_read_screen`, `fleet_browser_look`,
  `fleet_last_message`, `fleet_answer_permission`, `fleet_interrupt`, `fleet_keys`, `fleet_handoff`,
  `fleet_probe_usage`, `fleet_kill`, `fleet_release`); `registerStudioTools(server, client, files?)` registers the five studio tools
  (`gemini_design_image`, `gemini_edit_image`, `gemini_look`, `gemini_search`, `gemini_gallery`) on `/api/lysica/*`;
  `registerObserveTools(server, client)` registers `fleet_counts`, what failed, was refused and which tools she used, by day, on `GET /api/observe` (O-4), and `fleet_health`, how the owner's computers are and held up, on `GET /api/observe/health` (O-19);
  `registerTaskTools(server, client)` registers the five task tools (`fleet_task_start`, `fleet_tasks`, `fleet_task`,
  `fleet_task_brief`, `fleet_task_cancel`; RFC 002 A-4): only `fleet_task_brief` answers with the words a task was filed with. `registerWorkstreamTools(server, client)` registers the seven workstream tools (`fleet_workstreams`,
  `fleet_workstream`, `fleet_workstream_open`, `fleet_workstream_add`, `fleet_workstream_next`, `fleet_workstream_close`, `fleet_workstream_reopen`) on `/api/workstreams*` (A-21); `fleet_workstream_open` and `fleet_workstream_next` give one of the owner's domains by its id (H-13), and say with `todo` that it is a to-do and who does it: how she keeps one and what she does on its day is in the words of `fleet_workstream_open` and `fleet_workstream` alone, and what keeps its card in step with it in those of `fleet_workstream_next`, `fleet_workstream_close` and `fleet_event_triage` (A-13).
  `registerMemoryTools(server, client)` registers the four memory tools (`memory_search`, `memory_facts`,
  `memory_remember`, `memory_forget`) on `/api/memory/*` (RFC 002 §3); `registerVaultTools(server, client)` registers the two
  vault tools (`vault_list`, `vault_read`) on `/api/vault/agent*` (ADR-010); `registerEventTools(server, client)` registers the two
  event tools (`fleet_events`, which names with each event the workstreams that wait for its source (V-17), and `fleet_event_triage`) on `/api/events*` (ADR-020); `registerCardTools(server, client)` registers
  `fleet_card_ask`, which asks the owner by a decision card of Lysica's own and answers with its id and state alone and, for a question asked already, the names of what differs, on `POST /api/cards` (V-8), and takes no card without the workstreams it is about, or an empty list for none (V-17), and
  `fleet_card`, one decision card as the hub records it, its question and labels fenced (A-3), with the hub's word on whether it is hers (`forYou`), on
  `GET /api/cards/:id` (H-9); with `act` a card names what it asks leave for, and where a standing rule of the owner's covers that it is done and there is no card, and with `rule`
  she drafts one (H-10); `registerIdleTools(server, client)` registers `fleet_idle` (which workers stand still, what she may do there, and how the owner wants them managed) and `fleet_idle_leave` (ADR-038);
  `registerRuleTools(server, client)` registers `fleet_rules` (which stand, their limits and how much is used, without their words) and
  `fleet_rule_take_back`, on `/api/rules*`: no tool grants one; `registerConnectionTools(server, client)` registers `fleet_connections`, the owner's accounts outside
  Fleet with what each is for and how she reaches it, as states, on `GET /api/connections` (E-5, ADR-031);
  `FleetClient(hubUrl, token)` is the hub REST client they share.
- `@fleet/mcp/main` (`src/main.ts`): the stdio server process, with all of these and the plugins' tools. The node starts it
  for a supervisor session through `--mcp-config` with `FLEET_HUB_URL` and `FLEET_API_TOKEN`; it exits with its session
  (stdin closes).

## Boundary
Talks to the hub over HTTP only; it never reaches a node, a PTY or a credential, and never holds the Gemini key (the hub
calls Gemini). The studio touches the disk only for pictures: a local reference must be an image file, and `saveTo`
writes a new image file (checked before anything is painted) and never overwrites one. The API token it holds always
acts as `supervisor` (the hub decides who may do what from the credential, never from request data). It knows no plugin:
names, schemas, deadlines and answers are the hub's.

## Ports
`FleetClient` is the port to the hub: tools take it as an argument, so a test hands in a stub. `StudioFiles` (read,
exists, write, cwd) is the studio's port to the disk. Every call has a deadline (`timeoutMs`), so a hung hub becomes a
tool error, not a stuck supervisor. Every deadline stays under 300 s, where Node's fetch gives up on an answer whatever
the deadline says: `fleet_wait` waits 270 s at most per call and answers `timedOut`, so the supervisor calls again. The
relay takes the place of the SDK's two handlers that list and call tools, and keeps them for this server's own tools, since
`McpServer` takes zod shapes and a plugin's tool comes as JSON Schema; with an SDK that keeps them elsewhere the plugins'
tools are left out, and stderr says so.

## Domain
**States only, and two fenced reads** (A-3, ADR-024). The status tools (`fleet_status`, `fleet_list_sessions`, `fleet_wait`)
and the tools that act answer with states, counts and identifiers only (`STATES_ONLY_TOOLS` in `@fleet/protocol`, which the
hub's provenance gate counts as steering nothing): a session's name and folder through `asIdentifier` (null: withheld), a
worker's own branch (N-7) only in its node's form, `fleet/` and a slug, through the same guard (else null), the
tool a question asks for through `askedTool`, a tool counted by `fleet_counts` only where it is Claude Code's own or one this server has
(`register.ts` keeps their names, the plugins' too; the rest is `other`), a release's changes and rollout as counts and states, a suggestion by id. That a session never had its first prompt is a flag (`firstPromptUnsent`: true, or in Fleet's words that Fleet sends a task's again by itself, or that it may be in). Among
the session tools, a worker's words (which website it wants to reach, too), and the words of such a prompt with why it did not go in, come only through `fleet_last_message` and `fleet_read_screen`, and what a session's browser shows (the address, the title and the content of the tab in front: a page's words) only through `fleet_browser_look` (ADR-040): Fleet's JSON first, then
one JSON line each between two marks made for that answer, under a label that says they are data. Elsewhere they come
labelled, not fenced, and counted all the same: `memory_search`'s hits hold a worker's replies word for word, and
`fleet_workstream` marks an entry `outside`. `memory_remember`, which acts, answers with kept facts as well: the hub counts them as it
serves them, and one kept from outside text comes by its id alone while her conversation holds none (A-18). `fleet_spawn`'s schema takes only a slug for `name` (`NAME_BY_SUPERVISOR`), so
she learns the rule from the tool; the hub's 400 stays the authority for any other client. `fleet_last_message` also reads her suggestions
that still wait for a session the fleet no longer lists (by the id the status gives them), and reads a session's question from
the hub's `GET /api/sessions/:id/asks`, the one route of this server's that tells the hub she was shown it: the hub takes her yes (1 or 2, or `fleet_keys` at a permission with any keys but `esc`
alone) only to the question that read last served her, and her no always (A-3, ADR-024). At any other screen the hub and the session's computer take her keys and prompts only where that
screen does (A-23, ADR-029): the tools' descriptions say which, and a refusal comes back as a 409 with why. What it cannot know is whether the model read what
this server showed: the route is a record of the read, like the header below, not proof (ADR-007, «The gate's known gaps»). Every call to the hub says this
server answers states only (`MCP_HEADER`), which the hub writes into each `gate.shadow` audit; without it, the hub counts
the fleet's state it serves as a read of outside text, since a server from before A-3 quoted workers from it.
`fleet_status` adds to the fleet's state how many outside events wait (`GET /api/events`, ADR-020) and what each session and node
takes (`GET /api/resources`, O-12), each left out on a hub from before it; one that fails takes neither the other nor the
domains with it. A computer that no release moves has `byHand` there, and one that a rollout skipped `why`: fixed words, as `release: null` and `skipped` alone read as a fault (`byhand.test.ts`).
How a supervisor's intent maps onto the hub: a session is named by id, id prefix or name; a prompt to an observe-only
session becomes a suggestion for the owner (`suggested: true`); a refusal (403 grant, 409 human typing) comes back as a
tool error with the hub's words. `fleet_release` asks for a release of the release branch (ADR-006): the hub answers 403
unless the owner has switched on «Lysica may release», and the keeper refuses the supervisor anything but the branch's
current tip (403). `vault_read` reads only a secret the owner left open to agents (403 otherwise), and `fleet_spawn`'s
`secrets` grants a worker only those; the hub audits each by name (ADR-010). Once the owner has domains (ADR-021),
`fleet_status` lists them and every answer about a worker has its `domain`; which folders, accounts and secrets a domain
has is the owner's to read. `fleet_spawn` with `worktree` (N-7) waits past the hub's wait for the checkout and starts
nothing when `GET /api/fleet` does not show that node can make one (an older hub or node would use the shared folder; a
node whose git cannot says why);
every answer about a worker in its own worktree has its `branch` (null when it is not in its node's form). A plugin's tool never takes the name of one of
Fleet's; when the list is asked and what a hub that is away means is in the spec («Plugins»).

## Inside
`client.ts` (REST client and name resolution: `findSession`, `findSessionOrHeld`), `fence.ts` (the fence around words Fleet did not write), `register.ts` (the tool helper: JSON results, errors as tool errors, and the names of all tools it put on a server) ←
`tools.ts` (the fleet tool table), `studio.ts`, `memory.ts`, `tasks.ts`, `workstreams.ts`, `events.ts` (what other people wrote
fenced and apart), `cards.ts` (asking by a decision card, and reading one: Fleet's record of it, its maker's words fenced, never what somebody outside wrote on it), `rules.ts` (the owner's standing rules), `connections.ts` (the owner's accounts outside Fleet), `observe.ts` (what fails and how the computers hold up, in numbers) and `vault.ts` (the tools of each), `plugins.ts`
(the relay of the plugins' tools) ← `main.ts` (process wiring and exit). `stub.testkit.ts` is what `tools.test.ts`, `byhand.test.ts`,
`reads.test.ts`, `memory.test.ts` and `states-only.test.ts` share (a server that collects tools, a stub hub client); the other tests bring their own.

## Verification
`npm --workspace @fleet/mcp test` (`tools.test.ts`): the tool set, `fleet_release`'s request, `fleet_wait`'s ceiling, suggestion versus accepted, a prompt to be sent again, refusals as tool errors,
probe sessions hidden, what sessions take (and a hub that cannot say), the status tools' answers as ids, states and counts with names and folders guarded, `fleet_probe_usage`'s figures and times, the figures of `fleet_status` that still hold and when they were read, and that a plan is refused, never in its words (`usage.test.ts`), the client's bearer token, states-only header and error text, the vault tools' routes and `fleet_spawn`'s secrets,
browser, slug-only name and worktree (refused before anything starts on a Fleet that predates worktrees, or a git that cannot make one); `studio.test.ts`: references and `saveTo` refused
before anything leaves the machine or is painted, the real extension, never overwriting; `plugins.test.ts`, through the real
SDK: a plugin's tool listed with the hub's schema and called through the hub, a change told once, an impostor's name
refused, a hub that is away or has no plugins, its tools counted by name; `observe.test.ts`: the days she asks for, whole, and only names Fleet knows, the rest added up as `other`, or, a computer or session that is gone, left out; `events.test.ts`: nothing from outside stands out of its fence, and a decision answers with ids
and states alone; `cards.test.ts`: a card asked as she wrote it and answered with states alone, a card read by its id, how it ended and that the owner chose it, its maker's words only inside the fence, never its `outside`; `rules.test.ts`: an act done under a rule comes back as done, a draft needs its whole limit, and no tool grants;
`memory.test.ts`: what she is told to keep and with which source, and when to name a domain (A-18);
`reads.test.ts`: a worker's screen and words only inside a fence made for that answer, a permission's
question told whole there, as the hub serves it to that read (on a hub without the route, the fleet's state's copy), and answered as it was read, and a suggestion read once its session is gone; `states-only.test.ts`: every tool of `STATES_ONLY_TOOLS` against a hub
whose every record, walked from the protocol's schemas (each option of a union in a hub of its own), holds planted words in each string
field but those it names with a reason (the hub's info, a TypeScript type, is planted by hand; the domains are walked from the
owner's whole `Domain`), and a name or folder with no control, markup or invisible character, a sentence included, still shown:
ADR-007's known gap, pinned. The walk runs a second time with a slug that names its field, which passes the guard: it may come
out only at a session's name and folder, so a field shown through `asIdentifier` anywhere else fails. A worker's own branch
comes out only in its node's form (`fleet/` and a slug), and in any other is withheld. What `fleet_counts` shows is held against words in the
very form of each name, which the walk's plants do not have: they come out only where the hub alone writes (a feature, a route).
`packages/e2e/tests/supervisor.spec.ts` and `lysica.spec.ts` drive the real server over stdio against a real hub (the
latter with a fake Gemini), and `npm run e2e:live` lets a real Haiku supervisor use it.

## Observability
Every write a supervisor makes lands in the hub's audit log (`/api/audit`, actor `supervisor`); this process writes only
startup errors and a relay that cannot work to stderr.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Arbitration» and «Plugins». A plugin's tool needs nothing here. Any other new tool:
add it to `tools.ts` on an existing hub route (or add the route first, with its spec line), extend `tools.test.ts`, and name
it in the supervisor charter (`packages/hub/src/lysica/persona.ts`) if Lysica, the supervisor, should reach for it.
