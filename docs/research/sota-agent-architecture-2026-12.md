# Research · the state of the art for an agent fleet (December 2026)

Evidence for [RFC 002](../rfcs/002-agent-architecture.md). Gathered 2026-12-14 by a research subagent with web search;
figures marked *(secondary)* come from search summaries or write-ups, not the primary page. Read it as dated evidence,
not as rules.

**Verdict:** the patterns with measurements behind them are one writer per worktree, a fresh-context verifier that sees
only the diff, a manager that routes and folds results back (not a swarm), deterministic rules keyed on where data came
from, and plain SQLite (FTS5 + vectors + rank fusion) for retrieval. Parallel-writer swarms, agents negotiating with
each other and heavy knowledge-graph stacks are not well evidenced. Nothing here needs a scope-rule change: API-side
features (tool search, the memory tool, the Agent SDK) fit only behind the real `claude` binary or the hub's own Gemini
key, never on subscription credentials (P-3, P-4).

## 1. Orchestrating coding agents
- Anthropic's research system (lead Opus + Sonnet subagents) beat a single agent by 90.2 % on their research eval;
  token use explained 80 % of variance on BrowseComp; agents use ~4× chat's tokens, multi-agent ~15×. Anthropic: «most
  coding tasks involve fewer truly parallelizable tasks than research». Lessons: explicit effort budgets, a brief per
  subagent (objective, output format, tools, boundaries), results written to files and passed by reference, resume from
  the failure point, start evals with ~20 real queries.
  <https://www.anthropic.com/engineering/multi-agent-research-system>
- Cognition, «Don't build multi-agents» (2025): context sharing is the bottleneck; parallel agents make conflicting
  implicit decisions. <https://cognition.ai/blog/dont-build-multi-agents>. Follow-up (April 2026), what works: generator
  + verifier (a reviewer with only the diff, clean context: ~2 bugs per PR, ~58 % severe); «smart friend» escalation;
  manager + children coordinated through an MCP. What still fails: parallel-writer swarms, negotiation, children that
  do not report back by default. <https://cognition.com/blog/multi-agents-working>
- MAST (NeurIPS 2025): 14 failure modes from 1,600+ traces; most failures are system design (specification,
  inter-agent misalignment, verification), not the model. <https://arxiv.org/abs/2503.13657>
