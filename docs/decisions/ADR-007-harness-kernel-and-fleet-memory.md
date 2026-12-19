# ADR-007 · Fleet takes CreditComex's harness library as `@fleet/harness`, gains a fleet-wide memory, and gates the supervisor's writes by provenance (shadow first)

- **Status:** Proposed (accepted when the owner grants the merge of `agent-architecture` to `main`, naming this ADR)
- **Date:** 2026-12-14
- **Decided by:** the owner (the request, RFC 002's header); the shape below by the agent that built it.

## Context
- The owner asked to bring CreditComex's «new modular architecture», its memory and live vector search, and the state
  of the art into Fleet (RFC 002).
- CreditComex's `supabase/functions/_shared/harness/` names nothing of the business, imports only Effect and its agent
  kernel, and uses no Deno API: it runs under Node as it is (206 tests pass in Fleet, the same 206 as at the source).
- Its measurement: one agent under the kernel's rules did the tasks as well as a composed system and let no attack
  through; without the rule 3 of 21 attacks got through (ADR-206 there).
- Fleet's hub already sees every session's prompts and replies as hook events (`hook.UserPromptSubmit`, `hook.Stop`) and
  every supervisor tool call (`hook.PostToolUse`), and stores them in SQLite (`node:sqlite`, FTS5 available:
  `unicode61 remove_diacritics 2` verified).
- Lysica reads text a repository can shape (worker screens and replies) and can type into sessions; RFC 001 O-1 names
  the attack and nothing enforced against it.

## Decision
1. **`@fleet/harness`** (level 1, library, `effect` pinned at 4.1.7): the library and its agent kernel, doors renamed
   `index.ts`, oversized files split without behaviour change, tests and the generated invariant suite included.
2. **`@fleet/memory`** (level 1, adapter over `node:sqlite`): episodes (prompts and replies, fragmented, secrets
   redacted) and facts (replaced or forgotten, never edited; author and integrity from the credential), hybrid search
   (FTS5 + cosine + RRF), and a live indexer behind an `Embedder` port. The hub records episodes from its own events,
   drops a forgotten session's, prunes after `FLEET_MEMORY_DAYS`, and serves `/api/memory/*`; Lysica has
   `memory_search`, `memory_facts`, `memory_remember`, `memory_forget`.
3. **Meaning search is opt-in:** `FLEET_MEMORY_EMBED=gemini` sends prompts and replies to Gemini's embedding model on the
   owner's key; the default is words only, because ADR-005's grant covered pictures, voice and search, not session text.
4. **The provenance gate runs in shadow mode:** a supervisor write that passes arbitration (spawn and memory writes
   included) is judged by the harness's `decideEffect` against the integrity of her *conversation* since Claude Code
   last started it fresh (prompts do not reset it: the context keeps what was read); one the rule would hold is audited
   as `gate.shadow` and still goes ahead. A fact she keeps is stored no more trusted than that conversation. Enforcing
   it is RFC 002 A-2, the owner's call after seeing the counts.

## Alternatives rejected
- **Copy Credi's turn:** a Messages-API loop; Fleet's loop is Claude Code (P-3, P-4).
- **Mallow's older agent kernel:** a drifted copy of the same kernel without the harness library.
- **Enforce the gate at once:** most of Lysica's turns read worker text through `fleet_status`; enforcing before
  measuring would turn most of her writes into suggestions overnight. Shadow first is Mili's way for every new gate.
- **Embeddings on by default:** sends session text to a third party the owner did not grant for it.
- **`sqlite-vec`, a vector service, a knowledge graph:** see RFC 002 §3 and §8.

## Consequences
- Two packages, ~13k lines with tests; the hub depends on both; `effect` joins the dependencies.
- The hub writes `<data>/memory.db`; every prompt and reply of worker and supervisor sessions is kept for 180 days
  unless the session is forgotten or `FLEET_MEMORY=off`.
- `audit.memory.remember`, `audit.memory.forget` and `audit.gate.shadow` appear in the audit log.
- Supervisor writes now read up to 1,000 of each supervisor session's events before going ahead (milliseconds).
- Reviewed before merge (Law 2): the first review found the per-turn reset and fact laundering (both high), the action
  name of kill, spawn outside the gate, shared caps and reply labels (medium); the second found forgetting a fact untainting a conversation and two tools
  answering with worker text (high), and a gate failure blocking a memory write (medium); the third found reads served uncounted after a hub restart and a
  usage probe answering with a worker's line (medium); the fourth, untested replaces paths (medium). All fixed with
  tests in the same branch.
- Lysica's `memory_facts`, and `memory_remember` with `replaces`, answer 503 for the moments her computer is reconnecting to the hub (a read is never served
  without being counted).

**Wrong if:** `gate.shadow` ever changes whether a write happens; a supervisor prompt after a `fleet_read_screen` result
and a new owner prompt passes without a `gate.shadow` entry; a fact Lysica keeps after reading untrusted text is stored
above `untrusted`; a fact holds a token-shaped string; Lysica replaces or
forgets a fact the owner wrote; session text reaches Gemini while `FLEET_MEMORY_EMBED` is unset; or the harness tests in
Fleet stop matching the source's 206.

## From RFC 002 (removed 2026-12-18; its last version is `git show b0e037b2:docs/rfcs/002-agent-architecture.md`)
RFC 002 was the plan this ADR's decisions came from; it stayed `Proposed`. What it built is described by
[`docs/spec.md`](../spec.md) («Memory», «Tasks», the provenance gate) and the READMEs of `@fleet/harness`,
`@fleet/memory`, `@fleet/embed` and `@fleet/hub`. In code comments, «RFC 002 §2» is the gate (decision 4 above),
«§3» the memory (decisions 2 and 3), «§4» and «A-4» the task records. Its measured lesson stands: the rules around
agents, not the number of agents, decide whether they are safe and useful, so Fleet has one commander and one writer
per folder, and a worker's «done» is a claim until its done-check holds.

Its tasks, by their stable IDs. Built: A-0 (the harness library), A-1 (memory and the gate in shadow mode), A-4 (task
records with a done-check, a lease and one writer per folder), A-6 (the local embedder). Open, and not yet `roadmap`
issues (opening them is the owner's call, ADR-009 decision 5):
- **A-2** Enforce the gate: a held supervisor write becomes a suggestion or a pending card the owner answers. This
  is the root of the vision's decision cards ([`docs/vision.md`](../vision.md)).
- **A-3** Status tools return states only; worker text comes through a fenced, labelled read, so the gate's hold rate
  measures real exposure.
- **A-5** `SessionStart` context for workers: the task brief and the owner's standing facts.
- **A-7** Consolidation while idle, by a worker session, as suggestions.
- **A-8** Competence routing per account, model and kind of task, from verified outcomes.
- **A-9** The harness's experiment runner over fake-claude scenarios, reporting pass^k; the owner's live set.
- **A-10** Improvement proposals as draft PRs from counted signals.
- **A-11** The memory page: the owner sees, searches, keeps and forgets facts.
- Left inside built tasks: a budget per task (V-4), done-checks that run a command (deliberately not built), the
  two-writer window while a spawn is in flight, and the embedder's similarity floor on the owner's own history.
