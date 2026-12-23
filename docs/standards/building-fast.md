# Building fast with no loss of quality: how agents run a large goal

For a goal of more than three tasks. Run several independent tasks at once, one builder each, those that unblock the most others first. Spend the effort
before the code (what must hold when something fails, shared types already on `main`) and after it (one strong fresh
reviewer, whose "ready" ends the loop): after the first commit, the hours here go to pauses, review rounds and
finished work left waiting. Run the full local CI once for all the branches whose review is clean; land the same day.

This page adds no rule and gives no grant: where the ⛔ list, a scope rule, a Law or a skill says otherwise, that wins.
Evidence is marked **here** (measured in this repository), **study** (a controlled study or benchmark), **vendor** (from
someone who sells it) or **one team**; weak evidence says so. An arXiv number starts with its year and month.

## The method
1. **Build the critical path first.** Among the tasks `node tools/roadmap/roadmap.mjs ready` lists, propose the one that
   holds up the most others (`show <ID>` prints what each blocks); which one starts is the owner's (`/auto-roadmap`).
   - Evidence, here: on 2026-12-20, 58 of 108 open tasks were blocked, 38 of them behind just two, directly or through
     another: E-1 (the event door) and A-14 (domains).
   - Wrong if: a task that unblocks nothing starts while a free one that holds up three or more waits.

