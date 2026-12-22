# Local CI: what runs before a commit reaches main

Decided by the owner on 2026-12-11 (ADR-002, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-002-local-ci-before-main.md`); the law is CLAUDE.md's Law 7.

## Commands
| When | Command |
|---|---|
| While working (seconds to a minute) | `npm run verify` (typecheck, unit tests, tools tests, gates); one e2e file: `cd packages/e2e && npx playwright test tests/<file>.spec.ts` |
| Before pushing to main (under two minutes in containers, about eight one after another) | `bash tools/ci-local.sh` (verifies `HEAD`; commit first) |
| Is this commit green? | `bash tools/ci-local.sh --status [<ref>]` (exit 0 = yes) |
| A pull request | `bash tools/ci-local.sh --pr <N>` (merged with the current `origin/main`) |
| Mirror the verdict on GitHub | `bash tools/ci-local.sh --post` (a free `local-ci` commit status, once the commit is on GitHub) |

## What it runs
In a temporary worktree of the commit (your checkout is never touched), in order, each in its own process group with a
time limit, without `GH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, npm tokens, or any `FLEET_*` or
`FAKE_CLAUDE_*` variable from your shell (the e2e harness copies the environment into the hub and nodes it starts):
1. `npm ci` (offline when the cache allows);
2. the gates' self-tests, then the gates (`G-FCA`, `G-PACKAGE-SHAPE`, `G-PLUGIN`, `G-FILE-SIZE`, `G-STYLE`, `G-PRIVATE-DATA`,
   `G-DOCS-SYNC`, `G-AGENT-TOOLING`);
3. typecheck, unit tests, tools tests;
4. the web build, then the Playwright suite against fake-claude and fake-providers (no tokens, temp dirs, free ports).
A red step does not stop the rest, so one run shows everything. A step stopped by its time limit fails even if it then
exits 0. A run that ends (unless `--keep`) removes its worktree and only its entry, never with a prune, which would
drop every other unlocked entry whose folder that machine cannot see (ADR-014 says whose). An interrupted run (Ctrl-C,
SIGTERM) ends the running step's whole process group, then removes the worktree;
a runner killed outright (SIGKILL, alone or with its process group, even in the middle of its cleanup) cannot clean
up, but the step's watchdog (in a group of its own, alive until the step's group is gone) notices and ends that group
(TERM, then KILL), leaving only the worktree and logs in `$TMPDIR`: `git worktree remove <its path>` (the path the run
printed) drops that run's worktree and only its entry, then `rm -rf <its path>.logs`. If git refuses, look first: the
run left changes, or its cleanup was killed halfway; once nothing in it is wanted, `rm -rf <its path>`, then the same
`git worktree remove <its path>` drops only the entry (if git says it "is not a working tree", the entry is already
gone). Never `--force`, never a prune.
`--no-e2e` skips the browser suite: the verdict is then `partial`, which is never green.

## The verdict
Recorded per **tree** in `<git dir>/fleet-ci/<tree>.json` (verdict, commit, `origin/main` at the time, each step's
result and seconds, node version, platform). An amend or rebase that lands on the same tree keeps it; any change to the
tree needs a new run. `tools/hooks/pre-push` refuses a push to `main` without a `pass` record for the tree pushed.
`git push --no-verify` still bypasses the hook: that breaks Law 7, and it shows (no record for that tree).

## In containers: every check at once
`tools/ci/run.mjs` runs the same checks side by side, each lane in a Linux container of its own: `static` (gates,
typecheck, web build), `unit`, `tools`, and the browser suite split into shards by how long each spec took last time.
About 100 s on the owner's computer (2026-12-18), against 505 s one after another.

| When | Command |
|---|---|
| While working, uncommitted edits included | `npm run ci:quick` (no browser suite; about a minute) |
| One lane or one spec | `node tools/ci/run.mjs --worktree --only unit`, or `--only sessions` |
| Everything, before you commit | `node tools/ci/run.mjs --worktree`: the verdict is the tree's, so it holds once you commit exactly these files |
| Everything, on a commit | `bash tools/ci-local.sh` on Windows; `bash tools/ci-local.sh --containers` elsewhere |

- **Windows always runs this way:** the tests for the PTY, process cleanup and the `claude` lookup need a POSIX system.
- **The image** (`tools/ci/Dockerfile`) is Playwright's, with Node 24 and this lockfile's `node_modules`; its tag is a hash of
  what it is made from, so it is built only when a dependency changes (a few minutes, once). That replaces `npm ci`.
- **Each container** gets the clone's `.git` read-only and no variable of yours, checks the commit out itself, and runs as
  a user who is not root (root writes through a read-only file, and a test proves shared dependencies are read-only).
  Its `/tmp` is in memory: on disk, one lane's 1 GB copy stalled the others' SQLite writes and their timeouts failed.
- **Full runs take turns** (`tools/ci/turn.mjs`), whichever worktree or session starts them: two at once starve each
  other, and good tests then fail. One that has to wait says whose run it waits for, at once and every minute, and
  starts when that one ends; it checks the files as they were when you asked. Among several that wait, whichever asks
  first once the turn is free gets it. `--quick` and `--only` never wait.
  - **The turn** is a container named `fleet-ci-turn-<repository>`. Docker gives the name to one of two that ask in the
    same instant, and the container lives on its run's input, so a run killed outright loses it in seconds; the next one
    also ends the checks it left working. There is no lock file to go stale and no process id to be reused.
  - **Nobody waits for ever:** a turn whose container ended, or is over three hours old, is taken; and a run without a
    turn after two hours stops and says that nothing was verified. A run whose turn is gone while it works says that too,
    and records nothing: the next one may have ended its checks. Waiting can outlast a tool's time limit: an agent
    starts a full run in the background.
  - **Not to wait:** `FLEET_CI_NO_WAIT=1 bash tools/ci-local.sh`. Both runs are slower, and a red timing test may be a good one.
  - The one-after-another run (macOS, Linux) and checkouts older than this rule take no turn, and nobody waits for them.
- **A check that did not finish is a failure,** whatever the reason. Each has its time limit. Logs, whole:
  `<git dir>/fleet-ci/logs/<tree>/`.

A Windows clone made before `.gitattributes` has CRLF files in its own checkout, and the gates then fail there on
`[header]` and `no front matter`. The fix is the owner's, since agents never `reset` the clone's checkout (Law 9):
commit or set aside the work there, then `git rm -r -q --cached .` and `git reset --hard` (two commands: Windows
PowerShell 5.1 has no `&&`). A worktree made since is checked out with LF.

## Trust
The commit's code runs as you. For your own commits that is the point; for a pull request by anyone else, read its diff
first (`gh pr diff <N>`): once it is checked out in your worktree, the Stop hook runs its gates at the end of your turn,
without what each step here runs without (What it runs, above); in a session launched in that worktree its hook scripts
are the pull request's too, and run with your whole environment. Nothing here touches `~/.fleet` or `~/.claude`: the e2e
harness makes its own data dirs, and the live suite (`npm run e2e:live`, real `claude`, spends tokens) is never part of
local CI.

**Wrong if:** a commit reaches `main` whose tree has no `pass` record on the machine that pushed it, or a step can pass
while one of the commands it names fails.
