---
name: auto-roadmap-edit
description: >
  Change what is already on Fleet's roadmap: sharpen a task's requirements, move it between now, next and later,
  split one that is too large, fix its blockers or its epic, record what is done and what is left, or make an idea a
  task. Use it when the owner says "move X up", "split this", "this depends on that", "rewrite this task", when a
  task moves to now and must be made ready, or when building showed that an issue no longer says the truth.
  Trigger: "/auto-roadmap-edit [task ID] [the change]".
argument-hint: "[task ID] [the change]"
---

# auto-roadmap-edit · keep an issue true

The shape and the rules: [`roadmap.md`](../../../docs/standards/roadmap.md). Start from `node tools/roadmap/roadmap.mjs
show <ID>`, read now: someone may have edited the issue since you last saw it.

## What needs the owner's yes (`roadmap.md` §4)
| Unasked, said in your report | On the owner's yes in their turn |
|---|---|
| «State» of the task you are building (done so far, what is left) | a horizon (`now`, `next`, `later`) |
| a blocker link that states a fact you found (`link <ID> --blocked-by <ID>`, `--unblock`) | an outcome, or the acceptance of a task |
| `claim` and `release` of the task you build | a split, a merge, an idea becoming a task |
| | closing as not planned (that is `/auto-triage`) |

## The edits
- **Make a task ready for `now`.** Fill what `now` requires: numbered acceptance, a done check, boundaries, the
  components it touches, appetite S or M, and no open question. Answer each open question from the code, the
  decisions and research; what is left is the owner's, asked once, as options with your recommendation. If it comes
  out as L, split it. `lint` tells you what is missing.
- **Split.** The first piece is the thinnest slice the owner could use end to end; the others widen it. Each piece
  gets its own ID (`next-id`), the same epic, and the blockers that are really its own. The original keeps its ID for
  the first piece, or is closed with a line naming its pieces.
- **Re-link.** `link <ID> --parent <B-n>`, `--blocked-by <ID,…>`, `--unblock <ID,…>`. Then `waves`: a task that
  moved to a later wave than you expected has a blocker to question.
- **Move a horizon.** Up: make it ready first, and check `ready` shows fewer than five being built. Down: say what
  replaces it.
- **Rewrite text.** Change the fields in a JSON file and `apply` it (`--dry-run` first), so the body keeps its shape.
  Never rewrite an acceptance criterion to match what was built: that is the owner's call, with the reason.
- **Partly built.** «Done so far» names what is on `main`; «What is left» is still checkable.

After any edit: `node tools/roadmap/roadmap.mjs lint` green, and a report of what changed and why, in a line each.

**Wrong if:** a horizon, an outcome or an acceptance criterion changed without the owner's words, or `lint` was red
when this skill reported done.
