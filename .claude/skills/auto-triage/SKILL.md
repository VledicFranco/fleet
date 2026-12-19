---
name: auto-triage
description: >
  Prune Fleet's backlog (the open GitHub issues, the `roadmap` ones included): for each item recommend do now, defer,
  close or merge, against the project's real stage. It recommends; the owner confirms before anything is closed or
  edited. Trigger: "/auto-triage [items or 'backlog']".
argument-hint: "[items or 'backlog']"
---

# auto-triage · the backlog is not a warehouse

The backlog is `gh issue list --limit 200`; the ones labelled `roadmap` are the roadmap (ADR-009). An item nobody will do distracts,
gets duplicated and hides what matters.

| Verdict | When |
|---|---|
| **Do now** | It protects the owner's accounts, credentials or running sessions (P-1…P-5, process hygiene), or unblocks the daily use of Fleet |
| **Defer** | Useful at a stage that has not arrived (more machines, mobile, more accounts); name the signal that revives it |
| **Close** | Nobody needs it, it no longer applies after a decision, or it is a detail in code that rarely changes |
| **Merge** | It duplicates another item: keep one |

- Name the north-star test each item moves (`docs/vision.md`: Talk, See, Act, Decide, Own, Extend, Reuse) and whether it
  takes screen time from the owner. One that moves
  none and protects nothing is Defer or Close. The vision's build order (roadmap issues B-1 to B-8) ranks those
  steps; recommending one «Do now» starts nothing: the owner names the step to build.
- Never deferred: the scope rules, the actor decided by the credential, secrets out of the repository.
- Output: a table of item → verdict → one-line reason. Closing, editing or opening issues (ADR-009, decision 5) needs
  the owner's yes, item by item.
