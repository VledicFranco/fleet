---
name: auto-triage
description: >
  Prune Fleet's roadmap and backlog (the open GitHub issues: ideas, `roadmap` tasks and the rest): empty the ideas
  inbox, recommend for each item do now, shape, defer, close or merge against the project's real stage, and check
  that every issue is still in shape and every blocker still true. It recommends; the owner confirms the list
  before anything is closed or moved. Use it when the owner says "triage", "clean the backlog", "what should we
  drop?", weekly, or when `roadmap.mjs lint` is red. Trigger: "/auto-triage [items or 'backlog']".
argument-hint: "[items or 'backlog']"
---

# auto-triage · the roadmap is not a warehouse

The shape and the rules: [`roadmap.md`](../../../docs/standards/roadmap.md) (§5, keeping it small). An item nobody
will do distracts, gets duplicated and hides what matters.

## 1. Read (all of it, now)
`node tools/roadmap/roadmap.mjs lint`, `list`, `ready` and `waves`, then the text of what you judge (`export <ID> <ID> …`; an
idea, whose text is free, with `show <number>`);
`gh issue list --state open --limit 200 --search "-label:roadmap -label:idea"` for the rest (a bug, a chore).

## 2. A verdict for each item
| Verdict | When |
|---|---|
| **Do now** | It protects the owner's accounts, credentials or running sessions (P-1…P-5, process hygiene), unblocks the daily use of Fleet, or is the task that unblocks the most others |
| **Shape** | An idea worth committing to, or a task moving up: it becomes a task with its epic, acceptance and blockers (`/auto-roadmap-add`, `/auto-roadmap-edit`) |
| **Keep** | It is right where it is: its horizon, its blockers and its text still hold |
| **Defer** | Useful at a stage that has not arrived: `later`, with «Revive when …» added to its «Pointers» (send the old ones too) |
| **Close** | Nobody needs it, it no longer applies after a decision, or it is a `later` task untouched for ninety days (`list` says so) whose epic already says it |
| **Merge** | It duplicates another item: keep one, and say which |

- **Every idea leaves the inbox** with one of: shape, merge or close. None is parked.
- Name the north-star test each item moves (`docs/vision.md`: Talk, See, Act, Decide, Own, Extend, Reuse) and whether
  it takes screen time from the owner. One that moves none and protects nothing is Defer or Close.
- Never deferred: the scope rules, the actor decided by the credential, secrets out of the repository.
- **Links are checked like facts:** a blocker that is no longer needed is removed; a `now` task in wave 2 or
  later is raised (its blocker is the real `now`); an epic whose acceptance holds is proposed for closing.
- **Horizons:** `now` holds only what is shaped and would be built next; how many are built at once is the claim's limit,
  not a limit on `now`. Recommending «Do now» starts nothing: the owner names what to build.

## 3. Output and what happens next
One table: item → verdict → one-line reason, shortest first, with the changes it implies as a list the owner can
approve in one answer, stale blocker links included. On that yes (`roadmap.md` §4): `roadmap.mjs apply` (`"from"` turns an
idea into a task), `link`, `close <ID or number> <file with why>` (any open issue; it refuses one that others wait for: decide
those first; `--done` for an epic whose acceptance holds); then `lint` until green, and report what changed.

**Wrong if:** an idea older than the last triage is still in the inbox, something was closed or moved without the
owner's words, or `lint` was red when this skill reported done.
