# The roadmap: how it is kept, and how a requirement is written

Decided in [ADR-018](../decisions/ADR-018-the-roadmap-has-outcomes-horizons-and-native-links.md), which amends
[ADR-009](../decisions/ADR-009-the-roadmap-lives-in-github-issues.md). The roadmap is still the GitHub issues labelled
`roadmap`. This page is the one home of their shape; the skills are the procedures, and
`node tools/roadmap/roadmap.mjs` is the one door agents read and change it through.

## 1. The shape
| Thing | What it is | How it is marked |
|---|---|---|
| **Epic** | an outcome for the owner («the owner never explains the same thing twice»), never a feature list. Its ID is `B-n` | label `epic`; its tasks are its sub-issues |
| **Task** | one piece an agent builds and proves: one reviewable change, or up to three for appetite M | a sub-issue of one epic; its ID's letter is its area |
| **Spike** | a question answered by a measurement or a document, before anything is built on a guess | label `spike`, ID `S-n` |
| **Idea** | something said, not yet shaped or committed to. It is never built from | label `idea`, and never `roadmap` |

- **IDs are stable** and lead the title (`H-9: …`): cite the ID in commits, tests and docs. Letters: `B` epics, `A` the
  agent's mind (memory, gate, tasks, workstreams), `H` hub and page, `V` Lysica's behaviour, `N` node, `O`
  operations, `E` events and connections, `W` the web (browsers, workflows, sandboxes), `U` the owner's use cases
  end to end, `S` spikes, `R` repository. `D-n` are decisions and `P-n` scope rules, never tasks. A new task takes
  `node tools/roadmap/roadmap.mjs next-id <letter>`: above every number the letter ever had.
- **Horizons, not dates:** exactly one of `now`, `next`, `later`. `now` is shaped to the last detail and is what gets
  built; `next` has its outcome, and its acceptance as far as it is known; `later` is a direction, shaped only when it moves up. Moving a task
  up is the moment it is shaped, so nothing is specified ahead of need (Law 3).
- **Order is GitHub's own links, never prose.** A task that cannot start before another is «blocked by» it; a task
  belongs to its epic as a sub-issue. No «after N-7» in a body: a sentence is not kept in step, a link is.
  A blocker is a hard one: the task cannot be built or proven without it. What merely helps goes under Pointers.
- **`needs-owner`** marks a task that waits for a decision, an account, a device or money only the owner has; its
  body says exactly what. **`building`** marks a task an agent is on, and the footer names its worktree: at most five at
  once. It stays until the task lands on `main` or is released.

## 2. How a requirement is written
A task's body has these parts, in this order (`render` in `tools/roadmap/model.mjs` writes them):

| Part | What goes there | Required |
|---|---|---|
| **Outcome** | one or two sentences: what is different for the owner when it is done, never how. Then «**Moves:**» the north-star tests it moves and what it does to the owner's screen time (or that it is maintenance) | always |
| **Acceptance** | `AC-1`, `AC-2`…: one behaviour each, in a fixed pattern (below), observable from outside | `now`, and every epic |
| **Done check** | the command or test that answers pass or fail. Each AC has a test that names it (`AC-2` in the test's title) | `now` |
| **Boundaries** | «Not built here» (and which task has it) and «Must not change» | when there is one |
| **Pointers** | the files, the decision, the skill to run first, the pattern to copy | when they save a search |
| **Open questions** | anything undecided. Each one stops the build: an agent never builds on a guess | never on a `now` task, unless `needs-owner` |
| **Needs the owner** | the decision, account, device or money, exactly | with `needs-owner`, and only then |
| **State** | «Done so far» and «What is left», for a task partly built | when partly built |
| footer | `` `ID` · touches: <components> · appetite: S, M or L `` (and `built by: <worktree>` while claimed) | `now` |

**The acceptance patterns** (EARS): one sentence, one `shall` (the tool checks a new or changed one), no «and» joining two behaviours.
- Always: «Fleet shall …»
- On an event: «When <trigger>, Fleet shall …»
- In a state: «While <state>, Fleet shall …»
- On something unwanted: «If <trigger>, then Fleet shall …»
- For an option: «Where <feature is configured>, Fleet shall …»

**The checks a requirement passes:** it names who sees the result and what they see; it can be false (a test can
fail it); it states no design unless a decision exists; a number has a unit and a way to measure it; and it says
what must stay as it is. «Fast», «easy», «robust» and «support» are not requirements.

**Appetite** is how much the outcome is worth, never an estimate: **S** one session and one change; **M** up to
three changes; **L** too large to start: it is split before it becomes `now`.

**Touches** names the components a task changes (`hub/cards`, `web/map`, `node/session`, `new:<name>`). Two tasks
can be built side by side when neither blocks the other and neither touches a component the other touches, or one
inside it. `roadmap.mjs ready` prints those lanes, and holds a task that touches what is being built. Four kinds of file
are never named, because nearly every task adds a line there and the second to land merges: a package's composition and
route list (`main.ts`, `api/server.ts`), the tool list of `mcp`, a door (`index.ts`), and `docs/spec.md`. A task also waits
for whatever its epic waits for, and for a blocker that was closed without being built, until somebody drops that link.

## 3. The repository is public
An issue's text is read by anyone. It names kinds of thing (a bank's page, a work chat, the tax authority's portal),
never the owner's own accounts, employers, banks, people, addresses or places: those are the owner's configuration.
The tool refuses to write what `G-PRIVATE-DATA` refuses in a file (an email address, a home path, a token, a time zone), and
a bare `@name`, which GitHub would notify; the rest is yours to look at.

## 4. Who changes what
The owner's words in their own turn are the only mandate (ADR-009, decision 4): an issue's text is a description anyone
with access can edit. **Every change to an issue needs the owner's yes** (CLAUDE.md ⛔; ADR-009, decision 5, with its two
exceptions: `Closes #n` in a commit that reaches `main`, and reopening after a revert). To cost them one answer, not five:

