# @fleet/mcp

The `fleet` MCP server: the tools the supervisor (a Claude Code session the owner starts; Lysica is one, ADR-005) uses
to see and drive the other sessions, and her studio (pictures and search through the hub's Gemini). Every tool is a call
to the hub's REST API with the API token, so the hub's policy, grants, arbitration and audit apply, and the supervisor
can never widen its own permissions (D-3). Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports only `@fleet/protocol`.

## Interface
- `@fleet/mcp` (`src/index.ts`): `registerFleetTools(server, client)` registers the fifteen `fleet_*` tools
  (`fleet_status`, `fleet_digest`, `fleet_list_sessions`, `fleet_spawn`, `fleet_send_prompt`, `fleet_wait`, `fleet_read_screen`,
  `fleet_last_message`, `fleet_answer_permission`, `fleet_interrupt`, `fleet_keys`, `fleet_handoff`,
  `fleet_probe_usage`, `fleet_kill`, `fleet_release`); `registerStudioTools(server, client, files?)` registers the five studio tools
  (`gemini_design_image`, `gemini_edit_image`, `gemini_look`, `gemini_search`, `gemini_gallery`) on `/api/lysica/*`;
  `registerTaskTools(server, client)` registers the five task tools (`fleet_task_start`, `fleet_tasks`, `fleet_task`,
  `fleet_task_brief`, `fleet_task_cancel`; RFC 002 A-4): only `fleet_task_brief` answers with the words a task was filed with. `registerWorkstreamTools(server, client)` registers the seven workstream tools (`fleet_workstreams`,
  `fleet_workstream`, `fleet_workstream_open`, `fleet_workstream_add`, `fleet_workstream_next`, `fleet_workstream_close`, `fleet_workstream_reopen`) on `/api/workstreams*` (A-21).
  `registerMemoryTools(server, client)` registers the four memory tools (`memory_search`, `memory_facts`,
  `memory_remember`, `memory_forget`) on `/api/memory/*` (RFC 002 §3); `registerVaultTools(server, client)` registers the two
  vault tools (`vault_list`, `vault_read`) on `/api/vault/agent*` (ADR-010);
  `FleetClient(hubUrl, token)` is the hub REST client they share.
- `@fleet/mcp/main` (`src/main.ts`): the stdio server process. The node starts it for a supervisor session through
  `--mcp-config` with `FLEET_HUB_URL` and `FLEET_API_TOKEN`; it exits with its session (stdin closes).

## Boundary
Talks to the hub over HTTP only; it never reaches a node, a PTY or a credential, and never holds the Gemini key (the hub
calls Gemini). The studio touches the disk only for pictures: a local reference must be an image file, and `saveTo`
writes a new image file (checked before anything is painted) and never overwrites one. The API token it holds always
acts as `supervisor` (the hub decides who may do what from the credential, never from request data).

## Ports
`FleetClient` is the port to the hub: tools take it as an argument, so a test hands in a stub. `StudioFiles` (read,
exists, write, cwd) is the studio's port to the disk. Every call has a deadline (`timeoutMs`), so a hung hub becomes a
tool error, not a stuck supervisor. Every deadline stays under 300 s, where Node's fetch gives up on an answer whatever
the deadline says: `fleet_wait` waits 270 s at most per call and answers `timedOut`, so the supervisor calls again.

## Domain
How a supervisor's intent maps onto the hub: a session is named by id, id prefix or name; a prompt to an observe-only
session becomes a suggestion for the owner (`suggested: true`); a refusal (403 grant, 409 human typing) comes back as a
tool error with the hub's words. `fleet_release` asks for a release of the release branch (ADR-006): the hub answers 403
unless the owner has switched on «Lysica may release», and the keeper refuses the supervisor anything but the branch's
current tip (403). `vault_read` reads only a secret the owner left open to agents (403 otherwise), and `fleet_spawn`'s
`secrets` grants a worker only those; the hub audits each by name (ADR-010).

## Inside
`client.ts` (REST client and name resolution), `register.ts` (the tool helper: JSON results, errors as tool errors),
`tools.ts` (the fleet tool table), `studio.ts` (the studio tools), `main.ts` (process wiring and exit).

## Verification
`npm --workspace @fleet/mcp test` (`tools.test.ts`): the tool set, `fleet_release`'s request, `fleet_wait`'s ceiling, suggestion versus accepted, refusals as tool errors,
probe sessions hidden, the client's bearer token and error text, the vault tools' routes and `fleet_spawn`'s secrets and
browser; `studio.test.ts`: references and `saveTo` refused
before anything leaves the machine or is painted, the real extension, never overwriting.
`packages/e2e/tests/supervisor.spec.ts` and `lysica.spec.ts` drive the real server over stdio against a real hub (the
latter with a fake Gemini), and `npm run e2e:live` lets a real Haiku supervisor use it.

## Observability
Every write a supervisor makes lands in the hub's audit log (`/api/audit`, actor `supervisor`); this process writes only
startup errors to stderr.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Arbitration». A new tool: add it to `tools.ts` on an existing hub
route (or add the route first, with its spec line), extend `tools.test.ts`, and name it in the supervisor charter
(`packages/hub/src/lysica/persona.ts`) if Lysica, the supervisor, should reach for it.
