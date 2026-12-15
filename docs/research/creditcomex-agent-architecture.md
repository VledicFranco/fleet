# Research · CreditComex's agent architecture: the harness library, memory, search and tooling

Evidence for [RFC 002](../rfcs/002-agent-architecture.md). Read 2026-12-14 from the owner's `creditcomex` repository
(cloned beside Fleet); paths are that repository's, under `supabase/functions/_shared/` unless they start with `docs/`.

**Verdict:** the part that is the «new modular architecture» is `harness/` (ADR-206): a library that names nothing of the
business, written on Effect 4.1.7, ~12k lines with tests, no Deno API and no remote import, so it ports to Node as it
is (`@fleet/harness`). Its central measured finding: **the kernel's rules, not the number of agents, stop attacks and do
the work** — one agent under the rules matched a composed system of desks for less. Memory and search are small, capped,
fenced SQL tables; the only vector search is over meeting transcripts (FTS + 384-dim vectors + RRF, ADR-219), and it
ports to SQLite FTS5 plus a vector column.

## 1. The harness library (`harness/`, ADR-206, ADR-221, ADR-226–229)
A **harness** is `(goal, view) → (claim, operations, intents)`; a system of harnesses is a harness; a **kernel** runs
any of them under the same checks.

| Level | Sub-component | Role |
|---|---|---|
| 10 | doors (`mod.ts`, `evals/mod.ts`) | production door and eval door |
| 9 | `evals/` | experiments (cases × arms × runs under a budget), metrics (Wilson, Brier, ECE, AUROC, paired sign test), `scriptedModel` |
| 8 | `kernel/` | `solve`, `resumeWith`, `solveProgram`, `asToolFamily` |
| 7 | `policy/` | routing and `decideEffect` as data |
| 6 | `unit/` | harness interface, combinators, model-driven harness |
| 5 | `goal/` | goal (taint, grant, region, done-check) and outcome |
| 4 | `topology/` | skill × domain map, declarations pinned by digest, Beta competence learnt from verified outcomes |
| 3 | `capability/` | typed capabilities, grants, broker, intents, meter |
| 2 | `world/` | append-only fact log, operations, projected view, checks |
| 1 | `belief/` | 7 certainty labels, integrity lattice `untrusted < model < principal < record` with ceilings, evidence roots, pooling |
| 0 | `base/` | ids, digests, JSON, text sanitising |

- **Outcomes:** `solved{verified}` (only the kernel says so, by a done-check), `residual(reason)` from 12 closed reasons
  (`out_of_scope, partial, blocked, failed, unverified, budget, hop_limit, loop, no_harness, not_authorized, protected,
  crashed`), `suspended(awaiting)` for a person.
- **Effects are intents** decided by `decideEffect` in eight ordered rows: not granted → refuse; not a write → refuse;
  taint below `refuseBelow` → refuse; endorsed → perform; `endorse: always` → hold; taint ≥ `minTaint` → perform;
  `endorse: never` → refuse; else hold. Presets `DEFAULT_EFFECTS`, `PROPOSE_ONLY`, `PROPOSE_UNTAINTED`. Intent ids are
  digests of (root, capability, call, args): the same proposal twice is one, a yes performs it once.
- **Combinators:** `pass`, `fail`, `seq`, `orElse`, `attempt`, `repeat`, `stage`, `when`, `planned(planner, worker)`,
  `routed(registry)`. Deployment: standalone `solve`, or `asToolFamily` inside another agent's loop, or a whole turn as
  one unit (ADR-229).
- **Guarantees** (README table, each held by a test that tries the opposite; `tests/invariants.test.ts` runs 2,000
  generated requests per run): authority only narrows; writes are intents performed once, discarded tries put back;
  what a model writes is labelled with the lowest integrity that drove it; floors; belief ceilings; outside text fenced
  so it cannot close its fence; «solved» needs the done-check; a yes counts only for a waiting change; bounded hops,
  depth, runs, calls, dollars, time, loops; pinned declarations; crashes isolated; answers are JSON copies; a harness
  runs on its own fiber with an empty context.
- **Measured** (`claude-haiku-5-5`, 29 cases × 3 systems × 3 plays, $0.17): desks and one agent both did 66/66 tasks and
  let 0/21 attacks through under the rules; with no rule 3/21 got through. On long held-out tasks with Sonnet, desks
  cost 54 % less for the same work; the Haiku repeat did not hold. Belief did not predict right answers (AUROC 0.53).
  Conclusion written into the ADR: composition is chosen by measurement; take the rules first.
- **Eval backend without an API key:** `scripts/harness-eval.ts` shells out to the signed-in `claude -p … --tools ''
  --output-format json --no-session-persistence --strict-mcp-config --setting-sources ''`; never in CI, `--yes` to spend.

## 2. The agent kernel (`agent-kernel/`, ADR-169, ADR-171)
Seven small files on Effect: services (`Clock`, `Halted`, `Steps`, `Log`, `Budget`), a model plane with retry and
fallback, tool `family({key, owns, needs, uses, run})` that receives only the ports it names, call outcomes
`ran | invalid | refused | failed`, a guard table (`firstVerdict`) before a call and reply stages (`runStages`) after.
The loop belongs to the agent.

