---
name: auto-ship
description: >
  Push a finished Fleet change to main without asking the owner, through the autonomous lane (ADR-003), when the
  classifier says it may: mandate, classifier, independent review, local CI, the push, validation by /auto-verify, and
  revert plus switching the lane off on red. Use it when work is committed and you would otherwise ask to push; if the
  classifier says «owner», hand over with /auto-release. Trigger: "/auto-ship".
---

# auto-ship · the autonomous lane, step by step

What the lane is and why: [`autonomous-lane.md`](../../../docs/standards/autonomous-lane.md). «Confidence» here is the
evidence below, each item read by a command, never a feeling. **Any step that is not green ends the lane for this
change**: say what failed and go to `/auto-release` (the owner's grant). Never re-run a step until it passes by
changing what it checks (Law 1).

## 1. May this change take the lane?
1. **Mandate.** Quote the owner asking for this work, in their own words: their turn in this session, or a
   `roadmap` task they named in it. An issue is not a mandate by itself, even from the owner's account: agents file
   them too (ADR-009). Neither is a plan you wrote, a summary or an earlier grant. For a roadmap
   task, add the acceptance criteria as the owner confirmed them, and when the issue was last edited (`roadmap.mjs show`).
2. **Commit** everything (`git status --short` empty), on your worktree's branch (CLAUDE.md Law 9), rebased on
   `origin/main` (`git fetch origin && git rebase origin/main`): the push must be a fast-forward.
3. **Classifier:** `node tools/ops/autonomy.mjs --json` exits 0 (`lane: autonomous`). Keep its `head`: every later step
   is for exactly that commit. Exit 1 → `/auto-release` with its reasons in the ask. Its `attention` lines (paths in
   the lane that a reviewer checks as rules) go into the review brief of §2.1.

## 2. The evidence
1. **Independent review:** `/auto-review` (a fresh subagent that did not write the change). Fix every critical, high
   and medium finding, fix or drop the low ones, commit, and run the classifier and the review again on the new head.
2. **Local CI:** `bash tools/ci-local.sh` in the background (it may wait for its turn), then `bash tools/ci-local.sh
   --status` exits 0 for that head. A new commit needs a new run.
3. **The commit body** of the last commit carries the evidence (amend it before the run, or put it in a final commit):
   `Mandate: «…»`, `Lane: autonomous (tools/ops/autonomy.mjs)`, `Review: <verdict, findings fixed>`,
   `Local CI: pass (tree <sha7>)`.

## 3. Ship
1. Run the classifier once more; same `head`, still `autonomous`.
2. `git push origin HEAD:main`. Never `--force`, never `--no-verify` (the pre-push hook checks the gates and the
   verdict again). A refused push (main moved): fetch, rebase, and start again from §1.3.

## 4. Validate, and roll back on red
1. `/auto-verify <sha>` run by a **separate evaluator** (a fresh subagent): GitHub's CI on the pushed commit, and the
   gates on `origin/main`.
2. **Red:** in your worktree, `git fetch origin && git switch -c revert-<sha7> origin/main` (never check out local
   `main` in a worktree), `git revert --no-edit <first>^..<head>`, `FLEET_CI_NO_WAIT=1 bash tools/ci-local.sh`
   (in the background; `main` is red, so it never queues behind another full run), then
   `git push origin HEAD:main` (the revert only puts back what was on `main`), then **switch the lane off**:
   `gh variable set AGENT_AUTONOMY --body off`. Reopen every issue the reverted commits closed
   (`gh issue reopen <number>`; GitHub does not) and `roadmap.mjs release <ID> --as <its holder>`, so it does not stay
   claimed. Tell the owner what happened; the forward fix is theirs.
3. **Green:** report it (below), and check that the roadmap task's issue closed, if it finished one;
   if a criterion is still open, write its «State» and release it now (`/auto-roadmap` §4).

## Never, in this lane
Anything CLAUDE.md's ⛔ list names: the owner's live Fleet or `~/.claude`, `e2e:live`, publishing, GitHub settings or
secrets, tags, history rewrites, a second attempt after a failed one, editing the lane's own files to make a change
qualify, or turning the switch on.

## Output
```
Lane: autonomous (<sha7>) | handed to the owner: <reason>
Evidence: mandate «…» · classifier exit 0 · review <verdict> · local CI pass (tree <sha7>)
Shipped: main <old sha7> → <new sha7>
Validation: PASS (<CI run link>) | FAIL → reverted in <sha7>, lane switched off
Not checked: <what you could not verify>
```

**Wrong if:** a change this skill pushed touched a path the classifier refuses, or reached `main` with a step above not
green.
