---
name: auto-close
description: >
  Close a Fleet session cleanly: find every follow-up and sort it (a subagent does it now, do later, or only the
  owner's), make sure nothing that matters lives only in this conversation, then, once the owner asked to close,
  clean up what this session started (worktrees, temp folders and files, test processes by exact pid, local CI leftovers) and say
  plainly that they can /clear. It never touches the owner's live Fleet. Trigger: "/auto-close".
---

# auto-close · close the session, leave nothing behind

Done means: after `/clear`, nothing this session learned, promised or started is lost or still running. Every claim
in the closing message is measured (Law 6). Steps 3 and 4 change things: they run only when the owner asked to close,
in their own turn; loaded for anything else, stop after step 2.

## 1. Inventory (read-only)
| What | How |
|---|---|
| Unsaved work | in this session's own worktrees only (CLAUDE.md Law 9): `git status --short`, `git branch -vv` (ahead or no upstream = unsaved), and the stash entries it made (the stash is shared) |
| Not on main yet | `git log origin/main..HEAD --oneline`; its local CI verdict (`bash tools/ci-local.sh --status`) |
| Promises | whatever this conversation left as "later" or "next": a validation owed, review findings open, a `TODO` this session wrote, a `roadmap` issue that no longer says what is left |
| Knowledge only in the chat | a decision, gotcha or lesson a future session needs, and its home: an ADR, a standard, a rule, a README, or memory |
| Still running | this worktree's test environments (`npm run k8s -- env ls`, then `env down <name>`); background tasks, Monitors, crons and wakeups this session made; servers it started (`lsof -a -nP -iTCP -sTCP:LISTEN -c node`, then keep only pids this session started); Playwright browsers; compose projects, their volumes and images, and `fleet-check-*` images this session made (`docker compose ls -a`, `docker volume ls`, `docker network ls`, `docker images`: only its own `-p` names and tags) |
| Temporary files | in `${TMPDIR:-/tmp}`, the `fleet-*` folders and files this session's tests and tools made (`fleet-e2e-*`, `fleet-ci-*`, `fleet-hub-world-*`, `fleet-fc-*` and the rest: what `packages/` and `tools/` make there is named `fleet-…`, and only tests, the e2e harness and `ci-local.sh` make any; `git grep -n -i -e mkdtemp -e mktemp -e tmpdir -e /tmp -- packages tools` shows one that is not; a killed run leaves them; a Docker check's `fleet-docker-*`, agent-tooling §5); `packages/e2e/test-results/`, `playwright-report/`; `tmp/` |

The owner's live Fleet (`~/.fleet`, its `fleet-node`/`fleet-hub` and `claude --resume …` processes, the
`fleet-master`/`fleet-node` compose projects) is never on this list: not inventoried for cleanup, not stopped, not read.

## 2. Sort, prepare, ask once
| Bucket | When | What the agent does |
|---|---|---|
| **Subagent, now** | clear scope, no ⛔ act, about 15 minutes or less, a command proves it done | names the agent and the time; on yes, launches them, checks each result, then runs this skill again |
| **Do later** | bigger, waits on something, or needs a decision | records it where it survives `/clear`: a roadmap task or an idea (`/auto-roadmap-add`; opening or editing an issue needs the owner's yes: ADR-009, decision 5), and a task this session claimed and gives up is released |
| **Only the owner's** | a ⛔ grant (CLAUDE.md), a decision, or their hands (a login, a second machine) | prepares the rest so theirs is one yes: the command, the commit, the ask |

One question, everything in it, each item numbered: launch the subagents? record the later items? push (⛔, its own
item)? delete the listed temp dirs and branches? A yes covers exactly the item it answers.

## 3. Clean up (only after the owner asked to close)
1. Stop what this session started: its background tasks, Monitors, crons, servers (by exact pid), browsers; its own
   compose projects (`docker compose -p <its name> … down -v --rmi local`, from their clone, before step 2 removes
   it; a test node before its master, agent-tooling §5) and `fleet-check-*` images (`docker rmi`).
2. Temp folders and files this session made outside its worktree, by an exact path it can name (its scratch files, a
   `FLEET_E2E_KEEP=1` run's folder it noted). A `fleet-e2e-*`, `fleet-ci-*` or `fleet-docker-*` folder it cannot tie to
   its own run is listed for the owner, never deleted: other agents' runs share those prefixes and run right now
   (CLAUDE.md Law 9).
3. Worktrees this session made, never another agent's: the session's own one through `ExitWorktree` (`remove`, which
   refuses uncommitted or unmerged work; Claude Code locks it while the session runs), which takes its `tmp/` and
   test output with it; any other it made, `git worktree remove <path>` when clean. Never `--force`. Both drop their
   own entry, so never `git worktree prune`: it only drops other entries, such as a container's local CI run (ADR-014).
4. Local branches this session created whose commits are on `origin/main` (never `main`, never another agent's).
5. Measure again: nothing this session made is left (its worktrees, branches, temp paths, compose projects, volumes,
   networks and images), nothing it started still runs. The clone's own checkout and other agents' work are not this
   session's to measure.

## 4. Closing message
```
Ready to close: yes | not yet: <why>
Cleaned: <worktrees, temp dirs, processes, branches>
Only the owner's: <item → what is ready>
Do later: <item → where it is recorded>
Not checked: <…>
Wrong if: <one check anyone can run>

You can /clear or close Claude Code.
```
The last line appears only with "yes".
