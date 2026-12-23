# Decisions (ADRs)

A decision someone could question six months from now ("why is it like this?") gets an ADR here: one file, one
decision, numbered in order (`ADR-NNN-what-was-decided.md`, the next free number is printed at session start). The
founding decisions (D-1 … D-8) and why the P-rules exist are in [ADR-009](ADR-009-the-roadmap-lives-in-github-issues.md), from the removed RFC 001.

**Format** ([`_template.md`](_template.md)): Status (Proposed or Accepted, with who accepted it, when, and their words),
Date, Decided by, Context (facts, each checkable), Decision (numbered), Alternatives rejected, Consequences, and a
**Wrong if:** line anyone can check. A `Proposed` ADR binds nothing (CLAUDE.md, Law 5). An accepted one is amended by a
new ADR that names it, never edited to say something else.

| ADR | Decision | Status |
|---|---|---|
| [ADR-005](ADR-005-lysica-the-commander.md) | Lysica, the commander: the supervisor with a persona, a voice and Gemini's studio, on the owner's own accounts; drive on every worker is an owner switch | Accepted 2026-12-12 |
| [ADR-006](ADR-006-canary-releases-through-fleet-keeper.md) | Fleet updates itself through fleet-keeper: canary releases of the hub and the nodes, rolled back on failure; the supervisor releases only when the owner allows it, and only the release branch | Accepted 2026-12-12 |
| [ADR-007](ADR-007-harness-kernel-and-fleet-memory.md) | CreditComex's harness library as `@fleet/harness`, a fleet-wide memory (`@fleet/memory`, hybrid search), and the supervisor's provenance gate in shadow mode | Accepted 2026-12-18 |
| [ADR-008](ADR-008-lysica-is-the-supervisor-and-always-awake.md) | Lysica is the fleet's only supervisor, and the hub keeps her awake (revive, move, start, retire a duplicate) | Accepted 2026-12-14 |
| [ADR-009](ADR-009-the-roadmap-lives-in-github-issues.md) | The roadmap lives in GitHub issues labelled `roadmap`; RFC 001 is removed and its founding decisions live in this ADR | Accepted 2026-12-17 |
| [ADR-010](ADR-010-a-local-vault-and-session-browsers.md) | The hub keeps an encrypted vault of the owner's non-Claude secrets that sessions read by grant, and a session can have a Playwright browser with a persistent profile the supervisor uses only once the owner opens it | Accepted 2026-12-17 |
| [ADR-011](ADR-011-releases-share-their-dependencies.md) | A release shares its dependencies' files with the release it is built from (hard links where no clone exists), never with the checkout, its shared files read-only | Accepted 2026-12-17 |
| [ADR-012](ADR-012-fleet-in-docker-and-the-master-datastores.md) | Fleet runs in Docker under fleet-keeper (a redeploy is the canary release), and the master carries MongoDB and Postgres with pgvector behind `@fleet/datastores` | Accepted 2026-12-17 |
| [ADR-013](ADR-013-no-owner-password-the-vpn-is-the-wall.md) | The page needs no password: the owner's VPN is the wall, and the cookie still decides who is the owner | Accepted 2026-12-18 |
| [ADR-014](ADR-014-every-agent-works-in-its-own-worktree.md) | Every agent works in its own worktree, never in the clone's checkout, and assumes other agents share the clone | Accepted 2026-12-17 |
| [ADR-015](ADR-015-fleet-on-a-local-kubernetes-cluster.md) | Fleet runs on a local Kubernetes cluster (k3d, one Helm chart); every agent gets test environments through the same canary as production; local CI runs its checks at once in containers | Accepted 2026-12-18 |
| [ADR-016](ADR-016-features-keep-state-on-the-hub.md) | Any feature keeps its state through one door on the hub's SQLite file; the registry, the page's preferences and the node's unsent events survive a redeploy | Accepted 2026-12-19 |
| [ADR-017](ADR-017-mission-control-and-plugins.md) | The main page is one infinite canvas with a fixed layer over it, and an ability plugs into it as one package behind one contract; plugins only read, and a reader with no tools writes their summaries | Accepted 2026-12-20 |
| [ADR-018](ADR-018-the-roadmap-has-outcomes-horizons-and-native-links.md) | The roadmap is epics (outcomes) with tasks as sub-issues, one horizon each (now, next, later), order as GitHub's «blocked by» links, requirements in a fixed shape, and one tool to keep it; amends ADR-009 | Accepted 2026-12-20 |
| [ADR-020](ADR-020-one-door-for-what-happens-outside.md) | What happens outside Fleet comes in through one door (`EventSource`), waits in one queue and gets one of five outcomes; a signed webhook is the first source, and a signature is a credential on that route alone (amends ADR-013) | Accepted 2026-12-22 by the owner, who connects no outside webhook until A-2 is enforced |
| [ADR-021](ADR-021-a-domain-is-the-owners-configuration.md) | The owner describes each domain (a job, a business, the home) in one JSON file the hub reads when it starts and refuses with the line of a mistake; a worker belongs to the domain with the deepest folder around its own, for as long as its conversation lasts | Accepted 2026-12-22 by the owner |
| [ADR-022](ADR-022-lysica-starts-with-a-digest-of-fleets-records.md) | Lysica's conversation starts with a digest the hub builds from its own records (never a transcript) when her computer asks, 8,000 characters at most, without the words she wrote after reading outside text | Accepted 2026-12-22 by the owner |
| [ADR-023](ADR-023-the-owner-chooses-the-commander-among-personas.md) | Fleet ships two built-in personas with their own looks (Lysica, Aurora); while nobody chose, the page asks who commands first; the owner saves their own over a built-in one and switches among them, in the one persona file | Accepted 2026-12-22 by the owner |
| [ADR-024](ADR-024-status-tools-answer-states-only.md) | Lysica's status tools answer states, counts and identifiers only, a session's name and folder through one guard; among the session tools, a worker's words come only through two fenced, labelled reads that the gate counts (amends ADR-022) | Accepted 2026-12-20 by the owner, for what that yes covered; six additions by agents await the owner's reading (none is undone by a line of its own): the x-fleet-mcp header, the held-suggestion read, the guard's width, the hub taking her yes only to a question her fenced read showed her (once her computer runs A-3's MCP), a decision card's words only inside the fence, and a worker's branch in her status, in ADR-025 |
| [ADR-025](ADR-025-removing-a-session-removes-its-worktree-only-when-nothing-would-be-lost.md) | Removing a session removes its own git worktree only when nothing would be lost (nothing uncommitted, nothing ignored but folders one command rebuilds: `node_modules`, `.venv`, `__pycache__`, `dist`, `build`, `target`; its work in the main checkout's branch, nothing deleted through a link); otherwise the worktree stays and Fleet says where and why. One writer per folder for tasks holds | Accepted 2026-12-22 by the owner (AC-3 and rule (b) since 2026-12-20); decision card N-7-OD still waits |
| [ADR-026](ADR-026-the-owner-accepts-eleven-known-risks.md) | The owner accepts eleven risks the threat model listed, each until the task that closes it ships: nothing stops ten of them, and the eleventh is stopped in the code but not yet proved in a real page | Accepted 2026-12-22 by the owner |
| [ADR-027](ADR-027-the-weather-comes-from-open-meteo.md) | The weather comes from Open-Meteo, which is told a rounded place, about hourly, only when the owner writes one; several missed times of a schedule are one event | Accepted with the owner's yes to the push that brings it to main; the owner is asked about the provider in that request |
| [ADR-028](ADR-028-a-forged-answer-to-lysicas-card-is-accepted-for-now.md) | The owner accepts that whoever is inside their private network can answer a card Lysica asked, until a credential got without the owner's enrolled device can answer no card (O-2's AC-5) | Accepted 2026-12-22 by the owner |
| [ADR-029](ADR-029-what-the-supervisor-types-goes-only-where-the-screen-takes-it.md) | What Lysica types goes into a session only where its screen, looked at in that moment, takes it: at a prompt box, or as one known answer to a question she read; whether to trust a folder is the owner's alone, and a handoff's yes to it belongs to one start (amends ADR-024, decision 7) | Accepted 2026-12-23 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them; the owner named A-23 themselves |
| [ADR-031](ADR-031-the-owners-accounts-are-one-list-over-whoever-keeps-each.md) | The owner's accounts outside Fleet are one list over whoever keeps each (a plugin's connection, a browser profile that keeps a login; W-3 a saved workflow); Lysica finds one by reading what it is for; one browser is one domain's, and its own switch is the grant; amends ADR-024, decision 4, and ADR-010 §7 | Accepted 2026-12-23 by Lysica, on the owner's word to take the product decisions |
| [ADR-032](ADR-032-lysica-is-told-that-outside-events-wait.md) | Fleet tells Lysica, between turns and after the owner's own words, how many outside events wait and from which source, once for each that is new and never with a word of one; her answer to that is not read out | Accepted 2026-12-23 by Lysica, on the owner's word to take the product decisions; a limit by the hour comes before the first outside webhook |
| [ADR-033](ADR-033-a-routine-is-a-stored-brief-the-hub-files-as-a-task.md) | A routine is a stored brief the hub files as an ordinary task at its time, with no state-machine library; a new one, or one that does more, starts after one yes of the owner's | Accepted 2026-12-22 by Lysica, on the owner's word to take the product decisions |
| [ADR-035](ADR-035-work-a-restart-cut-goes-on-by-itself-once.md) | A session whose turn or question a restart of its computer cut goes on by itself, once, told to look first at what is done; cut again within the hour, or where that is not safe or not possible, the owner is asked with one card | Accepted 2026-12-23 by Lysica, on the owner's word to take the product decisions |