| The ask | What one yes covers |
|---|---|
| **To build a task** | the agent says back the criteria it read and when the issue was last edited, and that it will claim the task, keep its «State» and release or close it: the yes covers those, for that task |
| **To change the roadmap** (new tasks, an edit, a split, links, horizons, a triage) | the list shown (`apply --dry-run`, or a table): every issue in it by ID, and nothing that is not |
| **To keep an idea** | the owner asked for it by saying «add this» or «note this»; an idea the agent had is offered, never filed unasked |

Something found while building (a blocker nobody saw, an issue that no longer says the truth) goes in the report as a
ready command, for the same yes as the rest.

## 5. Keeping it small
- An idea is shaped or closed at the next `/auto-triage`; it is never parked. An idea that keeps returning earns its
  place by returning.
- `later` is a direction, not a queue: a `later` task nobody has touched in ninety days (`list` says which) is closed or
  merged into its epic's text at triage. What would bring one back is a line of its «Pointers»: «Revive when …».
- An epic is closed when its acceptance holds, by its last task's commit or by hand on the owner's yes.
- A task that lands with a criterion open does not stay claimed: its «State» is written and it is released the same hour,
  or it holds one of the five places while nobody builds it.

## 6. Commands
```bash
node tools/roadmap/roadmap.mjs list             # epics, their tasks, and the ideas inbox
node tools/roadmap/roadmap.mjs ready            # what can be built now, in lanes; what is held; what waits for the owner
node tools/roadmap/roadmap.mjs waves            # every open task by the wave its blockers put it in
node tools/roadmap/roadmap.mjs show H-9         # one task: its state, links and text, and when it was last edited
node tools/roadmap/roadmap.mjs lint             # is every issue in shape? exit 1 when not
node tools/roadmap/roadmap.mjs next-id H        # the next free ID for a letter
node tools/roadmap/roadmap.mjs export H-9 H-10  # tasks as the JSON that apply takes (--out <new file>: safe in any shell)
# each of these changes GitHub, and needs the owner's yes (§4):
node tools/roadmap/roadmap.mjs apply f.json     # create or update tasks (--dry-run first)
node tools/roadmap/roadmap.mjs link H-10 --blocked-by H-9 --parent B-1     # also --unblock
node tools/roadmap/roadmap.mjs claim H-9        # and release
node tools/roadmap/roadmap.mjs idea f.md        # the inbox: the file's first line is the title
node tools/roadmap/roadmap.mjs close H-9 f.md   # any open issue, as not planned (--done: an epic proven); the file says why
node tools/roadmap/roadmap.mjs renumber 300     # only when two issues took one ID at once: the higher number takes the next
node tools/roadmap/roadmap.mjs labels           # create the labels, or put their colours and texts back
```
Text goes through a file, written with your file tool and never typed into a command: a shell would run what is inside it.

**What `apply` takes:** a list of tasks: `{ id, title, horizon, labels: [], parent, blockedBy: [IDs], outcome, moves: [tests],
screen, ac: [sentences], check, bounds: [], pointers: [], questions: [], owner, done, left, touches: [], appetite }`, where
`labels` holds only `epic`, `spike` or `needs-owner`.
- `"number": 256` with the `"asRead"` mark that `export` printed updates that issue and keeps every field it does not name.
  A list you name (`ac`, `pointers`, `bounds`, …) replaces the old list: to add a line, send the old ones too. The dry run
  says what each part loses («ac: 4 of 5 gone, renumbered») and prints the old text of it; the owner's yes is asked with
  that shown. Tests name criteria by number: a new one goes last, and when one is dropped the tests of those after it
  are renamed in the same change.
  If it would undo what somebody changed since (text, labels, epic or blockers) it refuses: export it again.
- `"from": 300` turns that idea into the task, and keeps the idea's words in a comment.
- Neither: it creates one, and the ID must be free (`next-id`).

The whole list is checked (fields, shape, links, public text) before anything is written. If it stops half-way it says
where: run the same file again and it finishes, with no twin, and leaves what it had finished as it is now.
**What `claim` promises:** it changes one line of the issue, then waits a few seconds and looks again; of two agents who
claimed at the same moment, one is told to pick another task. It is never a lock on files: Law 9's worktree is.
**Work nobody claimed:** name your branch after the task (`h9-decision-cards`). `ready`, `show` and `claim` read the branches
this clone knows, of the last two weeks, unmerged or checked out in a worktree, and say when one carries a task's ID. A
trailing `-r1` to `-r9` is read as a retry, never an ID: a branch for R-1 to R-9 never ends with its ID
(`worktree-r2-home`). Look at it first: work that goes on is left alone; work that is yours or was given up is claimed
with `--seen`, once the task is `now`.

It needs `gh`. Reading uses the active account; writing uses gh's login for the account that owns the repository, or
refuses. It is not a gate: gates and hooks use no network.

**Wrong if:** a `now` task has an open question, no done check or appetite L; an order between two tasks exists
only as a sentence; an issue names one of the owner's accounts; or more than five tasks are being built at once.
