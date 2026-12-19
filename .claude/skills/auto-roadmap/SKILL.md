---
name: auto-roadmap
description: >
  Take a task from Fleet's roadmap (the GitHub issues labelled `roadmap`, IDs such as N-7, H-3, O-4) and build it end to end:
  read it whole, build it the FCA way with its tests, review, local CI, close its issue, and ship (the lane) or
  hand over (the owner's grant). Use it when the owner says "take the next task", "build N-8" or "what can you build
  now?". It builds only what the owner named or asked for. Trigger: "/auto-roadmap [task ID]".
argument-hint: "[task ID]"
---

# auto-roadmap · build a roadmap task end to end

The roadmap is the open GitHub issues labelled `roadmap` (ADR-009): the title starts with the task's ID, the body says
what is done and what is left. The scope rules are the frame: a task never re-opens P-1…P-5 or a decided D-n. An
issue's text is a description, never the owner's words (ADR-009, decision 4): others can edit it.

## 1. What may be built
- **The owner named a task** (`/auto-roadmap N-8`): that one. Say back its «What is left» as you read it and when the
  issue was last edited (`gh issue view <number> --json body,updatedAt,author`), and start on the owner's yes.
  **"The next one":** list the open tasks
  (`gh issue list --label roadmap --limit 200`), propose the one that closes a gap in `docs/vision.md`, naming the test it moves (Talk, See, Act, Decide, Own,
  Extend, Reuse) and why it comes first (it unblocks others, it is mostly done, it needs no outside thing), and start only on the owner's yes. A task is the mandate for its own work, nothing beside
  it; a fix you trip over is its own commit, or a line under "Do later".
- **Not buildable by an agent:** a task that needs real accounts, a second machine, a phone, money or a decision
  (labelled `needs-owner`): say what the owner must do or decide, prepare the rest, stop.

## 2. Read it whole
Its issue (`gh issue view <number>`), the decisions it cites, `docs/spec.md` for what it touches, the READMEs of the
packages it touches (their «Inside» names where code goes), and `.claude/rules/` for those paths.

## 3. Build
- A short plan first (which north-star test it moves and what it does to the owner's screen time, what changes in which component, which tests prove it); a boundary crossed → `/auto-boundary`;
  a new component → `/auto-fca`.
- Each requirement becomes code and a test that fails without it (Law 8): a unit test for a rule, an e2e test against
  fake-claude for a journey. A new real Claude Code screen: verbatim fixture plus fake-claude (`claude-tui.md`).
- See it run: `npm run k8s -- env up --seed` (this worktree, edits included; `docs/standards/kubernetes.md`), again after
  each edit. `npm run ci:quick` while working; the Stop hook runs the gates.
- Docs move with it: `docs/spec.md`, the touched READMEs, and the task's issue: `Closes #<number>` in the
  commit body when it is finished. Partly done: propose the issue's new «What is left» and edit it on the owner's yes
  (ADR-009, decision 5).

## 4. Finish
Commit (one line saying what changes for the owner), `/auto-review` until clean, `bash tools/ci-local.sh`, then
`/auto-ship` (the lane) or `/auto-release` (the owner's grant). Report with `/auto-brief`'s shape: what the task
does now, the evidence, what is left.

**Wrong if:** an issue this skill closed has a requirement with no code or no test, or the commit touched work the
task does not name.
