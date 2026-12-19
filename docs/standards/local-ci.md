# Local CI: what runs before a commit reaches main

Decided by the owner on 2026-12-11 (ADR-002, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-002-local-ci-before-main.md`); the law is CLAUDE.md's Law 7.

## Commands
| When | Command |
|---|---|
| While working (seconds to a minute) | `npm run verify` (typecheck, unit tests, tools tests, gates); one e2e file: `cd packages/e2e && npx playwright test tests/<file>.spec.ts` |
| Before pushing to main (about four minutes) | `bash tools/ci-local.sh` (verifies `HEAD`; commit first) |
| Is this commit green? | `bash tools/ci-local.sh --status [<ref>]` (exit 0 = yes) |
| A pull request | `bash tools/ci-local.sh --pr <N>` (merged with the current `origin/main`) |
| Mirror the verdict on GitHub | `bash tools/ci-local.sh --post` (a free `local-ci` commit status, once the commit is on GitHub) |

## What it runs
In a temporary worktree of the commit (your checkout is never touched), in order, each in its own process group with a
time limit, without `GH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, npm tokens, or any `FLEET_*` or
`FAKE_CLAUDE_*` variable from your shell (the e2e harness copies the environment into the hub and nodes it starts):
1. `npm ci` (offline when the cache allows);
2. the gates' self-tests, then the gates (`G-FCA`, `G-PACKAGE-SHAPE`, `G-FILE-SIZE`, `G-PRIVATE-DATA`, `G-DOCS-SYNC`,
   `G-AGENT-TOOLING`);
3. typecheck, unit tests, tools tests;
4. the web build, then the Playwright suite against fake-claude (no tokens, temp dirs, free ports).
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

## On Windows
Local CI cannot pass natively on Windows: the unit tests for the PTY, process cleanup and the `claude` lookup assume a
POSIX system (Windows is outside v1's scope, [`hosting.md`](../hosting.md)). Run it instead in Microsoft's Playwright Linux
image under Docker Desktop, as GitHub's CI runs on Ubuntu. The image's tag must match the Playwright version `npm ci`
installs in `packages/e2e`; with a mismatch the e2e step fails on a missing browser, not on Fleet. The repository is
mounted, so the verdict lands in this clone's `<git dir>/fleet-ci/` and `--status` reads it from Windows. The run itself
is the image's `pwuser`, not root: root writes through a read-only file, so the keeper's test that shared dependency
files are read-only (ADR-011) fails as root and only as root. `--init` reaps what the tests kill: without it PID 1 is
`runuser`, which does not, and the process-cleanup tests see the zombies as still alive. It runs the ref's own
`tools/ci-local.sh` (`git show`), never the copy in the clone's checkout, which only the owner updates and may be older:
```bash
docker run --rm --init --ipc=host -v "<clone>:/repo" mcr.microsoft.com/playwright:v<version>-noble bash -c '
  set -e
  apt-get update -qq && apt-get install -y -qq build-essential python3 >/dev/null   # node-pty may compile
  cd /opt && curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o SUMS
  t=$(grep -o "node-v24[^ ]*-linux-x64.tar.xz" SUMS | head -1); curl -fsSL "https://nodejs.org/dist/latest-v24.x/$t" -o "$t"
  grep " $t\$" SUMS | sha256sum -c -
  tar -xJf "$t"; N="/opt/${t%.tar.xz}/bin"
  runuser -u pwuser -- env HOME="$(getent passwd pwuser | cut -d: -f6)" PATH="$N:$PATH" bash -c \
    "git config --global --add safe.directory \"*\" && cd /repo && git show <ref>:tools/ci-local.sh > /tmp/ci-local.sh \
    && bash /tmp/ci-local.sh <ref>"'
```
A container killed mid-run leaves an entry in `.git/worktrees/` that points at a Linux path, shown as `prunable` by
`git worktree list`: `git worktree remove fleet-ci-XXXXXX` (its folder's name) drops that entry alone. Never
`git worktree prune` for it: it drops every other run's entry the host cannot see too (ADR-014).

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
