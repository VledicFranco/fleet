# What CreditComex and Mili have, and where each piece went in Fleet

Status: research note (binds nothing; RFC 002 is the plan). Taken on 2026-12-14 from read-only sweeps of both
repositories (CreditComex at 90269aad, mallow at 5e73676). Each system is named at the level of its pattern, not its
product internals; the detailed notes are [`creditcomex-agent-architecture.md`](creditcomex-agent-architecture.md)
and [`mili-mallow-agent.md`](mili-mallow-agent.md).

Dispositions: **ported** (the code is in Fleet), **built** (Fleet has its own version), **planned** (an RFC 002 task),
**has it** (Fleet already did this before), **no** (with the reason; usually a scope rule or a product that is not
Fleet's).

## The agent runtime
| System (where) | What it is | In Fleet |
|---|---|---|
| Harness library (CreditComex) | `(goal, view) → (claim, ops, intents)`; kernel rules, combinators, integrity lattice, evals | **ported**: `@fleet/harness` (A-0), 206 tests |
| Agent kernel (CreditComex, copied into Mili) | the business-free parts of a model-and-tools turn: clock, budget, model plane with retry, tool families, guards, reply stages | **no** as a runtime: Fleet's workers *are* Claude Code (P-4), so Fleet never runs a model loop; its rules are taken through the harness (the gate, outcomes) |
| Business desks as harnesses (CreditComex) | the business written as composable harnesses; evals only, not in production | **no**: business-specific; the pattern is RFC 002 §4 (`planned(planner, routed(workers))`, measured first) |
| Turn layer, families, profiles, rows (both) | which tools a person × channel × role gets; families own disjoint tool names | **has it** in small: Lysica's charter layers and her one MCP server; rows are a multi-user idea (**no**, P-1) |
| Model fallback (both) | retry, then a second model on capacity errors | **has it** at Fleet's level: rotation hands a session to another account (P-5) |
| Deferred tool loading (CreditComex) | at most 15 tools up front, the rest loaded on demand | **no** for now: Lysica has 17 fleet tools; Claude Code's own tool search covers deferral |

## Planning, prompt, routing
| System | What it is | In Fleet |
|---|---|---|
| Prompt as named layers (both) | the system prompt as an ordered list of tagged layers | **has it**: `hub/src/lysica/persona.ts` (ADR-005) |
| Archetypes and their router, hats (both) | roles that only narrow what a turn may do; a router or the person picks one | **planned** in Fleet's form: task kinds on A-4 records with a brief; a hat is a worker with a charter, not a second persona of Lysica |
| Per-person adaptations (CreditComex) | closed preference fields plus one short instruction | **built** as facts of kind `preference` (owner-written, `principal`) |
| Knowledge corpora compiled into code (both) | manuals and guides searched by words | **has it**: Fleet's procedure lives in git (CLAUDE.md, skills, rules), RFC 002 §3 |

## Memory and search
| System | What it is | In Fleet |
|---|---|---|
| Request-scoped vault for contact data (CreditComex) | emails and phones become handles before the model sees them | **built** in Fleet's form: memory's secret filter (`redact`); contact handles are a customer-data concern Fleet does not have |
| Conversation history, thread transcripts (both) | replay and word search of past messages | **built**: episodes (every prompt and reply, fleet-wide), `memory_search` |
| Personal memory, customer memories (both) | capped facts per person with provenance and retention | **built**: facts with author, integrity, caps per author, replace-and-keep, forget-erases (`@fleet/memory`) |
| Team knowledge base, record facts (both) | entries the team writes; facts about a record | **built** as fact kinds (`project`, `procedure`, `decision`); multi-team is **no** (P-1) |
| Cross-channel digests, director summaries (CreditComex) | a small model writes closed-field summaries | **planned** as A-7 (consolidation by a worker session, proposals as suggestions, never an unsupervised writer) |
| Hybrid transcript search (CreditComex) | words + vectors + reciprocal rank fusion, a claim queue for embedding | **built**: the same design on SQLite (FTS5 + cosine + RRF k=60, claim with lapse and back-off) |
| Embedding worker (CreditComex: an in-runtime small model) | vectors made in the background, a query vector within 3 s | **built**: `@fleet/embed` (EmbeddingGemma, local child process, A-6), the indexer, the 3 s query fallback |
| Restating past acts (Mili) | recent turns' backed acts can be said again | **has it** implicitly: Fleet's audit log is the record of acts |

## Safety and approvals
| System | What it is | In Fleet |
|---|---|---|
| Integrity, taint, write gates (both) | after reading outside text, writes are held or refused | **built**: the provenance gate in shadow mode (RFC 002 §2a); enforcing is A-2, the owner's call |
| Writes only on a person's click (both: actions / approvals ledger) | a proposal row the person approves; claimed before running; expiry; append-only events | **has it** in part (suggestions for observe-only sessions, every write audited); a held supervisor write becoming an approval card is A-2 |
| Autonomy levels per tool (CreditComex) | each writing tool has a level that drops by itself and rises only on approval | **planned** with A-2/A-8: competence from verified outcomes |
| Decision cards, agent → human (CreditComex) | agents ask people only through cards with buttons | **has it** in Fleet's form: Lysica's page and suggestions; asking the owner is always through the page |
| Claims backstop (both) | a reply's claim of a done act is dropped unless a tool backed it | **built** in Fleet's form with A-4: a task is `solved` only when its done-check passes; a worker's «done» is a claim |
| Secret and figure checks on replies (both) | replies that ask for secrets or state unsourced figures are cut | **no** for workers (Claude Code's own replies to the owner); memory refuses secret-shaped facts |
| Shadow mode (Mili) | non-read tools simulate; replies become drafts | **has it**: the gate's shadow mode; observe-only sessions turn prompts into suggestions |

## Work distribution
| System | What it is | In Fleet |
|---|---|---|
| Mailbox with leases (Mili) | tasks between hats: idempotency key, claim with lease, attempts, deadline, requeue, terminal reasons, delivery once | **built** as A-4: hub task records with a brief, a lease renewed while the worker lives, attempts, deadline, closed terminal reasons |
| Supervisor limits on delegation (Mili) | depth ≤ 2, no cycles, caps per chain, hour and day | **built** with A-4: caps on running and daily tasks; depth is 1 in Fleet (Lysica → worker) |
| Daily routine with pure-code detectors (Mili) | detectors first; the model runs only if they found something | **planned** with A-7 (idle consolidation) |
| Cron dispatcher, background workers (both) | pg_cron → edge functions | **has it**: the hub's own timers (indexer, prune, keeper) |

## Evals, observability, tooling
| System | What it is | In Fleet |
|---|---|---|
| Eval harnesses on a made-up world, scripted model (both) | cases played through the production turn; graded | **planned** as A-9 over fake-claude; the harness's runner is **ported** |
| Usage ledger, AI spend alerts (CreditComex) | one row per turn, never its text; spend alerts | **has it**: usage from `/usage` and the statusline (P-3: Fleet never sees a bill); budgets are V-4 |
| Tracing, log scrubbing (both) | trace headers, JSON logs without personal data | **has it**: audit events; `G-PRIVATE-DATA` |
| Self-improvement from counted signals (CreditComex ADR-146) | at most 3 draft PRs a week | **planned** as A-10; CreditComex never built it (only the ADR exists) |
| Background research agent (CreditComex ADR-145) | a long-running research worker | **planned** in Fleet's form: a research-shaped A-4 task fans out to workers; CreditComex never built it |
| Claude Code tooling: skills, subagents, rules, hooks, local CI, autonomy breaker, gates (both) | the development agent's discipline | **has it**: Fleet's `auto-*` skills, agents, rules, hooks, `tools/ci-local.sh`, `AGENT_AUTONOMY`, `npm run gates` (ADR-002, ADR-003) |
| Channels (WhatsApp, Slack, Meet, mobile apps), CRM, broker portal, payments, invoicing | product surfaces | **no**: products that are not Fleet; P-1 (one user, no hosted mode) |

## Not checked
Each CreditComex ADR on Meet in detail; the exact per-row tool lists; production switch values (taken as written in
each repository's status docs).