## Moved or removed (cites in code and older documents still mean these)
| Cite | Where it is now |
|---|---|
| ADR-001 (fractal component architecture, `G-FCA`) | [`docs/standards/architecture.md`](../standards/architecture.md) |
| ADR-002 (local CI before main, Law 7) | [`docs/standards/local-ci.md`](../standards/local-ci.md) |
| ADR-003 (the autonomous lane) | [`docs/standards/autonomous-lane.md`](../standards/autonomous-lane.md) |
| ADR-004 (agent tooling, `/auto-*` skills) | [`docs/standards/agent-tooling.md`](../standards/agent-tooling.md) |
| RFC 002, its §n and its tasks A-n | [ADR-007](ADR-007-harness-kernel-and-fleet-memory.md), «From RFC 002» |
| RFC 001, «RFC §n», D-n | [ADR-009](ADR-009-the-roadmap-lives-in-github-issues.md) |

Each of the four standards was written with its ADR and states its rules in full, so the ADR was a second home for
one rule. The alternatives each ADR rejected are in git only. ADR-014 amended ADR-004 (which checkout's hook code a session
runs): that is agent-tooling §5 now. Their last versions, and RFC 002's and its research notes', are in git at `b0e037b2`
(`git show b0e037b2:docs/decisions/<file>`, `git show b0e037b2:docs/rfcs/002-agent-architecture.md`,
`git ls-tree b0e037b2 docs/research/`). What Fleet is for is [`docs/vision.md`](../vision.md).
