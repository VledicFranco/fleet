---
name: auto-release
description: >
  Before asking the owner to push a Fleet change to main: measure (never assume) that it is ready, with the evidence
  for each item (gates, review, local CI, docs in step, scope rules), then ask once, naming the exact commit. Use it
  when work is done and the autonomous lane does not cover it, or when the owner asks "is it ready?". Trigger:
  "/auto-release".
---

# auto-release · ready for main

Pushing to `main` is a ⛔ act (CLAUDE.md): the owner's words in their turn, or the lane (`/auto-ship`). This list is
**measured**: each item with its evidence. One you could not check goes under "Not checked", never as ✓.

| # | Item | How it is measured |
|---|---|---|
| 1 | Committed and up to date | `git status --short` empty; `git fetch origin && git log HEAD..origin/main --oneline` empty (rebase if not) |
| 2 | Gates green | `npm run gates` (and `--selftest` when `tools/gates/` changed) |
| 3 | Adversarial review done (Law 2) | `/auto-review` verdict: no critical, high or medium open; `/security-review` too for auth, arbitration, credentials, process handling |
| 4 | Local CI green for this tree (Law 7) | `bash tools/ci-local.sh --status` exits 0; otherwise `bash tools/ci-local.sh` once, in the background (it may wait for its turn), after item 3's fixes are committed |
| 5 | Tests came with the change (Law 8) | the diff adds or changes a unit test or an e2e test for each behaviour change; a new real screen has its verbatim fixture and its fake-claude twin |
| 6 | Docs in step | `docs/spec.md` for messages, routes, variables; the README of each package whose interface changed; `Closes #<number>` in the commit for a finished roadmap task; an ADR for a decision worth one |
| 7 | Scope rules hold | the diff adds no multi-user feature (P-1), reads no credential (P-3), calls no model API (P-4); the actor still comes from the credential |
| 8 | Nothing private | `G-PRIVATE-DATA` green; every screenshot or fixture added was looked at |

## Output
```
Ready for main: yes | no: <why, in one sentence>
Commit: <sha7> «<subject>» on top of origin/main <sha7>
Measured: <items with their evidence>
Not checked: <items you could not verify>
Lane: <the classifier's verdict and reasons (node tools/ops/autonomy.mjs)>
Roll back: git revert <range>, then local CI, then push the revert, then gh issue reopen and roadmap.mjs release for each issue it had closed
```
If it is ready, **ask once**, naming the commit: «Push <sha7> to main?». Never push without an explicit yes; after the
yes, `git push origin HEAD:main` (never forced), then `/auto-verify`. A roadmap task that landed
with a criterion open gets its «State» and is released at once (`/auto-roadmap` §4).