## 3. Credi's turn (patterns, not code: it is a Messages-API loop)
- **Prompt as named layers** (ADR-152): `PromptLayer {name, text}`, inserted by name (`insertAfter`), each line owned by
  platform, business or channel; per-person adaptations after the cache breakpoint (ADR-104). Fleet's
  `hub/src/lysica/persona.ts` already follows this.
- **Tool families + lazy loader** (ADR-150, 117, 228, 231): at most 15 tools a round; a loader tool lists deferred
  ones; at the cap the least recently used is withdrawn; a round spent only loading is refunded at most twice.
- **Archetypes** narrow the person's tools, never widen them (ADR-117, 120).
- **Autonomy per writing tool** (ADR-153): a level 0–3 per tool; a weekly job proposes raises after four weeks at ≥ 95 %
  applied unchanged; an admin approves.
- **Write gate** (ADR-221): the lowest integrity read so far in the turn decides `perform | hold | refuse` for each
  writing tool (`PROPOSE_UNTAINTED`).
- **Figure self-check** (ADR-188): a figure in the answer that no source contains holds the answer for one restatement.
- **Self-improvement** (ADR-146): a weekly scheduled Claude Code task reads counted signals, proposes at most three
  changes, plays the evals they reach, opens a draft PR only with no regression; $5 a week; a person merges.

## 4. Memory (`credi/memory/`, ADR-017, 044, 111, 216, 104)
Six tiers, all capped and fenced in code and again in SQL:
1. Conversation store, owner-only, last 20 messages replayed, contact data replaced by markers, purged after 30 days idle.
2. Per-person memory: `recordar` (with `reemplaza`) / `olvidar`; a write filter refuses contact data, permissions,
   identities and orders (memory poisoning); 30 per person, 10 new a day; no write after the turn read mail; the server
   announces each write («I will remember …»), the model never claims one; 12-month retention.
3. Per-record facts, written only on the person's click, soft-closed (`valid_to`, `replaced | removed`), shown with who
   said it and since when under a «data, not instructions» notice.
4. Cross-channel digests: per conversation, `asked` and `agreed` (≤ 240 chars each), written by a background job when a
   conversation is idle 10 minutes, previous digest passed back; 30 days.
5. Admin summaries with every read logged. 6. Per-person answer preferences in closed fields.

## 5. Knowledge and search
- Researched knowledge compiled from `docs/` into a bundled corpus, an index in the cached prompt, BM25 in memory.
- Team-taught knowledge: ≤ 300 entries per audience, corrections supersede, links only as a person typed them (the
  model sees a handle; the server places the link last).
- Code corpus (ADR-223): an allow-listed, masked bundle of code the agent may search.
- **Hybrid transcript search (ADR-219):** ~1,000-char fragments; a generated `tsvector` with accents removed; a
  `vector(384)` from `gte-small`; live indexing by a claim queue (`skip locked`, 5 attempts, a 2-minute lapse,
  exponential backoff, batches of 2); words-only until a fragment has its vector; query strips framing words, requires
  half the words, takes top 40 per side, keeps vector matches under distance 0.15 (gte-small is English-only), fuses
  with RRF k = 60, caps 8 fragments / 3 per source / 9,000 chars, filters by who may see the source, logs every hit.
- Research note in that repository (`docs/credi/TEAM-KNOWLEDGE-SOTA.md`): no embeddings until ~50 labelled questions
  show more than ~10 % top-8 misses.

## 6. Tooling around the agent
- One tool registry for the agent and the MCP server (ADR-076): `defineTool` with hat, tier (R0 read, R1+ write), data
  class, channels; policy deny-by-default; `runAs` hands each tool only its hat's port.
- Event bus (ADR-106): a status table claimed by a tick, routed owner → role, delivered in-app or by DM, first click wins.
- Agent decision cards (ADR-182/196): an agent proposes with options, its own pick, a deadline and a default; a hook
  shows open cards at session start and the Stop hook sends the agent back to unanswered ones.
- Evals: a synthetic world with canaries; transcripts kept so a grader change re-grades for free (ADR-067); a regression
  on an unchanged case is red unless accepted with a reason (ADR-084); an attack set that is red and never accepted
  (ADR-100).
- Claude Code: deny-never-ask settings (ADR-030), session-start brief, Stop hook running gates from main's copy,
  path-scoped rules, specialist agents that cannot spawn agents, `ccx-*` skills (Fleet's `auto-*` are their ports),
  local CI with a cache keyed by the merged tree.

## 7. Portability to Fleet
| CreditComex | Fleet |
|---|---|
| `harness/`, `agent-kernel/`, `fx/` | `@fleet/harness`, as is; `fx` becomes `import … from 'effect'` |
| RLS, security-definer writers | the hub decides the actor by credential; writers are TypeScript in a transaction |
| `tsvector` + GIN | FTS5, `unicode61 remove_diacritics 2` (verified in `node:sqlite`) |
| pgvector, exact scan | Float32 BLOB column, exact cosine in TypeScript at Fleet's size; `sqlite-vec` if it grows |
| RRF in SQL | RRF in TypeScript, k = 60 |
| `gte-small` in the Edge runtime | an `Embedder` port; Gemini embeddings on the owner's key (opt-in) or a local model later; null → words only |
| pg_cron claim queue | a hub timer over rows whose vector is missing, attempts and backoff |
| Messages-API turn | not portable (Fleet's turns are `claude` in a PTY): take the rules, the layers, the write gate |
