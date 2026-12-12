---
name: auto-roadmap
description: >
  Take a task from Fleet's roadmap (docs/rfcs/001-fleet.md §9, IDs such as N-7, H-3, O-4) and build it end to end:
  read it whole, build it the FCA way with its tests, review, local CI, update its §9 line, and ship (the lane) or
  hand over (the owner's grant). Use it when the owner says "take the next task", "build N-8" or "what can you build
  now?". It builds only what the owner named or asked for. Trigger: "/auto-roadmap [task ID]".
argument-hint: "[task ID]"
---

# auto-roadmap · build a roadmap task end to end

The roadmap is RFC 001 §9: `- [ ]` open, `- [x]` done, an italic *Partial: …* note saying what is left. The RFC's
design (§1–§8) and its scope rules are the frame: a task never re-opens P-1…P-5 or a decided D-n.

## 1. What may be built
- **The owner named a task** (`/auto-roadmap N-8`): that one. **"The next one":** list the open tasks
  (`grep -n '^- \[ \] \*\*' docs/rfcs/001-fleet.md`), propose one with why (it unblocks others, it is mostly done, it
  needs no outside thing), and start only on the owner's yes. A task is the mandate for its own work, nothing beside
  it; a fix you trip over is its own commit, or a line under "Do later".
- **Not buildable by an agent:** a task that needs real accounts, a second machine, a phone, money or a decision (S-1,
  S-3, S-10 with real accounts, D-n): say what the owner must do or decide, prepare the rest, stop.

## 2. Read it whole
Its §9 line and *Partial* note, the RFC sections it cites, `docs/spec.md` for what it touches, the READMEs of the
packages it touches (their «Inside» names where code goes), and `.claude/rules/` for those paths.

## 3. Build
- A short plan first (what changes in which component, which tests prove it); a boundary crossed → `/auto-boundary`;
  a new component → `/auto-fca`.
- Each requirement becomes code and a test that fails without it (Law 8): a unit test for a rule, an e2e test against
  fake-claude for a journey. A new real Claude Code screen: verbatim fixture plus fake-claude (`claude-tui.md`).
- `npm run verify` while working; the Stop hook runs the gates.
- Docs move with it: `docs/spec.md`, the touched READMEs, and the task's §9 line (`- [x] … *Done <date>: …*`, or a
  *Partial* note that says exactly what is left).

## 4. Finish
Commit (one line saying what changes for the owner), `/auto-review` until clean, `bash tools/ci-local.sh`, then
`/auto-ship` (the lane) or `/auto-release` (the owner's grant). Report with `/auto-brief`'s shape: what the task
does now, the evidence, what is left.

**Wrong if:** a task this skill closed in §9 has a requirement with no code or no test, or the commit touched work the
task does not name.
