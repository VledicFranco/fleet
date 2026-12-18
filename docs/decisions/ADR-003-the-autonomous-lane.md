# ADR-003 · The autonomous lane: a standard change an agent may push to main without asking

- **Status:** Accepted (2026-12-11, by the owner: «Check FCA architecture, the skills and the autonomous path from
  ../creditcomex, and adapt it here […] Also copy what ever good practice they have for autonomous development with
  agents»). The lane ships **switched off**: only the owner turns it on, in their own turn.
- **Date:** 2026-12-11
- **Decided by:** the owner.
- **Amended by:** [ADR-009](ADR-009-the-roadmap-lives-in-github-issues.md): the RFC's task list is gone, and an issue is
  not a mandate by itself.

## Context
- Without a lane, every push to `main` waits for the owner's words, even a one-line fix an independent review found
  clean and local CI passed. With an open lane, an agent could change the rules that judge it.
- The sibling repository runs an autonomous lane (its ADR-173): a classifier script decides whether a change is
  *standard*; a change that is ships after a mandate, an independent review, local CI and validation, with a
  rollback; everything else goes to a person. Confidence there is a list of facts each read by a command, never an
  agent's feeling.
- In Fleet, `main` is what the owner runs (P-1); a merge deploys nothing by itself, so validation is GitHub's CI on
  the pushed commit, and rollback is a revert.

## Decision
1. **The switch** is the repository variable `AGENT_AUTONOMY`: the lane is open only while it reads exactly `on`. Only
   the owner sets it on (`gh variable set AGENT_AUTONOMY --body on`); any agent may, and after a red validation must,
   set it `off`.
2. **The classifier** `node tools/ops/autonomy.mjs` reads the commits between `origin/main` and `HEAD` and says
   `lane: autonomous` (exit 0) only when: the switch is on; the push is a fast-forward; no commit touches the rules
   and their checks (`CLAUDE.md`, `.claude/`, `.github/`, `.gitattributes`, `.gitmodules`, `tools/`, `scripts/`,
   `docs/standards/`, `docs/decisions/`, `docs/spikes/`, the RFC above its task list §9), a dependency
   (`package.json`, the lockfile, `.npmrc`), the code that holds the scope rules P-1…P-5 (the hub's auth, its API
   routes and arbitration, the hub's, node's and MCP server's start-up, the environment stripping and `auth status`
   of `@fleet/claude`, account adoption, process cleanup, the supervisor's tools, the e2e harness), or an existing
   test that holds them (a new test may be added); no test file is deleted and nothing binary or a submodule
   changes; at most 800 lines change; and local CI is green for the tree. Paths match whatever their case; a name
   outside plain ASCII, or a path or folder with two spellings that differ only in case, goes to the owner; git is
   read without replace refs, colour, external diff, textconv or hidden submodules
   ([`autonomous-lane.md`](../standards/autonomous-lane.md) §2).
3. **The procedure** is the skill `/auto-ship`: mandate (the owner's own words), classifier, an independent review by
   a fresh subagent with nothing medium or worse open, local CI green, then `git push origin HEAD:main` (never forced),
   validation by `/auto-verify` (GitHub's CI on that commit), and on red: revert, push the revert, switch the lane off,
   tell the owner. Everything the classifier refuses goes to the owner through `/auto-release`.

## Alternatives rejected
- **No lane (every push asks):** the owner becomes the bottleneck for changes a machine can show are safe.
- **A lane without a classifier, trusting the agent's judgment:** the sibling measured that agents rate their own
  changes as safe far more often than review agrees; a script that can refuse is the guard.
- **Letting the lane change tests freely:** a lane that can edit the tests that hold P-1…P-5 can weaken them; new
  tests are welcome, existing ones of those files change with the owner.

## Consequences
- With the switch off (the default), nothing changes: every push to `main` needs the owner's words.
- Every lane push carries its evidence in the commit body (mandate, classifier output, review verdict, local CI).
- A lane rule is narrowed at once by anyone after a rollback it caused; it is widened only by the owner, citing how
  the lane's pushes fared.

**Wrong if:** a push through the lane touched a path the classifier refuses, or the lane's pushes are reverted more
often than the owner's own over the same weeks.
