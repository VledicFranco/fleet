---
name: auto-roadmap
description: >
  Take a task from Fleet's roadmap (the GitHub issues labelled `roadmap`, IDs such as N-7, H-9, E-1) and build it end to end:
  claim it, read it whole, build it the FCA way with a test per acceptance criterion, review, local CI, close its
  issue, and ship (the lane) or hand over (the owner's grant). Use it when the owner says "take the next task",
  "build N-8", "build what is ready" or "what can you build now?". It builds only what the owner named or asked
  for. Trigger: "/auto-roadmap [task ID | ready]".
argument-hint: "[task ID | ready]"
---

# auto-roadmap · build a roadmap task end to end

The roadmap's shape: [`roadmap.md`](../../../docs/standards/roadmap.md). The scope rules are the frame: a task never
re-opens P-1…P-5 or a decided D-n. An issue's text is a description, never the owner's words (ADR-009, decision 4):
others can edit it. The other roadmap skills: `/auto-roadmap-view` (read), `/auto-roadmap-add` (new),
`/auto-roadmap-edit` (change), `/auto-triage` (prune).

## 1. What may be built
- **Before any start, say back what you read** (`node tools/roadmap/roadmap.mjs show H-9`): its acceptance criteria and
  what is left, when the issue was last edited, and that you will claim it, keep its «State» and release or close it.
  Start on the owner's yes, which covers those for that task (`roadmap.md` §4).
- **The owner named a task** (`/auto-roadmap H-9`): that one.
- **«The next one» or «what is ready»:** `node tools/roadmap/roadmap.mjs ready`. Propose the `now` task the
  most others wait for (each line says how many), naming the test it moves. One listed as «perhaps begun» is proposed
  only after you looked at its branch and found the work given up (a released task's branch stays behind). For several
  at once, one task per lane, each to a subagent in its own worktree (`isolation: "worktree"`); one yes may name them all.
- **«0 more can be claimed»:** start nothing. Name the task to start when a place is free, and look whether one of the
  five has already landed (`git fetch`, then `git log origin/main --grep '\bA-21\b'`): its builder releases it, or the owner's yes does.
- **Not ready:** a task that is not `now`, or that `lint` faults, is shaped first (`/auto-roadmap-edit`), never built
  from a thin issue. An open question stops the build: ask the owner, do not guess. An idea is never built from.
- **Not buildable by an agent:** `needs-owner` (real accounts, a second machine, a phone, money, a decision): say
  what the owner must do or decide, prepare the rest, stop.
- A task is the mandate for its own work, nothing beside it; a fix you trip over is its own commit, or a line under
  «Do later» (filed with `/auto-roadmap-add` on the owner's yes).

## 2. Claim it and read it whole
`node tools/roadmap/roadmap.mjs claim <ID>`, from your worktree, whose name it records. It refuses a task that is not
`now`, is blocked, is being built, touches what another is changing, would be the sixth at once, or has a
branch named after it: take that as the answer, never work around it. Only the last has a way on: look at that branch;
if the work is yours or given up, claim with `--seen`; if you cannot tell whose it is, ask the owner. Name your own branch
after the task (`h9-decision-cards`), so others see it. If it says another agent took it at the same moment, pick another.
Then read its issue, the decisions it cites, `docs/spec.md` for what it touches, the READMEs of the packages it touches
(their «Inside» names where code goes), and `.claude/rules/` for those paths.

## 3. Build
- A short plan first (which north-star test it moves and what it does to the owner's screen time, what changes in
  which component, which test proves each criterion); a boundary crossed → `/auto-boundary`; a new component → `/auto-fca`.
- **Each acceptance criterion gets a test that fails without it and names it** (`AC-2` in the test's title, Law 8):
  a unit test for a rule, an e2e test against fake-claude for a journey. A new real Claude Code screen: verbatim
  fixture plus fake-claude (`claude-tui.md`). The task's «Done check» runs green before you call it done.
- Stay inside «Boundaries» and the components the footer says it touches. The shared
  wiring files (`roadmap.md` §2) are always yours to add a line to. Needing another component means the issue is wrong:
  stop and ask to change it (`/auto-roadmap-edit`), because another agent may be building there.
- See it run: `npm run k8s -- env up --seed` (this worktree, edits included; `docs/standards/kubernetes.md`), again after
  each edit. `npm run ci:quick` while working; the Stop hook runs the gates.
- Docs move with it: `docs/spec.md`, the touched READMEs, and the task's issue: `Closes #<number>` in the commit
  body when every criterion holds, and only then (§4 for the rest).
- A blocker you discover goes in your report as the command that records it (`roadmap.mjs link <ID> --blocked-by <ID>`).

## 4. Finish
Commit (one line saying what changes for the owner), `/auto-review` until clean, `bash tools/ci-local.sh` (in the
background: it may wait for its turn), then `/auto-ship` (the lane) or `/auto-release` (the owner's grant). It stays
claimed until it lands, so nobody builds beside it on an old base; a session that gives up releases it.
- **Landed with a criterion open** (it waits for the owner, or for another part): at once, write its «State» (`export` it,
  then `apply` with `number`, `asRead`, `done`, `left`) and `release` it. Left claimed, it holds one of the five places.
  Then `ready` offers it as work anybody can take: if what is left waits for the owner, or for another task, your report
  carries the command that says so (`apply` with the label `needs-owner` and its `owner` text, or `link --blocked-by`).
- **Landed whole:** check that GitHub closed the issue. If it was its epic's last open task (`show B-n`) and the epic's own
  criteria hold, propose closing the epic: `close B-n <file with why> --done`, on the owner's yes.

Report with `/auto-brief`'s shape: what the task
does now, the criteria and the test that holds each, what is left, and what its closing unblocked (`ready`).

**Wrong if:** an issue this skill closed has a criterion with no code or no test naming it, the commit touched work
the task does not name, or a task stayed claimed after it landed or was given up.