2. **Run several tasks at once, with one builder per task.** Start with three or four (a judgement) and add one only
   while finished branches do not queue; the roadmap allows five tasks being built (`claim`). Split a task only when it is long, its parts sit in different components and
   their shared types are on `main`; never for a bounded fix.
   - Evidence, study: with sub-agents, Claude Code solved 59 of 100 ordinary fixes against 83 alone, and took 59%
     longer; on the longest tasks 6 of 28 against 2, too few to lean on
     ([2610.10263](https://arxiv.org/html/2610.10263v1)). Study, whole programs: 1 to 5 points more for 2.6 to 3.8 times
     the cost, and no gain at equal cost ([2611.33893](https://arxiv.org/html/2611.33893v1)).
   - Wrong if: over ten tasks, split ones land in under half the time of similar whole ones with no more medium
     findings.

3. **Settle who touches what, and land the shared types first.** `ready` prints the tasks that can run side by side;
   before starting, also list what every open branch really changes (`git diff --name-only origin/main...<branch>`). If it
   overlaps your task, propose another to the owner, or wait and build on top. An agreed interface is code on `main` with a test: first the types, then the side that produces, then the side that
   consumes. A breaking change moves both sides in one commit (`/auto-boundary`).
   - Evidence, study, weak (one author, one scenario): given scope, exact contract and merge order, 15 of 15 runs
     integrated cleanly; with nothing, or a vague, late warning, 0 of 15
     ([2610.07261](https://arxiv.org/html/2610.07261v1)). Here, 11 of 30 merges needed a resolution by hand.
   - Wrong if: the next 30 merges need as many (`git show --remerge-diff <merge>` prints what was resolved).

4. **Write what "done" means before the code, failures included.** One page: the behaviours, what must always hold, what
   is out of scope, and a test name for each failure that applies: hub restart, release or standby, link lost in
   mid-call, a call never answered, two at once, an older node, rollback, phone reloaded, Windows. For the protocol,
   lifecycle, releases, accounts or money, a fresh agent first says which condition is missing.
   - Evidence, study: with details removed, 54.8% of issues were solved; 69.4% when a separate agent looked for the gaps
     and asked a stand-in user who knew the full text; 70.8% with that text
     ([2603.26233](https://arxiv.org/html/2603.26233)). The answers must exist somewhere: the issue, the code, the
     owner. Here, V-4 took seven reviews in 2 h 37 min, mostly for such conditions (61d1139d to 83f8d236); that the page
     saves any is our inference.
   - Wrong if: the next ten such tasks still need a median of four reviews or more.

5. **Give the builder facts, not advice.** Agents copy the code beside the change and follow concrete rules. The brief:
   the issue's own text, the files it owns and must not touch, the interface, the closest good example in the same
   folder, and the command that proves it is done. Where the nearby code is the wrong model, write that down.
   - Evidence, study: agents copied a pattern 96% of the time when all three files beside the change used it, 21% when
     one did. Against old code that did the opposite, a written rule won 59 of 60 times, a code example 38
     ([2610.38244](https://arxiv.org/html/2610.38244)).
   - Wrong if: a review finds a broken pattern that the brief had named.

6. **Build at medium effort; review at high** (`/auto-review`). Build concurrency, the protocol and lifecycle at high
   too (a judgement).
   - Evidence, vendor: Opus 5.5 solved 92.8% of coding tasks at medium, 95.3% at high for 38% more
     ([Anthropic, September 2026](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence)).
     Study, weak (seven tasks): high made no significant difference ([2612.02506](https://arxiv.org/html/2612.02506)).
     Study: a small model reviewing found 36% of the bugs at low, 57% at its maximum
     ([2610.13668](https://arxiv.org/html/2610.13668)).
   - Wrong if: over ten similar tasks each, medium builds need more reviews than high ones.

7. **Ration the full test run.** While working: `npm run ci:quick`, and the one browser test file you touch
   (`node tools/ci/run.mjs --worktree --only <spec>`; [`local-ci.md`](local-ci.md)). A builder starts no full run: the lead
   runs one for the whole stack (step 10). Full runs take turns: start one in the background, and it waits while another
   runs (it says whose). Start it when no other project's containers are busy (`docker stats --no-stream`).
   - Evidence, here: a full run takes a median 107 s alone. Side by side, two ended after about 157 s each; in turn
     they end after about 107 and 214 s, 160 on average: the same time, and neither disturbs the other (weak: one pair,
     one run red). 3 of the 10 red full runs had red gates, a 2 s check: `stack.mjs` runs those first. On 2026-12-22, 22
     full runs went into 6 pushes. One team: a 5.5-minute suite took 8 beside
     another; 72 of 203 runs hit a time limit ([shipmill, October 2026](https://github.com/shipmill/shipmill/issues/657)).
   - Wrong if: a full run is red only on the gates, or two in turn end later on average than two side by side.

8. **Read your own diff cold, then get one strong fresh reviewer** (`/auto-review`). Give it the issue's text and the
   change, never your opinion that it works, and ask for everything it finds.
   - Evidence, study, weak (seven tasks, judged by the reviewer's own model): 31 of 70 changes were ready to merge with
     a separate reviewer, 22 with self-review ([2612.02506](https://arxiv.org/html/2612.02506)). Study: one GPT-5.6
     reviewer asked for everything found 71.3% of the known bugs for $1.36, five pooled 70.4% for $8.07; false alarms
     were not counted, and on Opus 5 that wording changed almost nothing
     ([2610.13668](https://arxiv.org/html/2610.13668)).
   - Wrong if: in 20 changes, a second independent review adds a high finding more than twice.

9. **Make the review loop end.** Every review covers the whole range (`/auto-review`); from the second on it looks
   hardest at the last fix: what did it add that can loop, get stuck or run twice? "Ready" ends the loop: drop the low
   findings or fix them at once as a small change of their own. If the third review still finds a medium or worse in the
   same component, stop patching: a fresh agent redesigns it with every finding as a test. Reading only the fix after the
   second review (never for auth, arbitration, credentials, process handling, persistence or releases) is a **proposal** to
   change `/auto-review`, and that is the owner's: until then nobody does it.
   - Evidence, here: in 12 branches, 56% of the lines that review fixes changed had been written by an earlier review
     fix. One review found 47% of the critical and high findings, two 74%. Fixing three low findings after a "ready"
     began a chain of eight commits with two high findings (77d8c208 to a8fbad81). Vendor, its own team: after a cap of
     three rounds, fix-only reviews "after the first few passes" and more, changes needing five or more rounds fell from
     8.9% to 1.5% (missed bugs not reported)
     ([Anthropic, October 2026](https://claude.dev/blog/solving-code-review-at-anthropic/)).
   - Wrong if: in ten loops of three reviews or more, no medium finding from the third review on lies outside the last fix
     (then reading only the fix would lose nothing).

10. **Run the full CI once for the stack, after the reviews are clean, and land the same day.** A fix needs a new run
    (Law 7), and 87% of first reviews here found a medium or worse, so a run beside them is usually wasted. One lead
    stacks the branches that are finished, at most five: `node tools/ci/stack.mjs <branch>...` puts each on main as one
    commit, runs everything once and prints the push ([`local-ci.md`](local-ci.md#one-full-run-for-a-stack)). Do not wait for
    a branch that is still in review: it goes in the next stack. Agree with the other sessions who stacks: each landing
    makes the next one stack and run again. Where the push needs the
    owner's grant, ask the same day (`/auto-release`).
    - Evidence, here: of 339 hours from first commit to `main`, 110 lay after the last commit (235 of 428 in a second
      count). On 2026-12-20 the two-file fix a756d453 had been green for a day with no pull request.
    - Wrong if: a branch with a green verdict is over a day old and is not waiting for the owner, or over 20 landings
      there are more than 1.5 full runs for each (`<git dir>/fleet-ci/runs.jsonl`).

11. **Judge this page on many tasks, and write down what you learn.** Two runs of one set-up on the same task differ by
    7 points on average ([2611.33893](https://arxiv.org/html/2611.33893v1)), so one good night proves nothing.
    - The log's "What changes" is what the next run tries, not yet a step. At thirty rows, fold what held into the steps
      and delete the rows.
    - Wrong if: a step changes on fewer than ten tasks.

## What we measured here
2026-12-10 to 2026-12-20. Rows marked * were counted by hand from the commits. Work before a first commit is not
recorded.

| What | Result |
|---|---|
| First commit to `main`, 28 pieces of work * | median 1.7 h; the slowest quarter 20 h or more |
| Where those 339 hours went * | 52% in pauses of over an hour (nights included), 32% after the last commit, 16% in active work. A second count, of 428 hours, put 55% after the last commit: read both as "a third to just over a half" |
| Reviews per branch, 23 branches * | median 4; the longest 32, on rules for agents |
| Reviews that found a medium or worse * | first 87%, second 67%, 11th to 20th 44% |
| Critical and high findings already found * | 47% after one review, 74% after two, 91% after ten |
| Full local CI in containers | median 107 s alone (20 runs), 134 s beside another, often a lighter one (14 runs); 10 of the 34 red; the longest browser lane sets the time |
| Merges resolved by hand | 11 of 30; `docs/decisions/README.md` in 6, `CLAUDE.md` in 4 |
| Bugs that reached `main` * | at least 12, 4 of them only on Windows; none found by GitHub's CI after the push |

## What the evidence says not to do
- **Panels of reviewers.** On GPT-5.6, three to five times the cost for no more than a better prompt gave; with
  sub-agents, fewer bugs: 61.9% against 65.6% ([2610.13668](https://arxiv.org/html/2610.13668)).
- **Looser gates for speed.** Law 1, not a bet: no trial changes it. [Cursor](https://cursor.com/blog/self-driving-codebases) accepts a small, steady error
  rate and [OpenAI](https://openai.com/index/harness-engineering/) blocks few merges (both February 2026). Here `main`
  is what the owner runs, and the gate costs minutes ([its time](local-ci.md#in-containers-every-check-at-once)).
- **More general advice in instruction files.** Generated or hand-written, they gave no significant gain and cost about
  a fifth more ([2602.11988](https://arxiv.org/html/2602.11988)). Write what the code cannot show.
- **Setting a "flaky" test aside.** The [e2e rule](../../.claude/rules/e2e.md), not a bet either, holds for every test: one that failed
  only now and then, under load, was a real crash of the hub (f4aef278).
- Wrong if: over ten changes, panels or longer instruction files land them sooner with no more medium findings.

**Changed on 2026-12-23: branches land in batches** (step 10), which this list was against. A queue vendor says one change
per run above about 3% broken ([Mulchie, December 2026](https://mulchie.com/articles/merge-queue-batching-when-it-pays)),
and 10 of the first 34 full runs here were red. Of the 56 trees with a full run on record since 2026-12-21, 4 are
red (7%); full runs wait for each other on one computer, and a red stack is searched by its red files alone, not run
whole for each branch. Wrong if: over 20 landings, more stacks are red than green, or step 10's count is passed.

## Learnings
Newest last. A run adds its rows once, in its last commit, so parallel branches do not collide.

| Date | What happened | What changes |
|---|---|---|
| 2026-12-20 | Overlapping full CI runs, ours and another project's, held the processor at 100% | Ration full runs (step 7) |
| 2026-12-20 | The blocked-by links showed two tasks that unlock most of the blocked ones | Build the critical path first (step 1) |
| 2026-12-20 | The author's cold read of the diff found a wrong trust label on remembered text that every test had passed | Read your own diff before the independent review (step 8) |
| 2026-12-20 | A new browser test in the middle of a serial file left state behind and broke the next one | Put tests that change state last in the file |
| 2026-12-20 | Two sessions agreed the order of their pushes and avoided a second validation | Agree the order before anyone pushes (step 10) |
| 2026-12-20 | Git failed once for lack of memory; the processor was at 100% with one CI container running | CI is not the only load: check both before a full run (step 7) |
| 2026-12-20 | Agents told to fix or check another agent's branch could not write to its worktree: ten delivered a patch or a side branch, and a second review would have read the old code | Give each step its own worktree; hand work over by branch, and name the branch to review |
| 2026-12-20 | Four full runs of one branch failed for reasons outside its change: three on tests that gave something a fixed time, one that fits a real fault in how a release closes connections | A test waits for the thing itself. Look for the cause before you blame the load: one in four was a fault |
| 2026-12-20 | A test rewritten to hang instead of timing the cut passed a cut that came 4 s late; a reviewer who broke the code on purpose found it | When a test changes, break the code it guards in every way the old one caught |
| 2026-12-20 | One guard got a new medium finding in each of three reviews: each fix taught it one more case. Turned round, so that a wrong guess only delays a note, it needed one more small fix | After the third, ask what a wrong answer costs and make that side harmless (step 9) |
| 2026-12-20 | The suspected cause of a failure was tried alone before fixing: it was right, and the planned fix failed the same way | Try the cause and the fix in isolation first |
| 2026-12-20 | CI's output went through `tail`, whose exit code said success on a red run | Read the recorded verdict (`--status`), never the pipe's exit code |
| 2026-12-20 | Another session needed the computer calm for a release; agents inside a running workflow take no messages, so the heaviest one was stopped | Commit early, so stopping costs little; say in the brief when heavy runs may start |
| 2026-12-20 | Tests rewritten to be steady under load let through 14 of 25 deliberate breakages that the old ones caught: late by seconds, or happening twice | Run the old and the new test against the same broken product; a limit is the time the product promises plus a margin. No proof that the old test fails under load, no rewrite |
| 2026-12-20 | An agent asked to test under load started 12 containers; the load reached 84 on 32 threads and another session's full run failed by timeouts | A brief that asks for load names a ceiling in cores, and who else is running |
| 2026-12-20 | `git merge-tree --write-tree` does not exist in this computer's git (2.36); the error was counted as "0 conflicts" and passed on to another session | A count of zero needs proof that the command ran: print its exit code. Try a merge for real, in a worktree of its own (`git merge --no-commit`, list, `--abort`) |
| 2026-12-20 | The hub's structure changed under finished branches. Each was carried over once, onto the commit that lands first, and reviewed for the merge only: three of four were ready at the first such review | Carry over once, as late as possible; tell the reviewer the feature is settled and the merge is not |
| 2026-12-20 | One of those merges loosened a test's assertion to get it green; the reviewer found it by breaking what it no longer saw | In a merge, every changed assertion is named in the report and checked by the reviewer |
| 2026-12-20 | Three reviews found the same kind of fault in one place. The fourth was asked to build the other design and measure both: the design stayed, for a reason nobody had known (21 s per start), and one small fix was left | Before a redesign (step 9), have the reviewer try it and measure |
| 2026-12-20 | Agents share the lead's worktree and scratch folder: one unpacked files over another's, and the lead switched branches under a running review | Every agent makes a folder of its own and checks that the name is free; the lead switches branches only when no reviewer runs there |
| 2026-12-20 | Tests that timed a stop in short looks, a late look counted as 16 ms, passed a stop blocked 5 s in pieces and a kill sent 4.5 s late on a starved computer | A test that bounds a time takes off only what Linux says its process waited for a CPU; it never guesses the load from how late its looks come. A busy-wait still hides on a starved computer: a calm run catches it |
| 2026-12-20 | That clock, handed a stop already called, began after the stop's first await: a stop that blocked 4 s before it passed | A clock is handed the call, never its promise, and starts before it |
| 2026-12-20 | The account's five-hour usage limit stopped every agent at once for an hour; work resumed when it cleared, but one workflow could not be resumed after the session's id changed | Commit early and say in each result where the work stands, so a stop costs a rerun of one step; a workflow's journal belongs to its session |
| 2026-12-20 | The lead stopped a workflow whose agent had restarted after the limit and was committing a merge | Read an agent's transcript time before stopping it; a stopped agent's commit is kept and built on, never redone |
| 2026-12-20 | Reviews that removed each condition of a security check in turn, and ran the tests, found checks no test pinned, where three earlier readings found none | Ask every review of a guard to remove each of its conditions and name the ones whose removal leaves the tests green |
| 2026-12-20 | A mechanism added to fix a low finding (holding the owner's keys while a note went in) drew a new medium or high in each of three reviews; at worst a held Enter approved a dialog the owner never saw | Before adding machinery for a low, compare its worst failure with the low's; here the low's was the cheaper one, so the machinery went |
| 2026-12-20 | A premise no capture had checked (the empty prompt box's hint is drawn dim) was wrong: Claude Code draws it in a grey colour. A run of the real program with no account, a made-up key and nothing sent showed it | Check a screen premise on the real program before building on it; its first run must start outside the user's profile, or it reads the user's own commands |
| 2026-12-20 | The lead ran the gates and the commit in one command without `&&`: a merge was committed on a red file-size gate | Chain the commit after the gates; a red gate stops the commit |
| 2026-12-22 | An e2e test failed once in about 60 full runs and passed 8 runs of its spec alone: its bad hub died on a 300 ms timer, which a loaded machine can fire after the canary's 2 s watch has committed the release | Inject a fault on the event it is about (here the hub's `'active'`), never on a timer that races the system's own window; and make a test name the outcome it got and print its logs, so a flake that needs load says why |
| 2026-12-21 | A failing run was read as a pass from its summary | Read each test's own ✓/✘ line, and grep the log for ✘, «flaky» and «retry #»; never a count |
| 2026-12-21 | A scripted edit's replacement text held `` $` ``, which `String.replace` reads as «the text before the match», and copied a file's start into its middle | Hand `replace` a function, `s.replace(a, () => b)`, and check that the old text occurs exactly once |
| 2026-12-21 | A disk cleanup loop chose worktrees by «merged and clean» and removed four of other sessions (put back at once) | Remove only worktrees you made, chosen by your workflow run's id, with `git worktree remove`, never `--force` |
| 2026-12-21 | A guard of the node went through five review rounds, each fix opening a new edge of the same kind | After the second round that flips, the brief states the limit: fix exactly those findings, and what no check can prove is written into the spec as a known limit, with what would show it |
| 2026-12-21 | A branch with a merge of main in its history conflicted at every one of its commits when rebased onto the integration line | Squash its net change onto the line's tip (`git merge --squash`) and resolve once; its own history stays on its branch |
| 2026-12-21 | A pushed commit's message had to change, and the branch is never force-pushed | `git commit-tree <commit>^{tree} -p <parent> -F <message>` onto a new branch name: the same tree, so local CI's verdict still holds |
| 2026-12-21 | A squash was needed while a reviewer read the only worktree and the disk was under 40 GB free, on git 2.36 (no `merge-tree --write-tree`) | Merge into a temporary index: `GIT_INDEX_FILE=<tmp> git read-tree -i -m <base> <ours> <theirs>`, `git merge-file` on each unmerged path's three blobs, `hash-object -w`, `update-index --cacheinfo`, `write-tree`, `commit-tree`; nothing checked out |
| 2026-12-21 | Merging decision cards onto the commander's-name line, 17 files conflicted; the one fault sat outside every hunk: the new card named its asker as the hub recorded it, so her own card said «Lysica» under another commander | After a merge, sweep the incoming side for each rule the line added (here, where a session's name is shown), not only the conflicts |
| 2026-12-21 | A squash's tests all passed while `tsc` failed: git merged a test file of the line with no conflict, and tsx runs tests without types | After a merge, run the typecheck as well as the tests, before any review |
| 2026-12-21 | A fix needed two lines in a file at G-FILE-SIZE's limit, which counts a long line as several | Find the part that changes for another reason and move it behind its own door; joining lines does not pass the gate, and should not |
| 2026-12-22 | Three unit tests fired a hook with a placeholder prompt (`'x'`, or part of the text) that no Claude Code sends, and passed only while any hook counted as the prompt's | A fake event carries what the real program sends (fake-claude's or a fixture's), never a placeholder |
| 2026-12-22 | A prompt was found inside another by its letters: «no» in «notification», «1» in «b1x» | Match words whole; a looser match only where its cause was seen (keys typed into the box meanwhile) |
| 2026-12-22 | One edge of typeIn (is the prompt in Claude Code's queue?) changed three times in review, each fix trading one race for another | The third time, the limit goes into docs/spec.md and the code there stops changing; the next case is a spec line |
| 2026-12-22 | A browser test measured where Chromium breaks a line, which a font or a width moves, and missed an icon between two words | Assert what the fault is made of (an element between the account and its colon), beside what the owner sees |
| 2026-12-22 | `npm run verify` on the Windows machine hung in its unit tests, after two failures that only Windows has | Read unit results from `npm run ci:quick` (containers), not from `npm run verify` on Windows |
| 2026-12-22 | A reviewer's copy linked to the node_modules of the author's worktree, whose `@fleet/*` would resolve to the author's next edits (noticed before it happened) | A reviewer runs a `git archive` with its own node_modules, `@fleet/*` linked to the archive's own packages, each link removed with `cmd /c rmdir` |

## Not checked:
- A second agent repeated the CI, merge, blocked-by, first-review, rewritten-lines and lead-time counts and opened every
  cited page; the lead-time counts disagree (32% and 55% after the last commit). The other counts marked *, step 9's 47% and 74% among them, were made once.
- The first, third, fourth and fifth learnings are the lead's report; CI's records do not store the computer's load.
- No study was repeated. Most test Python fixes or small new programs, none a mature TypeScript repository.
- The method has not been tried as a whole; step 4's list and step 9's redesign are judgements.
- Not recorded: tokens and minutes per review, and how many findings were false.
