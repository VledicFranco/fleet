---
name: auto-roadmap-add
description: >
  Put something new on Fleet's roadmap the right way: capture what the owner said as an idea at once, or shape it
  into a task (outcome, acceptance criteria, done check, boundaries, links to its epic and its blockers) and file it
  on the owner's yes. Use it when the owner says "add this to the roadmap", "I want Fleet to…", "new idea", hands
  over a list of wishes, or when work uncovers a follow-up worth keeping. Trigger: "/auto-roadmap-add [what]".
argument-hint: "[what the owner wants, in their words]"
---

# auto-roadmap-add · from something said to a task an agent can build

The shape and the rules: [`roadmap.md`](../../../docs/standards/roadmap.md) (§2 how a requirement is written, §3 the
repository is public, §4 who changes what).

## 1. Capture or shape?
- **The owner said «add this» or «note this», and it is not clear what «done» would be:** capture.
  `node tools/roadmap/roadmap.mjs idea <file>`: the first line is the idea in their words, the rest why they want it (in
  kinds: the repository is public). Their words are the yes; say you filed it. An idea is never built from.
- **They mentioned it in passing:** offer to keep it, in one line of your reply. Never file it unasked.
- **The owner asked for it on the roadmap, or it came out of triage:** shape it (below).
- **You found it yourself while building:** it goes under «Do later» in your report, and is filed on the owner's yes.

## 2. Shape
1. **Look first:** `node tools/roadmap/roadmap.mjs list`. If a task or an epic already holds it, this is an edit
   (`/auto-roadmap-edit`), not a new issue. Two issues for one thing is the failure this step prevents.
2. **The outcome, before any solution:** what is different for the owner when it is done, which north-star tests it
   moves (`docs/vision.md`) and what it does to their screen time. If you can only describe a mechanism, ask what it
   is for; if it moves no test and protects nothing, say so and stop.
3. **Its epic:** the `B-n` whose outcome it serves. None fits and it is an outcome of its own: propose a new epic.
4. **Size:** a task is one reviewable change (appetite S) or up to three (M). Larger: split along what the owner
   could use by itself (a thin slice end to end first, then what widens it), never by layer.
5. **Unknowns:** something nobody knows yet (does the phone allow it, how fast, which library) is a spike that blocks
   the task, never a guess inside it. Something only the owner can say is an «Open question» and `needs-owner`.
6. **Acceptance:** `AC-n`, one behaviour each, in the patterns of `roadmap.md` §2. Include what happens when it goes
   wrong («If …, then …») and what must stay as it is. Then the done check: the command or test that says pass or fail.
7. **Blockers:** only what it cannot be built or proven without. Run `show` on each to confirm it is open and real.
8. **Horizon:** `later` unless the owner said otherwise; `now` only when it passes every `now` check in `roadmap.md` §2.
9. **Public text:** kinds, never the owner's own accounts, employers, banks, people or places.

## 3. File it
Write the tasks as a JSON file in the scratchpad (the fields are in `roadmap.md` §6; the ID from `roadmap.mjs next-id
<letter>`, counting up from it when the file has several of one letter; `"from": <number>` when an idea becomes the task, so no twin is left behind), then:
```bash
node tools/roadmap/roadmap.mjs apply <file> --dry-run   # show this to the owner: titles, epics, blockers
node tools/roadmap/roadmap.mjs apply <file>             # on their yes: one yes covers the list shown
node tools/roadmap/roadmap.mjs lint                     # must be green before you report
```
Report: what was filed, under which epic, what it waits for, and what can now run beside what.

**Wrong if:** a task this skill filed has an order that lives only in a sentence, an acceptance criterion no test
could fail, or a twin already on the roadmap.
