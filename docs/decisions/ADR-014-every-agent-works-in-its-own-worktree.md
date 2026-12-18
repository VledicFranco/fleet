# ADR-014 · Every agent works in its own worktree, and assumes other agents share the clone

- **Status:** Accepted (2026-12-17, by the owner: «add to Claude.md the fact that all work must be trough worktrees in
  this repo, no matter what. Every agent must assume they are working with other agents in the same clone. Merge it to
  main, that is a LAW»; then, asked how sessions started in the clone get current rules: «Warn, agent reads main»).
- **Date:** 2026-12-17
- **Decided by:** the owner.
- **Amends:** [ADR-004](ADR-004-agent-tooling-instruction-budget-and-auto-skills.md) (a branch's hook code; see
  Consequences).

## Context
- Several agents already work in this clone at once. On 2026-12-17 `git worktree list` showed the clone, another
  session's worktree on its own branch, and a local CI run's temporary worktree. The clone's own checkout was then 62
  commits behind `origin/main` (`git rev-list --count 9b08d85e..f5eacac0`, commits of 2026-12-14 to 12-16). While this
  change was in review other agents landed ADR-010 to ADR-013, so this one became ADR-014 after rebases.
- A worktree separates the files, the index and the branch. Everything else is shared by every worktree of the clone:
  refs, the repository config, the stash, the git hooks and local CI's verdicts, kept per tree in the common git
  directory (`tools/ci-local.sh:19`, `:43`).
- Claude Code makes worktrees itself: `claude --worktree <name>` and the `EnterWorktree` tool create
  `.claude/worktrees/<name>/` (already gitignored, `.gitignore:12`) on a new branch from `origin/main`, move the
  session there, and lock the worktree for the session: `git worktree list --porcelain` shows
  `locked claude session <name> (pid <n> …)`, where `<n>` is the session's `claude` process, an ancestor of its shells
  and hooks. Plain `git worktree remove` refuses a locked worktree.
- Making this worktree with `EnterWorktree` rewrote the shared `core.hooksPath` from `tools/hooks` (what
  `tools/hooks/install.sh` writes) to the clone's absolute `<clone>/tools/hooks`: the config file changed in the same
  second the worktree was made. Every push, from any worktree, then runs the `pre-push` of the clone's own checkout,
  and the SessionStart hook took that value for "hooks off".
- A session reads `CLAUDE.md`, `.claude/settings.json` and the hook scripts from the folder it was launched in (after
  `EnterWorktree` it may also be given the worktree's own `CLAUDE.md`, as a snapshot that lags later edits): this
  session, launched in the clone, was given the clone's `CLAUDE.md` at `9b08d85e`, which still named the RFC §9 that
  ADR-009 had removed. `$CLAUDE_PROJECT_DIR` stays that folder after `EnterWorktree`, and the Stop hook took its root
  from it (`tools/hooks/stop-gates.mjs`), so it checked the clean clone and skipped the agent's work: this worktree had
  no `tmp/.cache/stop-gates.json` after turns that ended with an unpushed commit.
- Worktrees made by Claude Code sit inside the clone's folder. Without their own `node_modules`, Node finds
  `typescript` and every `@fleet/*` package in the clone's checkout, so the gates and tests pass on stale code.
- Agents writing one checkout at once overwrite each other's edits, and parallel git work races on the shared lock
  files: anthropics/claude-code#55724 reports 13 parallel worktree-isolated subagents ending in 5 commits and 8
  failures on `.git/index.lock`.

## Decision
1. **Everything that writes happens in the agent's own worktree** (an edit, an install, a build, a test, a commit),
   however small or urgent. No agent writes to the clone's own checkout. Reading to answer a question needs no
   worktree.
2. **Every agent assumes other agents are working in the same clone right now.** It touches only what it made: never
   the clone's checkout, another agent's worktree, branch, local CI run or test processes, the repository config or
   the shared stash. Test processes are ended by exact pid and only one's own; temp folders it cannot tie to its own
   run are listed for the owner, never deleted. A git lock held by someone else is waited for, never deleted.
3. **Subagents** work in the worktree their parent names; subagents that write in parallel each get their own (and
   run `npm ci` there).
4. **Landing and reverting from a worktree:** fetch, branch or rebase on `origin/main`, run local CI for the new tree
   (Law 7), then `git push origin HEAD:main`. Local `main` is never checked out in a worktree.
5. **The hooks follow the session, and only the session:** the Stop and SessionStart hooks report on the worktree
   holding their input's `cwd` when Claude Code locked it for this session (a `claude session` lock naming an ancestor
   pid and that process's start time; an isolated subagent's `claude agent` lock carries the same pid and is the
   subagent's, never counted), else on the one worktree locked for this session, else on the launch folder, never on
   another agent's worktree, and they name the tree they report on; a red in the clone's own checkout tells the agent to
   leave the owner's files to the owner. Nothing runs outside two folders: git and ps in the launch folder (trusted,
   since its own files are the settings and hooks that run), git and the gates in the session's own worktree; never in
   another agent's worktree or a download the session reads, which may hold a planted `git`. They read the worktree list
   with `-z`, so no path forges a lock. A lock tells honest sessions apart; a hostile process of the same user can forge
   one, as it can edit the hooks themselves. The SessionStart hook counts an absolute `<checkout>/tools/hooks` holding
   `pre-push` as hooks on, leaves turning them on to the owner (it writes the shared config), and takes the next free
   ADR number from `origin/main` too.
