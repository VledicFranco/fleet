# Research · Mili, the owner's `mallow` agent: what is worth porting

Evidence for [RFC 002](../rfcs/002-agent-architecture.md). Read 2026-12-14 from the owner's `mallow` repository (cloned
beside Fleet); paths below are that repository's. Kernel, hats ADR, memory ADR and the main Mili docs were read in
full; the rest from headers and greps.

**Verdict:** Mili predates CreditComex's harness library and runs an older copy of its Effect agent kernel. What it adds
is product patterns: specialist «hats» as plans on one engine, a mailbox with leases, an approvals ledger with an
append-only log, memory with provenance and a write filter, a claims backstop, shadow mode, and one scenario set run
scripted, live and against production.

## Agent loop
- Kernel `supabase/functions/_shared/agent-kernel/` (423 lines, a drifted copy of CreditComex's): services (clock,
  halt, steps, log, budget), a model plane with retry and fallback inside the budget, tool `family({key, owns, needs,
  uses, run})` that receives only the ports it names, call outcomes `ran | invalid | refused | failed`, a guard table
  before a call and reply stages after it. The rounds belong to the agent, not the kernel.
- Turn: at most 6 model calls, the last without tools; guards: not offered → outside text → input → shadow; reply
  stages: format → secrets → claims → literals.
- A conversation is a program: identify → store → mode → reaction → approval → admitted → rate limit → debounce →
  lock (a lease per conversation) → caps → plan → turn → checks → send → record.
- Tool tiers: R0 read, R1 write in the turn, R2 proposal run only after an approver taps.

## Hats (ADR-052)
One character, eight specialist jobs, shown as the same agent wearing a hat. A hat's tools are the person's row ∩ the
hat's (a hat never widens access). Prompt per (audience, hat), byte-stable for the cache. How hats talk is code:
`consultar_a` (nested read-only turn), `encargar_a` (file a task), `pasar_a` (hand over), `avisar_a` (note); depth ≤ 2,
no agent twice in a chain, daily counts, outside text taints the chain, an agent's words never approve anything.
Mailbox table `agent_tasks`: idempotent filing per key, lease claims (`for update skip locked`), lapsed leases requeued,
results delivered once and never over a live turn. A daily routine runs pure-code detectors first and calls a model only
for a candidate, with caps and cool-downs on rejected proposals (14 or 30 days).

## Memory (ADR-010)
- Per-customer facts with `source` and author, replaced (not appended), deleted on request; a write filter outside the
  model refuses money, permissions, identity, instructions and health; caps (5 a day, 30 per person); at most 15 loaded,
  framed as inert data; a memory never grants a price or permission (an eval plants one).
- Per-hat notes with author; asymmetric visibility (the most privileged context quotes only peers' notes).
- Rejected on purpose: Mem0, Zep, Letta, background model consolidation — «a second writer to defend».

## Knowledge and search
No vectors. A small knowledge base (≤ 40 entries per audience) sits whole in a cached prompt block; compiled corpora from
`docs/` searched with BM25 and read by section id; the ADR writes down when to move to FTS + vectors (40 entries or
~25k cached tokens). Web search is a separate model call; results labelled untrusted.

## Approvals, shadow, checks
- `MILI_MODE` off | shadow | live: in shadow a write answers `simulated` and records what it would have done.
- Taint latch: once a tool returns outside text, no write for the rest of the turn; only a proposal, labelled.
- Proposals ledger: dedup key, summary written by code, card shows everything that will run, runs once as the approver,
  re-checked; append-only `action_events` (proposed, shown, approved, rejected, snoozed, executed, failed, expired);
  shown → acceptance rate.
- Claims backstop: a sentence claiming an act no tool backed (this turn or recent turns) is dropped. Secrets check fails
  closed.

## Evals
Scenarios with expectations on rows, calls, tools and language; the same set runs scripted (free, in verify), live
(`--budget-usd`), and against the deployed function. API emulators refuse what the real API refuses. A refactor proved
byte-identical model requests before and after.

## For Fleet
Take the security model from CreditComex's harness (its guarantees) and these product patterns from Mili: hats as plans,
the mailbox with leases, the approvals ledger (Fleet's suggestions are its seed), memory with provenance, the claims
backstop for Lysica's reports on workers, shadow mode for any new gate.
