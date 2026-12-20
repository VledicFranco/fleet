# Building fast with no loss of quality: how agents run a large goal

Run several independent tasks at once, one builder each, and start with the tasks that unblock the most others.
Spend the effort before the code (what must hold when something fails, shared types already on `main`) and after it
(one strong fresh reviewer, then only the fix), because the review loop and finished work left waiting cost more time
here than writing code. Keep the computer free: run single test files while working and the full local CI once the
review is clean, then land the same day.

In two minutes: that, the bold lines, the first table and the learnings. This page adds no rule and gives no grant:
where the ⛔ list, a scope rule, a Law or a skill says otherwise, that wins. Evidence is marked **here** (measured in
this repository), **study** (a controlled study or benchmark), **vendor** (from someone who sells it) or **one team**;
weak evidence says so.

## The method
1. **Build the critical path first.** A task that blocks others delays them all. Count what each open `roadmap` issue
   holds up (GitHub's blocked-by links) and propose the largest first; which one starts is the owner's (`/auto-roadmap`).
   - Evidence, here: on 2026-12-20, 58 of 108 open tasks were blocked, 38 of them behind just two: E-1 (the event door)
     and A-14 (domains).
   - Wrong if: a task that unblocks nothing starts while a free one that holds up three or more waits.

2. **Run several tasks at once, with one builder per task.** Several builders on one task collide and wait for each
   other. Start with three or four tasks (a judgement, not a measurement) and add one only while finished branches do
   not queue. Split a task only when it is long, its parts sit in different components and their shared types are on
   `main`; never for a bounded fix.
   - Evidence, study of 2,124 runs: with sub-agents, Claude Code solved 59% of ordinary fixes against 83% alone, in 27.8
     minutes against 17.5. On the longest tasks they helped: 21.4% against 7.1%
     ([2610.10263](https://arxiv.org/html/2610.10263v1)). Another study: 1 to 5 points more, for 2.6 to 3.8 times the
     cost ([2611.33893](https://arxiv.org/html/2611.33893v1)).
   - Wrong if: over ten tasks, split ones land in under half the time of similar whole ones with no more medium findings.

3. **Settle who touches what, and land the shared types first.** Before starting, list what every open branch changes
   (`git diff --name-only origin/main...<branch>`). If it overlaps your task, take another one, or wait and build on
   top. An agreed interface is code on `main` with a test, not prose: first the types, then the side that produces, then
   the side that consumes (`/auto-boundary`).
   - Evidence, study, weak (one author, small): given scope, exact contract and merge order, 15 of 15 runs integrated
     cleanly; with a vague warning or nothing, 0 of 15 ([2610.07261](https://arxiv.org/html/2610.07261v1)). Here, 11 of
     30 merges needed a resolution by hand.
   - Wrong if: the next 30 merges need as many (`git show --remerge-diff <merge>` prints what was resolved).

4. **Write what "done" means before the code, failures included.** One page: the behaviours, what must always hold,
   what is out of scope, and a test name for each failure that applies: hub restart, release or standby, link lost in
   mid-call, a call never answered, two at once, an older node, rollback, phone reloaded, Windows. For the protocol,
   lifecycle, releases, accounts or money, a fresh agent first reads the page and answers one question: which condition
   is missing?
   - Evidence, study: on issues with details removed, 54.8% were solved; 69.4% when a separate agent looked for the gaps;
     70.8% with the full text ([2603.26233](https://arxiv.org/html/2603.26233)). Here, V-4 needed seven reviews in 2 h
     38 min, mostly for conditions like these (61d1139d to 83f8d236). That the page saves reviews is our inference.
   - Wrong if: the next ten such tasks still need a median of four reviews or more.

5. **Give the builder facts, not advice.** Agents copy the code beside the change and follow concrete rules. The brief:
   the issue's own text, the files it owns and must not touch, the interface, the closest good example in the same
   folder, and the command that proves it is done. Where the nearby code is the wrong model, write that down.
   - Evidence, study: an example in the local files was followed 96% of the time, one in sibling files 4%. Where the task
     and the old code disagreed, a written rule won 59 of 60 times, a code example 38
     ([2610.38244](https://arxiv.org/abs/2610.38244)).
   - Wrong if: a review finds a broken pattern that the brief had named.

6. **Build at medium effort; review at high.** Go to high for concurrency, the protocol and lifecycle too. Never
   review at low.
   - Evidence, vendor: Opus 5.5 solved 92.8% of coding tasks at medium and 95.3% at high; at finding defects it scored 34
     points lower at low than at medium
     ([Anthropic](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence)).
   - Wrong if: over ten similar tasks each, medium builds need more reviews than high ones.

7. **Ration the full test run.** While working: the gates, typecheck and the one test file you touch
   ([`local-ci.md`](local-ci.md)). Start a full run only when fewer than two are running
   (`docker ps --filter label=fleet-ci` names each run) and no other project's containers are busy
   (`docker stats --no-stream`).
   - Evidence, here: a full run takes a median 107 s alone. The one pair that ran almost wholly together took 155 and
     158 s, against 214 for one after the other (weak: one pair, and one of the two was red); three at once is
     unmeasured. 6 of 13 red container runs had red gates, which take 2 s to check first. One team: a 5.5-minute suite
     took 8 beside another, and 72 of 203 runs hit a time limit
     ([shipmill](https://github.com/shipmill/shipmill/issues/657)).
   - Wrong if: a full run is red only on the gates, or two at once take over 214 s or fail more often than one alone.

8. **Read your own diff cold, then get one strong fresh reviewer** (`/auto-review`). Give it the issue's text and the
   change, never your opinion that it works, and ask for everything it finds, not the first few.
   - Evidence, study, weak (seven tasks): 44% of changes were ready to merge with a separate reviewer, 31% with
     self-review ([2612.02506](https://arxiv.org/html/2612.02506)). Study: one reviewer asked for everything found 71.3% of
     the bugs for $1.36; five pooled found 70.4% for $8.07 ([2610.13668](https://arxiv.org/html/2610.13668)). On Opus 5
     that wording changed almost nothing.
   - Wrong if: in 20 changes, a second independent review adds a high finding more than twice.

9. **Make the review loop end.** The first review reads the whole change. Later ones have the last fix as their subject
   and the rest as context, and ask: what did this fix add that can loop, get stuck or run twice? "Ready" ends it: drop
   the low findings or make them a small change of their own. If the third review still finds a medium or worse in the
   same component, stop patching: a fresh agent redesigns it with every finding as a test. For auth, arbitration,
   credentials, process handling, persistence and releases, every review reads the whole change.
   - Evidence, here: in ten branches, half the lines changed during reviews had been written by an earlier review fix.
     Fixing three low findings after a "ready" began a chain of eight commits with two high findings (77d8c208 to
     a8fbad81). One team: after a cap of three rounds, fix-only later reviews and other changes, those needing five or
     more rounds fell from 8.9% to 1.5% ([Anthropic](https://claude.dev/blog/solving-code-review-at-anthropic/)).
   - Wrong if: in 20 changes, two bugs reach `main` that one more full review would have shown.

10. **Run the full CI once, after the review is clean, and land the same day.** A fix makes a new tree and needs a new
    run (Law 7), and 87% of first reviews here led to a fix, so a run beside them is usually wasted. Agree the order of
    pushes with the other sessions by message first: each landing makes the next one rebase and run again. Where the
    push needs the owner's grant, ask the same day (`/auto-release`).
    - Evidence, here: of 339 hours from first commit to `main`, 110 lay after the last commit. The two-file fix a756d453
      has been green since 2026-12-19 with no open pull request, and `main` still has the bug.
    - Wrong if: a branch with a green verdict is over a day old and is not waiting for the owner.

11. **Judge this page on many tasks, and write down what you learn.** Two runs of one identical set-up differ by about 7
    points ([2611.33893](https://arxiv.org/html/2611.33893v1)), so one good night proves nothing.
    - Wrong if: a step changes on the strength of fewer than ten tasks.

## What we measured here
2026-12-10 to 2026-12-20. Rows marked * were counted by hand from commit messages and dates.

| What | Result |
|---|---|
| First commit to `main`, 28 pieces of work * | median 1.7 h; the slowest quarter 20 h or more |
| Where those 339 hours went * | 52% in pauses of over an hour (nights included), 32% after the last commit, 16% in active work |
| Reviews per branch, 23 branches * | median 4; the longest 32, on rules for agents |
| Reviews that found a medium or worse * | first 87%, second 67%, 11th to 20th 44% |
| Critical and high findings already found * | 47% after one review, 74% after two, 91% after ten |
| Full local CI in containers | median 107 s alone (23 runs), 132 s when another run overlapped, mostly in part (14 runs); 13 of the 37 red |
| What sets that time | the longest browser lane, about 1.6 times the average lane |
| Merges resolved by hand | 11 of 30; `docs/decisions/README.md` in 6, `CLAUDE.md` in 4 |
| Bugs that reached `main` * | at least 12, 4 of them only on Windows; none found by GitHub's CI after the push |

## What the evidence says not to do
- **Panels of reviewers.** Three to five times the cost for no more than a better prompt gives; a reviewer with
  sub-agents found fewer bugs, 61.9% against 65.6% ([2610.13668](https://arxiv.org/html/2610.13668)).
- **A merge queue or batches, for now.** A queue vendor's own replay says to stop batching above about 3% broken
  ([Mulchie](https://mulchie.com/articles/merge-queue-batching-when-it-pays)); 35% of container runs here were red.
  Look again if three finished branches are usually waiting.
- **Looser gates for speed.** [Cursor](https://cursor.com/blog/self-driving-codebases) accepts a steady error rate and
  [OpenAI](https://openai.com/index/harness-engineering/) blocks few merges. Here `main` is what the owner runs, and the
  gate costs two minutes.
- **A warning in mid-task instead of a plan.** It worked in 0 of 15 runs (step 3).
- **More general advice in instruction files.** It did not raise success and cost over 20% more
  ([2602.11988](https://arxiv.org/abs/2602.11988)). Write what the code cannot show.
- **Setting a "flaky" test aside.** The [e2e rule](../../.claude/rules/e2e.md) holds for every test: one failure blamed on
  load was a real crash of the hub (f4aef278).

## Learnings
One row per entry, newest last: the date, what happened, what changes. A run adds its rows once, in its last commit, so
parallel branches do not collide here.

| Date | What happened | What changes |
|---|---|---|
| 2026-12-20 | Overlapping full CI runs, ours and another project's, held the processor at 100%; it was the limit, not the number of agents | Ration full runs; agents run single test files (step 7) |
| 2026-12-20 | Reading the blocked-by links first showed two tasks, the event door and domains, that unlock most others | Build the critical path before the broad front (step 1) |
| 2026-12-20 | The author's cold read of the diff found a wrong trust label on remembered text that every test had passed | Read your own diff before the independent review (step 8) |
| 2026-12-20 | A new end-to-end test in the middle of a serial file left state behind and broke the next one | Put tests that change state last in the file |
| 2026-12-20 | Two sessions agreed the order of their pushes by message, which avoided a second full validation | Agree the order before anyone pushes (step 10) |

## Not checked:
- The rows marked *, and the shares steps 9 and 10 quote from the same pass, were counted once, by one agent. The CI
  records, the merges, the blocked-by links and the commits named here were read again for this page.
- The first, third, fourth and fifth learnings are the lead's report. CI's records do not store the computer's load, and
  on their own they show overlapping runs a quarter to a half slower, not a processor held at 100%.
- The studies were read through a page summariser, not repeated. Most test Python fixes or small new programs; none
  tests a mature TypeScript repository with one owner.
- The method has not been tried as a whole. The number of parallel tasks, the failure list of step 4 and the redesign
  after a third review are judgements.
- Not recorded, so not known: tokens and minutes per review, and how many findings were false.
