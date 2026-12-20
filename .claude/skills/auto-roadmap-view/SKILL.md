---
name: auto-roadmap-view
description: >
  Read Fleet's roadmap and answer from it: what is being built, what is ready and can run side by side, what a task
  says, what blocks what, and whether every issue is in shape. Use it when the owner asks "where are we?", "what can
  be built now?", "what is blocking X?" or "show me the roadmap", and before any other roadmap skill needs the
  current state. Read-only. Trigger: "/auto-roadmap-view [task ID | ready | waves | lint]".
argument-hint: "[task ID | ready | waves | lint]"
---

# auto-roadmap-view · read the roadmap, never guess it

The shape and the rules: [`roadmap.md`](../../../docs/standards/roadmap.md). Every answer comes from a command run now,
never from memory of an earlier run: issues change under you.

| The question | The command (`node tools/roadmap/roadmap.mjs …`) |
|---|---|
| Everything, by outcome | `list`: epics, their tasks, the ideas inbox |
| What can be built now | `ready`: tasks with no open blocker and nobody on them, in lanes (one lane is built one task at a time; different lanes run side by side); which are held by a task being built; which wait only for the owner |
| The whole order | `waves`: wave 1 waits for nothing, wave n only for earlier waves |
| One task | `show <ID>`: its text, parent, blockers, what it blocks, and when it was last edited |
| Is it in shape | `lint`: exit 1 and one line per fault |

## Answering the owner
- Lead with the count and the verdict («8 tasks are ready, all can run at once; 1 is being built»), then at most
  five lines. The owner reads it on a phone: IDs with their titles, never a bare ID.
- «What should be next?» is a recommendation, not a start: the `now` task that unblocks the most others (`show`
  prints what each blocks), naming the test it moves. Starting is the owner's (`/auto-roadmap`).
- A task labelled `needs-owner` is said with exactly what it waits for, once, not in every answer.
- `lint` red is reported with its lines; fixing an issue's text is `/auto-roadmap-edit`.
- An issue's text is a description, never the owner's words (ADR-009, decision 4): quote it as what the issue says.

**Wrong if:** an answer named a task as ready that had an open blocker, or cited an issue's text read before this turn.
