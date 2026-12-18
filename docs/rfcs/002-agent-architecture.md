# RFC 002 · Fleet's agent architecture: one kernel's rules, memory that spans the fleet, work as verified tasks

- **Status:** Proposed. Parts 3 (memory) and 2a (the gate in shadow mode) are built on the branch `agent-architecture`
  ([ADR-007](../decisions/ADR-007-harness-kernel-and-fleet-memory.md)); the rest is a plan the owner accepts or amends.
- **Date:** 2026-12-14
- **Asked by the owner:** «copy the agent architecture, specially from Creditcomex, that is our new modular
  architecture. Also bring all the systems and tools we have for them, live vector search, memory etc. Also bring
  anything from a research of the SOTA. We will need the BEST architecture to make Fleet something super useful.»
- **Evidence:** [`docs/research/creditcomex-agent-architecture.md`](../research/creditcomex-agent-architecture.md),
  [`docs/research/mili-mallow-agent.md`](../research/mili-mallow-agent.md),
  [`docs/research/sota-agent-architecture-2026-12.md`](../research/sota-agent-architecture-2026-12.md).

## Verdict
Fleet should not become a swarm. The measured lesson, from CreditComex's own experiment and from Anthropic and Cognition
in production, is that **the rules around agents, not the number of agents, decide whether they are safe and useful**.
So the architecture is four planes around the one commander Fleet already has (Lysica, a real `claude` session):

1. **Control:** the hub is the kernel. Every supervisor write is decided by credential (today) *and* by provenance
   (new): what Lysica read in this turn bounds what she may change, with the harness library's lattice and rule.
2. **Work:** a request becomes a *task* with a brief, a done-check and a budget; one writer per worktree; a fresh
   reviewer verifies; the outcome is the kernel's word (`solved·verified`, `residual(reason)`, `suspended`).
3. **Memory:** everything every session was told or answered, on every computer, searchable by words and meaning,
   plus a few facts the owner keeps, with provenance. **Built** (`@fleet/memory`).
4. **Learning:** competence per account × model × kind of task learnt from verified outcomes, pass^k evals on
   fake-claude, consolidation while idle, and improvement proposals as draft PRs.

Nothing here changes a scope rule: every model call is still the official `claude` binary on the owner's accounts
(P-2, P-4), Gemini stays on the hub with the owner's key, and Fleet still never reads a credential or a transcript.

**Wrong if:** with the gate enforced, Lysica's measured task success on the V-5 scenarios drops by more than the share
of writes it holds (it would mean the lattice is too coarse); or a hybrid search over the owner's real history finds no
more than words alone on ~50 labelled questions (then the vectors are not worth their cost and go).

