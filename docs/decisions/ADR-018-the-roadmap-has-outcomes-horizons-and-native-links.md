# ADR-018 · The roadmap has outcomes, horizons and GitHub's own links, and one tool to keep it

- **Status:** Accepted (2026-12-20, by the owner, «research the SOTA of keeping a roadmap and writing requirements.
  Then make skills to CRUD the roadmap in the right way […] rewriting the current roadmap in github issues, labeling,
  setting the right rules of development with the roadmap in CLAUDE.md»). The shape below is the agent's proposal.
- **Date:** 2026-12-20
- **Decided by:** the owner (the request); the shape by the agent that built it.
- **Amends:** [ADR-009](ADR-009-the-roadmap-lives-in-github-issues.md), decisions 1 and 3. Its decisions 2, 4, 5 and 6 stand.

## Context
- On 2026-12-20 the roadmap was 28 open issues with one label and free text. Order lived in sentences («Needs B-1»,
  «builds on O-2»), no issue said how it would be proven, and nothing told two agents whether they could build at once.
- The owner's list of what Fleet should do for their life added about eighty more pieces, most depending on others.
- What practitioners converge on (read 2026-12-20): horizons instead of dates, with only the nearest one fully
  specified ([Now/Next/Later](https://www.prodpad.com/blog/invented-now-next-later-roadmap/)); outcomes over features
  ([GIST](https://itamargilad.com/gist-framework/)); ideas kept apart from committed work, and no warehouse
  ([Shape Up](https://basecamp.com/shapeup/2.1-chapter-07), [Linear's triage](https://linear.app/docs/triage));
  appetite instead of estimates; a limit on work in progress ([the Kanban Guide](https://kanbanguides.org/the-kanban-guide/)).
- For requirements: [EARS](https://alistairmavin.com/ears/) removes ambiguity with five sentence patterns and no
  tooling; an agent needs a problem, complete acceptance criteria and pointers
  ([GitHub](https://docs.github.com/en/copilot/tutorials/coding-agent/get-the-best-results)), and «something it can
  run that comes back pass or fail» ([Claude Code](https://code.claude.com/docs/en/best-practices)). Underspecified
  issues roughly halved agents' success in one measurement ([arXiv 2604.14624](https://arxiv.org/html/2604.14624)),
  and agents rarely ask when something is missing ([arXiv 2502.13069](https://arxiv.org/html/2502.13069v3)).
  Full spec-driven toolkits were judged too heavy for small work
  ([Böckeler](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)).
- GitHub has sub-issues and «blocked by» links on a user-owned repository: both answered on this one
  (`gh api repos/<owner>/<repo>/issues/<n>/sub_issues`, `…/dependencies/blocked_by`, tried 2026-12-20). The `gh`
  installed here (2.85.0) has no flags for them, so they are reached through `gh api`.
- Task trackers made for agents put the same fields on a task: a stable ID, dependencies, a claim, acceptance, the
  files touched ([beads](https://github.com/steveyegge/beads),
  [spec-kit's tasks](https://github.com/github/spec-kit/blob/main/templates/tasks-template.md)).

## Decision
1. **Two levels.** An epic (`B-n`, label `epic`) is an outcome for the owner; a task is a sub-issue of one epic.
   The vision's build order B-1 to B-8 are epics; B-9 onward are added the same way. *(Amends ADR-009, decision 1.)*
2. **One horizon per issue:** `now`, `next` or `later`. Only `now` is fully specified, and only `now` is built.
3. **Order is GitHub's links.** «Blocked by» for what must come first, sub-issue for what belongs to what. Never prose.
4. **A requirement has a fixed shape:** outcome and the north-star tests it moves, acceptance criteria `AC-n` in EARS
   patterns, one done check, boundaries, pointers, open questions that stop the build, state, and a footer with the
   components it touches and its appetite. The full rules are [`docs/standards/roadmap.md`](../standards/roadmap.md).
5. **Ideas are not the roadmap.** Label `idea`: captured as said, shaped or closed at the next triage.
6. **New letters:** `E` events and connections, `W` the web, `U` the owner's use cases; `A-n` of the removed RFC 002
   continue at A-12. A new ID comes from the tool. *(Extends ADR-009, decision 3.)*
7. **Parallel work is computed:** two tasks run side by side when neither blocks the other and they touch no common
   component. `building` marks a claimed task; at most five at once.
8. **One tool, `tools/roadmap/roadmap.mjs`,** reads, checks and changes the roadmap, so the shape is checked by
   code and the links are made the same way every time. A change is checked whole before its first write, undoes
   nobody's edit (an update names the state it was made from, links included), and can be run again when it stops half-way. It is not a
   gate: gates use no network.
9. **Who may change an issue stays as ADR-009, decision 5, says:** each change needs the owner's yes. What is new is how
   few questions that takes: the ask to build a task names its claim, its release and its «State», and an ask may list
   several issues by ID; the yes covers what was listed and nothing else. So `/auto-triage` asks once for its whole table,
   where it asked item by item. What an agent says back before it builds is the
   acceptance criteria and what is left, with the issue's last edit. *(Extends ADR-009, decision 4.)*
10. **Writes are made as the account that owns the repository,** with the login `gh` already holds for it, whichever
    account is active: an issue another account opened is data (ADR-009, decision 4). Without that login the tool
    writes nothing. The token goes to `gh` in its environment and is never printed or stored.
11. **An issue names no account, employer, bank, person or place of the owner's.** Kinds only: the repository is public.

## Alternatives rejected
- **A GitHub Projects board for horizons and status:** a second place to keep in step for one owner (ADR-009 said the
  same). Labels are read by `gh` with no extra scope.
- **Issue types and issue statuses:** types reached user-owned repositories only weeks ago and statuses are in
  preview; labels do the same today. Revisit when both are settled.
- **A roadmap file or a task tracker in the repository (beads, a tasks file):** the owner moved the roadmap out of a
  file on 2026-12-17; a second store would drift from the issues.
- **A spec folder per feature (requirements, design, tasks files):** three documents to review for one change; the
  issue carries the requirement, an ADR the decision, the tests the proof.
- **Scoring (RICE, WSJF):** reach is always one, and the scores would be invented. Horizons and the count of tasks a
  task unblocks say what the scores would.
- **Letting agents file ideas, claim tasks and fix links unasked:** drafted, and taken out in review: the owner had not
  asked for it, and CLAUDE.md ⛔ keeps issues theirs.
- **Every idea as a full task now:** `later` stays thin on purpose; specifying it today would be building ahead of need.

## Consequences
- On 2026-12-20 the 28 open issues were rewritten in the new shape, and the owner's list became epics B-9 to B-15 and
  their tasks: 108 open issues, `lint` green. The A-n tasks ADR-007 listed as «not yet issues» are issues now.
- Claiming a task is one more thing the owner says yes to; it is named in the ask to build, so it adds no question.
- The shape is checked only when someone runs `roadmap.mjs lint`: an issue edited by hand on GitHub can drift until
  the next triage. `apply` refuses to write over an issue whose shape it would lose; a claim changes one line and keeps the
  rest. GitHub has no conditional write for issues, so an edit made in the same second as the tool's can still be lost;
  the issue's history on GitHub keeps it.
- `ready` and `lint` need the network and a `gh` login; the session-start hook still only says where the roadmap is.
- A task whose blocker is wrong waits for nothing or for too much: links are facts to keep true, like code.

**Wrong if:** after a month the owner still decides by hand which task can run beside which; or tasks reach `main`
whose acceptance criteria have no test naming them; or `roadmap.mjs lint` is red and nobody noticed.
