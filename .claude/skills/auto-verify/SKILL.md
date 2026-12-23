---
name: auto-verify
description: >
  After a Fleet push to main: verify it held. GitHub's CI on the pushed commit, local CI's recorded verdict for the
  same tree, the gates on origin/main, and nothing else unexpected on main. Use it right after a push (yours or the
  lane's), or when the owner asks "did it work?". Read-only: it never touches the owner's live Fleet. Trigger:
  "/auto-verify [sha]".
argument-hint: "[sha]"
---

# auto-verify · did the push hold?

Run it as a **separate evaluator** when the lane pushed (a fresh subagent with this skill and the sha). Read-only.

1. **What landed:** `git fetch origin && git log --oneline <previous main>..origin/main`. Only the commits you meant
   to push are there; anything else is someone else's, named in the report.
2. **GitHub's CI on that commit:** `gh run list --commit $(git rev-parse <sha>) --workflow CI --json
   databaseId,status,conclusion,url` (`--commit` matches only the full sha; a short one finds nothing), then
   `gh run watch <id> --exit-status`. A run that has not started within 5 minutes is reported, not waited on
   forever.
3. **Local CI agrees:** `bash tools/ci-local.sh --status <sha>` exits 0 (the pushing machine's record).
4. **The gates on main:** in a scratch worktree of `origin/main` (`git worktree add --detach <scratch> origin/main`,
   removed after): `npm ci --prefer-offline && npm run gates`.
5. **Never:** restart, probe or read the owner's live Fleet (`~/.fleet`), run `e2e:live`, or push a fix from here.

## Verdict
- **PASS:** CI green, local record green, gates green.
- **FAIL:** say which, with each failing job's log lines (`gh run view --job <job id> --log-failed | tail -50`; the
  browser suite is three jobs. One cut off by its time limit is «cancelled», and `--log-failed` prints nothing for a
  cancelled job: `--log` instead). If the lane pushed it, `/auto-ship` §4.2 runs the rollback; otherwise the owner decides.

```
Verified: PASS | FAIL: <what>
Commit: <sha7> · CI <run link> <conclusion> · local CI <verdict> · gates <green|red>
Not checked: <…>
Wrong if: gh run view <id> --json conclusion does not say <conclusion>
```
