---
name: auto-triage
description: >
  Prune Fleet's backlog (GitHub issues and the open tasks of RFC 001 §9): for each item recommend do now, defer,
  close or merge, against the project's real stage. It recommends; the owner confirms before anything is closed or
  edited. Trigger: "/auto-triage [items or 'backlog']".
argument-hint: "[items or 'backlog']"
---

# auto-triage · the backlog is not a warehouse

The backlog is `gh issue list` and the `- [ ]` lines of `docs/rfcs/001-fleet.md` §9. An item nobody will do distracts,
gets duplicated and hides what matters.

| Verdict | When |
|---|---|
| **Do now** | It protects the owner's accounts, credentials or running sessions (P-1…P-5, process hygiene), or unblocks the daily use of Fleet |
| **Defer** | Useful at a stage that has not arrived (more machines, mobile, more accounts); name the signal that revives it |
| **Close** | Nobody needs it, it no longer applies after a decision, or it is a detail in code that rarely changes |
| **Merge** | It duplicates another item: keep one |

- Never deferred: the scope rules, the actor decided by the credential, secrets out of the repository.
- Output: a table of item → verdict → one-line reason. Closing an issue, editing the RFC's §9, or opening issues needs
  the owner's yes, item by item.
