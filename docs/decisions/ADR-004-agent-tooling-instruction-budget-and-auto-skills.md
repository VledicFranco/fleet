# ADR-004 · Agent tooling: one home per rule, hooks that never prompt, /auto-* skills, agents that cannot spawn agents

- **Status:** Accepted (2026-12-11, by the owner: «Skills must be prepended with /auto-* instead of ccx. Also copy what
  ever good practice they have for autonomous development with agents»).
- **Date:** 2026-12-11
- **Decided by:** the owner.
- **Amended by:** [ADR-014](ADR-014-every-agent-works-in-its-own-worktree.md): a session launched in the clone runs the
  hook scripts of the clone's own checkout, so a branch's hook code takes effect when the owner updates that checkout.

## Context
- `CLAUDE.md` loads on every turn of every session; a longer one costs context and adherence. What must happen every
  time belongs in a hook, not a sentence (Claude Code's own guidance).
- Before this ADR Fleet had a `CLAUDE.md` and nothing else: no skills, no agents, no path-scoped rules, no hooks.
- The sibling repository's setup (its ADR-030, ADR-081): a ⛔ list of irreversible acts that need the person's words,
  Laws, «writing to a human» rules, path-scoped rule files, procedures as skills, specialist agents that cannot spawn
  agents, settings that deny and never ask, and hooks that print context at start and run the gates at stop.

## Decision
1. **One home per rule** ([`agent-tooling.md`](../standards/agent-tooling.md) §1): `CLAUDE.md` (at most 150 lines,
   `G-AGENT-TOOLING`) holds the ⛔ list, the scope rules, the Laws and the map; `.claude/rules/<area>.md` load by path;
   procedures are skills; the why is in `docs/standards/`.
2. **Skills are named `auto-*`** (`/auto-ship`, `/auto-release`, `/auto-verify`, `/auto-review`, `/auto-roadmap`,
   `/auto-fca`, `/auto-boundary`, `/auto-brief`, `/auto-close`, `/auto-triage`); the gate refuses any other prefix.
3. **Agents** (`.claude/agents/`) are specialists the main session consults; none lists `Agent` or `Task` among its
   tools.
4. **Settings deny, never ask**; **hooks never prompt and never perform or gate a ⛔ act**: SessionStart prints where
   the branch stands, local CI's verdict and a warning when the owner's live Fleet runs on the machine; Stop runs the
   gates on a changed tree and sends the agent back on red, with a loop guard.

## Alternatives rejected
- **Everything in `CLAUDE.md`:** it grows past what is read every turn; the sibling's measured the same and moved to
  rule files.
- **A hook that blocks a ⛔ act:** the grant is the owner's words in their turn; a hook that asks would train
  click-through, and one an agent can edit protects nothing.

## Consequences
- A new procedure is a skill, a new path rule a rule file; `CLAUDE.md` changes only for what holds on every turn.
- Hooks run the checkout's own scripts: a branch that edits `tools/hooks/` runs its own hook code. Fleet has one
  owner and no forks to fear; the autonomous lane refuses any change to `tools/`.

**Wrong if:** `CLAUDE.md` passes 150 lines, a hook prompts or blocks a ⛔ act, or a rule is stated in two homes that
disagree.