6. **Rules for sessions started in the clone** (the owner's choice): the SessionStart hook says when `origin/main` (as
   of the last fetch: hooks use no network) changed `CLAUDE.md`, `.claude/` or `tools/hooks/` since the base of the
   checkout the session was launched in, and the agent then reads them from `origin/main` before it goes on. Updating
   the clone's checkout stays the owner's.
7. **Homes:** the rule is Law 9 in `CLAUDE.md`; how to follow it is [`agent-tooling.md`](../standards/agent-tooling.md)
   §5; `/auto-close`, `/auto-ship`, [`autonomous-lane.md`](../standards/autonomous-lane.md) and the e2e rule apply it.

## Alternatives rejected
- **One shared checkout with discipline** (each agent commits only the files it touched): one `git checkout .`,
  `git stash pop` or `git reset` by any agent loses another agent's work, and nothing stops it.
- **A full clone per agent:** more disk and a second fetch, and local CI's verdicts and the refs are no longer shared,
  so the pre-push hook in one clone cannot see a run made in another.
- **A container or VM per agent:** isolates ports and services too, but on macOS every Linux container runs inside a VM
  and needs its own `/login`; files are the collision that matters today (Law 3).
- **Agents fast-forward the clone after landing:** keeps its rules current, but writes the checkout the owner's live
  Fleet may run from; the owner chose the warning instead.

## Consequences
- Each worktree pays an `npm ci` and its own `node_modules` on disk; `/auto-close` removes a session's own worktree
  through `ExitWorktree` once it is clean and merged.
- The clone's own checkout falls behind `main` until the owner updates it. Sessions started there read its rules and
  run its hook scripts, so a change to `CLAUDE.md`, `.claude/` or `tools/hooks/` reaches them as the SessionStart
  warning until then, and as behaviour once the owner updates. This amends ADR-004's consequence "a branch that edits
  `tools/hooks/` runs its own hook code": that now holds only when `$CLAUDE_PROJECT_DIR` is the branch's own worktree,
  which was not checked for `claude --worktree`.
- A worktree does not separate ports, processes or CPU. Fleet's e2e harness takes free ports
  (`packages/e2e/src/harness.ts:19`), so parallel runs rarely collide on ports (a port is free when picked, not
  reserved: two runs handed the same one fail, without touching each other's data), but they share the machine.
- Two agents landing at once: the second one rebases and pays a new local CI run.
- The Docker image (ADR-012) builds only from a clone with a `.git` folder, which no worktree has: an agent checks a
  build from a throwaway clone of its committed branch with `docker build` under its own tag, and a test deploy runs
  under its own compose project, never the owner's `fleet-master` or `fleet-node` (agent-tooling §5).
- `git worktree prune` drops every unlocked entry whose folder the machine it runs on cannot see. Both ways cross a
  container's wall: a local CI run inside a container registers a Linux path, which a prune on the host drops; and a
  prune inside the container sees none of the host's paths, so it drops every unlocked host entry: a host local CI run
  in progress, a finished subagent's worktree (Claude Code drops its lock when the subagent ends), a worktree made by
  hand with `git worktree add`. So nothing prunes: local CI removes only its own entry (it pruned after each run until
  this change), and `/auto-close` never prunes.
- Nothing refuses an edit outside a worktree mechanically; the law is followed, not enforced. A hook that refuses
  writes in the clone's checkout would enforce it; it is not part of this decision.

**Wrong if:** an agent that follows §5 cannot run the gates, local CI and `git push origin HEAD:main` from its own
worktree, or a session started in a clone whose `CLAUDE.md` is behind `origin/main` gets no SessionStart warning once
the owner has updated that checkout to include this change.