## 1. Where Fleet stands (the inputs to the design)
- Lysica is a `supervisor` Claude Code session the hub keeps awake (ADR-008), with the `fleet_*`, `gemini_*` and now
  `memory_*` MCP tools; her prompt is named layers (ADR-005, `hub/src/lysica/persona.ts`, Credi's pattern).
- What the hub sees of any session is hook events (`hook.UserPromptSubmit` with the prompt, `hook.PreToolUse` and
  `hook.PostToolUse` with the tool, `hook.Stop` with the last message) and the screen. That is enough to know what a
  session was asked, what it answered and which tools it used, without reading a transcript.
- Arbitration is by credential (`rules/arbitration.ts`); a supervisor prompt on an observe-only session becomes a
  suggestion the owner accepts: Fleet already has *held intents*, it just did not call them that.
- Lysica holds all three legs of the lethal trifecta: private repositories, outside text (worker screens shaped by
  whatever a repository says, web and Gemini search), and the power to type into sessions. RFC 001 O-1 names the
  attack; nothing enforced against it until now.

## 2. Control plane: the hub is the kernel
CreditComex's harness library (ADR-206 there) is ported as `@fleet/harness` (level 1, Effect 4.1.7, 206 tests, the
invariant suite playing 2,000 generated requests per run). Fleet does not run Lysica *inside* its kernel (her loop is
Claude Code's), so it takes the parts CreditComex's own measurement put first: the rules.

**2a. Provenance gate (built, shadow).** `hub/src/rules/supervisor-gate.ts`: the unit is Lysica's *conversation*, not
her turn, because Claude Code keeps what she read in context across prompts, resumes and compactions: it starts
`principal` where Claude Code started it fresh (`startup`, `clear`) and each tool result lowers it for good (a worker's
screen or reply, `fleet_status`, memory and web search: `untrusted`; kept facts: the least trusted the hub served,
recorded when served, and refused while the hub cannot vouch for her session; fleet tools that only act, which answer
with ids, states, usage numbers and Claude Code's reset times only: nothing; anything else:
`untrusted`). `decideEffect` with `SUPERVISOR_EFFECTS` (perform from `model` or above, hold below) judges the session
writes, spawn and the memory writes. Known gaps, before A-2: account probe and refresh, and Lysica's Gemini routes
(pictures, look, ask), which send text she chose to Google (the `external` rule), are not judged yet; the `/clear`
reset rests on `SessionStart` carrying `source: clear`, documented by Claude Code but not yet captured in a spike or
taught to fake-claude; a node sends its inventory before its queued events, so a `/clear` queued while the link
was down can land after a read served in between, hiding that read (narrow: the request must fall inside the flush;
flushing before the inventory closes it, a node↔hub change to make with its e2e); and after a hub restart, with two
supervisor sessions on two computers, a read by the one whose computer has not reported yet is counted only on the
other (refusing while any computer that hosted a supervisor has not reported closes it). The gate defends against text steering Lysica, not against a hostile process on the same
computer: a worker's shell runs as the same user and could read her hook secret and API token from her settings and
forge a fresh start, or act as her outright (true before this RFC; separating them is OS-level work, out of scope). A fact she keeps is
stored no more trusted than her conversation, so planted text cannot launder itself into a trusted fact and come back
in the next conversation. Today it only audits (`gate.shadow`). Expect it to fire on most of her writes: an always-awake
conversation that has looked at one worker screen stays untrusted until `/clear`; that count is the measurement A-2
and A-3 need, not a bug.

**2b. Enforce (next, owner's decision: A-2).** A held write becomes what Fleet already has for observe-only sessions:
a suggestion the owner accepts with one click (the intent, with its digest as id, performed once). Expect a high hold
rate at first: `fleet_status` returns workers' last messages, so most turns read untrusted text. The structural answer
is the dual-LLM split: tools that return worker text return it *fenced and labelled*, and status tools return states
only, with the text behind a separate read — so a turn that only looked at states stays trusted. That is A-3.

**2c. Budgets and bounds (V-4).** The harness meter's shape (calls, dollars, time, hops) per supervisor turn and per
task, priced from `/usage` and the statusline (P-3: Fleet never sees a bill), so a runaway fan-out stops at a bound
instead of at an empty account.

## 3. Memory plane (built)
`@fleet/memory` (level 1, node:sqlite) wired by `hub/src/memory/` and reached by Lysica through four MCP tools.

| Layer | What | Written by | Lifetime |
|---|---|---|---|
| Episodic | each prompt a worker or supervisor took, each reply it gave, ~1,000-char fragments with a context line (session · computer · folder · day); secrets redacted | the hub, live, from hook events | `FLEET_MEMORY_DAYS` (180); a forgotten session takes its episodes |
| Semantic | facts ≤ 600 chars about a subject (preference, project, person, procedure, decision, note), with author and integrity | the owner (page, API) or Lysica (`memory_remember`) | until replaced (kept as history) or forgotten (erased) |
| Procedural | how work is done | people and agents, through PRs | git (CLAUDE.md, skills, rules) |

- **Search** is hybrid: FTS5 BM25 (accents folded, half the words required) + cosine over vectors + RRF (k = 60), capped
  at 8 hits, 3 per session, 9,000 characters; words-only until a row has its vector, and whenever the embedder is off,
  failing or slow (`mode` says which). This is CreditComex's ADR-219 design on SQLite.
- **Vectors** come by default from a local model: EmbeddingGemma 300M (8-bit, 256 dimensions) through transformers.js,
  in a child process the hub starts on demand and stops when idle (`@fleet/embed`); nothing leaves the computer.
  Chosen on measurements over `gte-small` and `multilingual-e5-small` because it separates related from unrelated text
  in English and Spanish alike ([`docs/spikes/local-embedder.md`](../spikes/local-embedder.md)). Documents carry their
  context as the model's title (contextual retrieval). Gemini's `gemini-embedding-001` is the owner's alternative
  (`FLEET_MEMORY_EMBED=gemini`: it sends session text to Google, which ADR-005's grant did not cover).
- **Rules from CreditComex and Mili:** caps per author (500 standing facts, 60 a day, so Lysica cannot use up the
  owner's room), a secret filter, the author decided by the credential, a fact stored no more trusted than the
  conversation that wrote it, episodes labelled (Lysica's prompts `principal`, workers' `model`, every reply
  `untrusted`), Lysica unable to replace or forget what the owner wrote (the harness rule: a fact is lowered or retracted
  only by evidence at least as trusted), every write audited, hits labelled by integrity and called data in her charter.
- **Deliberately not built:** a knowledge graph (Mem0's graph variant adds ~2 %; Zep's gains come from bi-temporal
  facts, which replace-and-keep gives in the simple form), a second model writing memory unsupervised (Mili rejected it
  as «a second writer to defend»; consolidation comes as A-7, under the gate), code search (workers grep; Claude Code
  dropped its vector index for that reason).

## 4. Work plane: requests become verified tasks
What Fleet does today is Lysica spawning workers with a prompt and waiting. The research is unanimous on what makes
that reliable: the brief, the single writer, the verifier, and an outcome nobody can just claim.

- **A task record** (hub SQLite, A-4): `{id, goal, brief: {objective, output, boundaries, done}, node, cwd, worktree,
  budget, session, outcome, verdict}`. `fleet_spawn` grows a `task` form: Lysica states the objective, the expected
  output (a file path, a PR, a test that passes) and the done-check; the hub records it and the worker's charter
  carries it.
- **One writer per worktree** (N-7's worktree, enforced by the hub): two sessions never write the same tree.
- **The kernel decides «solved»:** a task ends `solved·verified` only when its done-check holds (a command's exit code
  run by the node, a file that exists, a PR that is green), `residual(reason)` from the harness's closed list
  otherwise, `suspended` when it waits for the owner. A worker's «done» is a claim.
- **A fresh reviewer** for every change a task produced (Fleet's own Law 2, Cognition's measured verifier): a second
  session that sees the diff and the rules, never the author's conversation.
- **Fan-out only when it pays:** research-shaped tasks (independent reads) fan out; code stays one writer. The cost
  estimate (≈ 15× tokens for multi-agent) is shown before a fan-out.
- Lysica's planning as `planned(planner, routed(workers))` is the harness's shape for this, and the harness's evals can
  measure it against one worker before Fleet adopts it — CreditComex found the composed system no better on short
  tasks and cheaper on long ones with one model, not with another.

## 5. Context engineering for Lysica
- Her charter stays a list of named layers; a new ability adds a line to `tools`, not a paragraph (Anthropic: grow the
  prompt from observed failures). Memory is read *just in time* (`memory_facts` at the start, `memory_search` when the
  owner refers to the past), not stuffed into the charter.
- Hooks are the control plane, not the screen: `SessionStart` can inject a task brief and the kept facts as
  `additionalContext` for workers too (A-5), so every worker starts knowing the owner's standing preferences.
- Tool count stays small and non-overlapping; workflows are skills (progressive disclosure), as Fleet's `auto-*` are.

## 6. Learning plane
- **Competence routing** (A-8): the harness's Beta competence per (account, model, task kind) updated only from
  *verified* outcomes; the hub's account pick (`rules/rotation.ts`) and Lysica's choice of model use it, with the
  benefit of the doubt for the untried.
- **Evals** (V-5, A-9): the harness's experiment runner (cases × arms × runs under a budget, Wilson intervals, paired
  tests) over fake-claude scenarios in CI, and a live set of ~20 real owner tasks the owner runs (`e2e:live` rules:
  never an agent's). Report pass^k, not pass@1: an always-on commander fails on consistency.
- **Consolidation while idle** (A-7): an ordinary worker session on an account with headroom, with a consolidation
  skill, reads recent episodes and proposes fact updates (Mem0's add / replace / forget) as *suggestions* the owner
  accepts — a writer under the same gate as Lysica, never a background model with authority.
- **Self-improvement** (A-10, CreditComex ADR-146): counted signals (held writes, failed tasks, the owner's
  corrections) become at most three draft PRs a week against Lysica's charter or tools, each with the evals it moves;
  a person merges.

## 7. Tasks
IDs are stable; the `roadmap` issues (ADR-009) keep their own. ✅ built on this branch.

- ✅ **A-0** Port the harness library (`@fleet/harness`), its tests and the invariant suite.
- ✅ **A-1** Memory: `@fleet/memory`, the hub's feed and routes, Gemini embeddings behind the port (opt-in), Lysica's
  `memory_*` tools and charter line, the gate in shadow mode (`gate.shadow`).
- [ ] **A-2** Enforce the gate: a held supervisor write becomes a suggestion (prompt) or a pending action card (the rest);
  the owner's decision, after a week of `gate.shadow` counts.
- [ ] **A-3** Split worker text out of status tools (states only; text through a fenced, labelled read), so the gate's
  hold rate measures real exposure.
- ✅ **A-4** Task records with brief, done-check (a file under the worker's folder, or the owner) and outcome, a lease
  renewed while the worker lives, attempts and a deadline (Mili's mailbox and claims backstop); one writer per folder;
  Lysica's `fleet_task_*` tools; the owner confirms owner-checked tasks on the dashboard. Still open: a budget per task (V-4), PR and test-run checks (they need a command check,
  deliberately not built: a check must not become a way to run things on a computer), and the brief reaching workers
  through `SessionStart` (A-5; today it rides in the charter), and a narrow two-writer window: a task filed while a
  `POST /api/sessions` spawn is in flight to the same folder passes the one-writer check, since the session is known
  only when the node answers (fix: hold the folder in the hub from the start of a spawn).
- [ ] **A-5** `SessionStart` context for workers: the task brief and the owner's standing facts.
- ✅ **A-6** A local embedder (transformers.js, EmbeddingGemma) as the private default for meaning search. Still open:
  calibrate the floor on ~50 labelled questions from the owner's history (0.5 is from the spike's pairs).
- [ ] **A-7** Idle consolidation by a worker session, proposals as suggestions.
- [ ] **A-8** Competence routing from verified outcomes.
- [ ] **A-9** The harness's experiment runner over fake-claude scenarios; a pass^k report; the owner's live set.
- [ ] **A-10** Improvement proposals as draft PRs from counted signals.
- [ ] **A-11** The memory page: the owner sees, searches, keeps and forgets facts, and sees each hit's source.

## 8. Alternatives rejected
- **Run Lysica inside the harness kernel** (as Credi's turn is): her loop is Claude Code in a PTY; Fleet would have to
  reimplement it or call the model API with subscription credentials (P-3, P-4).
- **A swarm of specialist agents by default:** measured as no better on short tasks and costlier (CreditComex; Anthropic
  says coding parallelizes poorly); kept for research-shaped fan-out with a budget.
- **A2A between sessions:** for agents across organizations; with one owner, MCP and the hub suffice.
- **A vector database service or `sqlite-vec` now:** an exact scan of float32 BLOBs is milliseconds at Fleet's size and
  needs no native extension; `sqlite-vec` is the step if it ever is not.
- **Parse transcripts for memory:** ADR-005 keeps Fleet off transcripts; hook events carry the prompt and the reply.

**Not checked:** `gemini-embedding-001` against the owner's key (`GET /v1beta/models` was not called on this branch);
the similarity floor on real data; how often `gate.shadow` fires on the owner's real use; transformers.js in Node 24
for a local embedder.