- Claude Code: agent teams are experimental (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`; shared task list; headless
  sessions do not spawn teammates) <https://code.claude.com/docs/en/agent-teams>; hooks: `SessionStart` injects
  `additionalContext`, `PreToolUse` allows/denies/asks and may rewrite input, `Stop` may block (guard
  `stop_hook_active`), HTTP and MCP hook types <https://code.claude.com/docs/en/hooks>.
- Products converge on one task card = one worktree = one agent (Claude Squad, Conductor, Vibe Kanban, Cursor Cloud
  Agents, Codex cloud) *(secondary)*. A2A v1.0 is for agents across organizations; with one owner (P-1) MCP suffices.

## 2. Memory
- Letta (MemGPT): pinned memory blocks; sleep-time agents consolidate while idle (experimental).
  <https://letta.com/blog/sleep-time-compute>
- Zep/Graphiti: bi-temporal facts (valid time and ingestion time), invalidated not deleted; up to +18.5 % on
  LongMemEval, ~90 % lower latency than full context. <https://arxiv.org/abs/2501.13956>
- Mem0: extract facts, then ADD/UPDATE/DELETE/NOOP; +26 % relative on LoCoMo vs OpenAI memory; the graph variant adds
  ~2 %. <https://arxiv.org/abs/2504.19413>
- A-MEM: Zettelkasten notes, auto-linked, new notes may revise old ones. <https://arxiv.org/abs/2502.12110>
- Anthropic memory tool + context editing: +39 % on their eval, −84 % tokens over 100 turns; file-based, client-side.
  <https://www.anthropic.com/news/context-management>
- LongMemEval (500 questions: extraction, multi-session, temporal, knowledge updates, abstention): long-context models
  drop 30–60 %. <https://arxiv.org/abs/2410.10813>
- What wins: episodic (immutable events) / semantic (facts with validity and a source pointer) / procedural (skills,
  CLAUDE.md) kept apart; reconcile, do not append; invalidate, do not overwrite; consolidate asynchronously; plain files
  for procedure.

## 3. Retrieval
- Contextual retrieval: prepend a short context to each chunk before embedding and BM25; failed top-20 retrievals −35 %
  (embeddings), −49 % (+BM25), −67 % (+reranker). <https://www.anthropic.com/news/contextual-retrieval>
- Hybrid search in SQLite: FTS5 (BM25) + vector KNN, fused by reciprocal rank (ranks only: scores are not comparable).
  <https://simonwillison.net/2024/Oct/4/hybrid-full-text-search-and-vector-search-with-sqlite/>
- Local models: EmbeddingGemma (308M, Matryoshka 768→128 dims) <https://developers.googleblog.com/en/introducing-embeddinggemma/>;
  bge-reranker-v2-m3 ONNX through transformers.js. Small models such as gte-small (384 dims) are what CreditComex runs.
- Code search: Claude Code reportedly dropped a vector index for grep («agentic search») *(secondary)*; Cursor indexes
  incrementally with a Merkle tree and a content-keyed embedding cache <https://cursor.com/blog/secure-codebase-indexing>.
  So: workers grep code; Fleet indexes what grep cannot reach (prompts, replies, events, decisions across sessions and
  computers), incrementally, keyed by content hash.

## 4. Context engineering
- «The smallest set of high-signal tokens»; context rot; minimal system prompt grown from observed failures; small,
  non-overlapping tools with token-efficient output; just-in-time retrieval; compaction keeps decisions and open bugs;
  subagents return 1–2k-token summaries. <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>
- Tool search (`defer_loading`) and skills (only name and description load) are progressive disclosure.
  <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>,
  <https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills>

## 5. Untrusted input
- Lethal trifecta: private data + untrusted content + a way out = exfiltration.
  <https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/>. Meta's Rule of Two: at most two of {untrusted input,
  sensitive data, change state / talk out} per session. <https://ai.meta.com/blog/practical-ai-agent-security/>
- Dual LLM (a quarantined reader returns handles); CaMeL (provenance-tracking interpreter, 77 % of AgentDojo with
  provable security vs 84 % undefended) <https://arxiv.org/abs/2503.18813>; FIDES (integrity/confidentiality labels +
  deterministic policy stop all injections in its suite; without the policy every planner fails)
  <https://arxiv.org/abs/2505.23643>.
- Takeaway: enforce outside the model, keyed on provenance. Lysica holds all three legs of the trifecta (private repos,
  web search, keystrokes into sessions).

## 6. Evals
- pass^k (τ-bench): GPT-4o pass^1 ≈ 61 % but pass^8 < 25 % on retail; an always-on system needs pass^k.
  <https://arxiv.org/abs/2406.12045>
- Grade the end state first, combine graders, read transcripts to check the graders, start with ~20 real tasks, version
  the baseline. <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents> *(summaries only)*

## Top recommendations (how RFC 002 uses them)
1. One writer per worktree, enforced by the hub (RFC 002 §5, N-7's worktree).
2. Supervisor as map-reduce-and-manage over task records with an output format and a result path (§5).
3. Fresh-context verifier per finished change (§5; Fleet's own Law 2).
4. Fan-out only when it pays; single session is the default for code (§2, CreditComex's measurement agrees).
5. Hooks as the control plane, not screen scraping (§4).
6. Three memory layers with bi-temporal semantic facts in the hub's SQLite (§3).
7. Idle consolidation by a real `claude` session on an account with headroom (§3, later phase).
8. Hybrid search: FTS5 + vectors + RRF, local embeddings; reranker later (§3).
9. Contextual chunks, incremental, hash-keyed; workers grep code (§3).
10. Progressive disclosure for Lysica's tools and skills (§4).
11. Provenance labels and a deterministic gate on Lysica's writes (§2, the harness kernel's lattice).
12. pass^k regression evals on fake-claude plus an owner-run live set (§6).

**Not checked:** EmbeddingGemma under transformers.js in Node; exact token figures for tool search and skills; full
text of the evals post, the hooks reference and the agent-teams page; agent teams inside a PTY-driven session.
