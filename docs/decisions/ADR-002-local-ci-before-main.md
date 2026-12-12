# ADR-002 · Every commit is verified on the owner's machine before it reaches main

- **Status:** Accepted (2026-12-11, by the owner: «add a local CI like we did there in creditcomex […] Commit push to
  main after validation»).
- **Date:** 2026-12-11
- **Decided by:** the owner.

## Context
- GitHub's CI (`.github/workflows/ci.yml`) runs typecheck, unit tests and the Playwright suite, but only after a push:
  a red run means the bad commit is already on `main`, which the owner's own Fleet may run from.
- Fleet has one human (P-1) and works on `main`; agents do most of the typing. The checks take about four minutes on
  a Mac (install, gates, typecheck, 62 unit tests, tools tests, web build, 45 e2e tests).
- The sibling repository verifies every PR on a developer's machine with `tools/ci-local.sh` and records the verdict
  per head; it is what makes autonomous agent work there safe enough to merge.

## Decision
1. **`bash tools/ci-local.sh [<ref> | --pr <N>]` is the verification**: every check, against one committed tree, in a
   temporary worktree, each step in its own process group with a time limit and without the owner's tokens or Fleet's
   secrets. The verdict (`pass`, `fail`, or `partial` without the browser suite) is recorded per tree in
   `<git dir>/fleet-ci/<tree>.json`; `--status` answers from it; `--post` mirrors it as a `local-ci` commit status.
2. **Law 7:** nothing reaches `main` unless `--status` is green for the exact tree pushed. `tools/hooks/pre-push`
   enforces it once installed (`sh tools/hooks/install.sh`), with the gates on every push.
3. **GitHub's CI stays** (the repository is public, so it costs nothing) and gains the gates and the tools tests: a
   second run on Ubuntu after the push, not the condition for it.

## Alternatives rejected
- **Only GitHub's CI:** it reports after the fact; Fleet has no PR flow to put it in front of `main`.
- **The full suite in the pre-push hook:** four minutes on every push, and it would check the working tree, not the
  commit pushed. The hook checks the recorded verdict instead.
- **The sibling's script as is (main's copy, slots, a result cache, affected-only steps):** built for a team, many
  concurrent PRs and a 25-minute suite; Fleet's whole suite takes four minutes on one machine.

## Consequences
- An agent commits, runs local CI once, and pushes only on green; a new commit means a new run.
- `git push --no-verify` still bypasses the hook; that breaks Law 7 and is visible (no record for that tree).
- The checks run on macOS; GitHub's run covers Linux after the push.

**Wrong if:** a commit reaches `main` whose tree has no `pass` record in `.git/fleet-ci/` on the machine that pushed it,
or a red GitHub CI run on `main` follows a green local run of the same tree more than once a month.
