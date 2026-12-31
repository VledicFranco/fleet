# Local CI: what runs before a commit reaches main

Decided by the owner on 2026-12-11 (ADR-002, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-002-local-ci-before-main.md`); the law is CLAUDE.md's Law 7.

## Commands
| When | Command |
|---|---|
| While working (seconds to a minute) | `npm run verify` (typecheck, unit tests, tools tests, gates); one e2e file: `cd packages/e2e && npx playwright test tests/<file>.spec.ts` |
| Before pushing to main (in containers, about three minutes: see below; about eight minutes one after another) | `bash tools/ci-local.sh` (verifies `HEAD`; commit first) |
| Is this commit green? | `bash tools/ci-local.sh --status [<ref>]` (exit 0 = yes) |
| A pull request | `bash tools/ci-local.sh --pr <N>` (merged with the current `origin/main`) |
| Mirror the verdict on GitHub | `bash tools/ci-local.sh --post` (a free `local-ci` commit status, once the commit is on GitHub) |

## What it runs
In a temporary worktree of the commit (your checkout is never touched), in order, each in its own process group with a
time limit, without `GH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, npm tokens, or any `FLEET_*` or
`FAKE_CLAUDE_*` variable from your shell (the e2e harness copies the environment into the hub and nodes it starts):
1. `npm ci` (offline when the cache allows);
2. the gates' self-tests, then the gates (`G-FCA`, `G-PACKAGE-SHAPE`, `G-PLUGIN`, `G-FILE-SIZE`, `G-STYLE`, `G-PRIVATE-DATA`,
   `G-DOCS-SYNC`, `G-AGENT-TOOLING`);
3. typecheck, unit tests, tools tests. A hung test fails by its name within about three minutes, instead of holding the
   step to its own limit (`tools/ci/unit.test.mjs` checks how):
   - `npm test` (the root `package.json`, every package's tests) gives each unit test 180 s (`--test-timeout`). That is
     four times the slowest passing test in the 211 runs recorded by 2026-12-21 (45 s). A test's own `timeout` wins; the
     largest today is 160 s. A test's limit includes its subtests. A `describe` suite has none.
   - `npm run test:tools` gives each test 75 s. That is about four times its slowest passing test in the 149 runs
     recorded (19 s). It is no more than a quarter of its step's limit in either runner: a quarter of 300 s one step
     after another, an eighth of 600 s in containers.
   - `tools/ci/tests.mjs` runs the files of both and is red when tests vanish, which `node --test` alone is not: a test
     that calls `process.exit(0)` drops every test of its file that had not ended (all of a `describe` run side by side),
     and a pattern that finds no file runs nothing; both exited 0 (Node 24.24, 2026-12-23). So every test file git tracks
     must run, and each must end with its own count of its tests, at least one (or a suite its source skips). A red test
     is said as it ends (`✘`), its whole story in its file's turn. Some files, as the script runs them:
     `npm test -- --some=<file>`. Stopped by a signal, it ends the files it runs first, and is red. One way to vanish it
     does not see: a test that starts its own file again, lets that one write to the same output, and then calls
     `process.exit(0)`: the second one's count bears the same file's name, and no other comes. No test does that today.
   - Files whose tests mostly wait let them wait side by side (`describe(…, { concurrency: n })`; which:
     `git grep -nE "^describe\(.*concurrency:" -- '*.test.ts' '*.test.mjs'`). Each test there has a session, a hub, a
     repository or a run of its own. Two kinds stay after that block, one after another: a test that turns on which of
     two things a few ms apart comes first, and one that changes what its whole file shares (a class's method,
     `process.env`, the clock), which the tests beside it would run into. Before another file gets such a block, break the
     product in the ways its tests catch: the same tests must go red with the block and without it.
   - A test file fails when its process still runs 10 s after its last test is over (`tools/ci/unit-guard.mjs`). A test
     is over once its own cleanup is, whether that passed, threw or timed out. The failure says what holds the process
     and names the last test that ran. The test that left it open may be an earlier one. A child process the file still
     runs is ended with it, by the handle node holds for it, so it never outlives the file on Linux or macOS; that
     child's own children are not.
   - Only what stays open until someone closes it counts: a server, a socket, a timer, a child. The guard waits for I/O
     in flight (a file read, a lookup, a write), however slow. It also waits for work node does not list, such as a hash
     on its thread pool or a worker thread.
   - A test that times out is over at once, so its cleanup gets the same 10 s. Work outside a test (a suite's `before`
     or `after`, a file's `after`) that holds a server, a socket, a timer or a child must end within 10 s of the test
     before it. The guard cannot tell it from a leak. It fails the file, red, and the tests not yet run are missing.
   - Not `--test-force-exit`. In the containers it dropped the last results of some files, and the run stayed green
     (4 of 7 runs on 2026-12-21, 5 to 15 of 2004 tests missing).
   - Only the step's limit stops these, and nothing names them: a test that blocks the event loop, a hang before a
     file's first test (in its top-level code or a leading suite's `before`), I/O that never completes, and unlisted
     work that never ends, such as a worker thread left running;
4. the web build, then the Playwright suite against fake-claude and fake-providers (no tokens, temp dirs, free ports).
A red step does not stop the rest, so one run shows everything. A step stopped by its time limit fails even if it then
exits 0. A run that ends (unless `--keep`) removes its worktree and only its entry, never with a prune, which would
drop every other unlocked entry whose folder that machine cannot see (ADR-014 says whose). An interrupted run (Ctrl-C,
SIGTERM) ends the running step's whole process group, then removes the worktree;
a runner killed outright (SIGKILL, alone or with its process group, even in the middle of its cleanup) cannot clean
up, but the step's watchdog (in a group of its own, alive until the step's group is gone) notices and ends that group
(TERM, then KILL), leaving only the worktree and logs in `$TMPDIR`: `git worktree remove <its path>` (the path the run
printed) drops that run's worktree and only its entry, then `rm -rf <its path>.logs`. If git refuses, look first: the
run left changes, or its cleanup was killed halfway; once nothing in it is wanted, `rm -rf <its path>`, then the same
`git worktree remove <its path>` drops only the entry (if git says it "is not a working tree", the entry is already
gone). Never `--force`, never a prune.
`--no-e2e` skips the browser suite: the verdict is then `partial`, which is never green.

## The verdict
Recorded per **tree** in `<git dir>/fleet-ci/<tree>.json` (verdict, commit, `origin/main` at the time, each step's
result and seconds, a red one's files, node version, platform, and in containers which runner made it). An amend or
rebase that lands on the same tree keeps it; any change to the tree needs a new run. `tools/hooks/pre-push` refuses a
push to `main` without a `pass` record for the tree pushed, once the owner has installed it (`sh tools/hooks/install.sh`). `git push --no-verify` still bypasses the
hook: that breaks Law 7, and it shows (no record for that tree).

In containers, a green run without the browser suite (`partial`) replaces neither the `pass` nor the `fail` of a run of
everything on the same tree: it knows less. Anything red replaces what was there. Every run there, `--only` too, also
leaves a line in `<git dir>/fleet-ci/runs.jsonl`: its kind, how long it waited and ran, what was red, and each lane's
seconds, most memory held (`peakMB`: its `/tmp` and the files the kernel kept for it included) and CPU (`cpu`), and how
busy the computer was (`load`; «How busy the computer was» below). So what local CI costs, full runs per landing above
all, is counted, not guessed.

## In containers: every check at once
`tools/ci/run.mjs` runs the same checks side by side, each lane in a Linux container of its own: `static` (gates,
typecheck, web build), `unit`, `tools`, and the browser suite split into shards by how long each test took last time.
A full run took a median of 186 s on 2026-12-21, at `2b7f0199` (186, 187 and 182 s; its longest lane 179 s): 16% less
than the 222 s of its parent, `db1b7213` (one run), before `mission.spec.ts` was cut in two.
One after another: 505 s (2026-12-18). At `750241a0` it took 250 s beside other projects' work (2026-12-23). What came
after that commit was measured in parts, old and new in turn on the same busy computer (medians): the unit tests' lane
142 to 65 s and the tools tests' 60 to 17 s, their tests side by side; `mission.spec.ts` 224 to 156 s, without its
pictures and with a shorter wait. A lane is never shorter than its longest file, which the end of its log names: for the unit
tests that was `hers.test.ts` since A-23, 115 s on four CPUs, one test after another, until its waits, like those of
`note.test.ts` and `beside-note.test.ts`, passed on a clock of the test's own (2026-12-24: the three together 2 s on one
CPU). What a full run costs since is in `runs.jsonl`.

- **The shards** (`tools/ci/plan.mjs`, `shards`): the longest piece first, each to the shard with the least so far. A
  piece is a spec file, or a run of its top-level `test.describe` blocks when the file is longer than its share (the
  suite's seconds over the shards). Each block runs after the file's own hooks, its `beforeAll` again in another
  container, so **the tests of one block may count on each other, never on another block's**. Nothing can check that,
  so only a spec that says so at its top level, with the line `// local-ci: its top-level blocks stand alone`, is
  ever cut: whoever writes that line vouches for it. Even then a file is never cut when a line outside its blocks
  names `test`, but for the import (unless it renames `test`), a hook from column 0 (`beforeAll`, `afterAll`,
  `beforeEach`, `afterEach`, `use`) and a comment: a configure (serial above all), a test made in a loop or a
  `forEach`, an alias of `test`, a hook's body that uses it (another object's `.test`, a regular expression's in a
  helper, is not the name). Nor when a block has a shape other than the one it reads:
  a `test.describe` line at column 0 that ends in `{`, to the next line that is `})` or `});`, every line between
  indented or empty (not a block on one line, its arguments over several lines, or a line at column 0 inside it).
  Read line by line, that misses a test made under a name from another module (`it`): the check below is what
  catches it, and the run is red. Almost every spec is serial for the whole file, and its tests count on what the
  ones before left. `mission.spec.ts` says it, and has two blocks: every size, which only looks, and a serial block
  that uses the fleet. It is cut where it stands rather than split into two spec files: wherever no file is cut
  (`npm run e2e`, a run with one shard, GitHub's CI, whose six parts are whole files) it runs whole, on one fleet
  start, and its blocks keep the helpers they share in the file. Two files would start a second fleet in each of those runs and move the helpers into
  `packages/e2e/src`. Wrong if: keeping `blocks()` right costs more review than that second fleet start, or a spec
  whose blocks do not stand alone is given the line; then split the file in two and delete the cut, keeping the check
  below.
- **No traces, and no review pictures where a spec takes many** (`--trace off`, `E2E_SHOTS=off`): they went with the
  container, so nobody saw them. `mission.spec.ts` and `ux.spec.ts` take theirs with `picture()` (`packages/e2e/src/ui.ts`),
  which takes none then; the other specs still take their few, and `glass.spec.ts` the one it checks. For a red browser
  test's trace, run its file: `npm run e2e -- tests/<spec>.spec.ts`.
- **The seconds** are in `<git dir>/fleet-ci/timings.json`, by test line (`<file>:<line>`) and by file, from the
  shards' Playwright reports. A run replaces a file's seconds (so a test moved or deleted leaves none behind) once
  every shard that ran it passed and the check below found nothing wrong with it (a test run twice would count double),
  in the file as it is when the run ends, so a runner on older code that wrote meanwhile keeps its own. A run without
  the turn writes no seconds, not even alone on an idle computer: a partial run always runs at the low weight and a
  full run told not to wait shares the CPU (below), so theirs would measure how busy the computer was. The run with the
  turn writes even when a full run told not to wait shared the CPU with it: that skews one plan, and the next run's
  seconds replace them. A runner on older code may write at any time (below). A file never timed counts as 60 s. A file
  weighs its own total, and its lines only share that among its blocks: a runner on older code writes the total alone.
  Lines that do not fit its blocks as they are now (a block with none, or a line in no block) are another version's: an
  edit moved its tests since, or another worktree's copy wrote them (every worktree of a clone shares this file). They
  are not read, and its total is shared evenly among its blocks.
- **No test is dropped or run twice:** a container of its own lists the commit's tests (`playwright test --list`), and
  the run is red unless the shards' reports hold each listed test, by Playwright's id for it, as often as the list does
  (passed, failed or not run), none it does not list, and every serial group ran in one shard. In a file that was cut,
  a test that skips itself as it runs (`test.skip()` in its body or a hook) is red too, unless the list marks it
  skipped: a skip there may be another block's state missing, and nothing can tell that from a skip of its own. The
  step names the lines of the tests missing, repeated or skipped.

| When | Command |
|---|---|
| While working, uncommitted edits included | `npm run ci:quick` (no browser suite; about a minute alone, longer beside a full run, to which it yields the CPU) |
| One lane or one spec | `node tools/ci/run.mjs --worktree --only unit`, or `--only sessions` |
| The owner's daily journeys: what each costs in seconds and touches (U-11) | `node tools/ci/run.mjs --worktree --only journeys` (about nine minutes; below) |
| A change to Lysica's rules or tools: how many of the scripted scenarios pass five times in a row (A-9), and how often each did its task and held a false action (V-5: rates of Fleet's, never hers) | `node tools/ci/run.mjs --worktree --only experiment` (about a minute; below) |
| Everything, before you commit | `node tools/ci/run.mjs --worktree`: the verdict is the tree's, so it holds once you commit exactly these files |
| Everything, on a commit | `bash tools/ci-local.sh` on Windows; `bash tools/ci-local.sh --containers` elsewhere |
| Everything, once for several finished branches | `node tools/ci/stack.mjs <branch>...` (below) |
| After a red stack: which branch brought it | `node tools/ci/stack.mjs --search <commit>` |

- **Windows always runs this way:** the tests for the PTY, process cleanup and the `claude` lookup need a POSIX system.
- **The image** (`tools/ci/Dockerfile`) is Playwright's, with Node 24 and this lockfile's `node_modules`; its tag is a hash of
  what it is made from, so it is built only when a dependency changes (a few minutes, once). That replaces `npm ci`.
  It draws the page in **DejaVu Sans** (`fonts-dejavu-core`), as GitHub's computer does: 15% wider than Segoe UI, Arial or
  Roboto. Playwright's image alone falls back to letters about as wide as Arial's, and four layouts that broke in wider ones
  passed here and were red only on GitHub (2026-12-22). `fc-match sans-serif` in the image says which font it is.
- **Each container** gets the clone's `.git` read-only and no variable of yours, checks the commit out itself, and runs as
  a user who is not root (root writes through a read-only file, and a test proves shared dependencies are read-only).
  Its `/tmp` is in memory: on disk, one lane's 1 GB copy stalled the others' SQLite writes and their timeouts failed.
- **No whole run starts the journeys** ([`packages/e2e/src/journeys`](../../packages/e2e/src/journeys/README.md)) **or the experiment**
  ([`packages/e2e/src/scenarios`](../../packages/e2e/src/scenarios/README.md)), nor does `--quick`: each
  has a lane of its own (`ASKED` in `tools/ci/plan.mjs`), which only `--only journeys` and `--only experiment` run, so they cost a landing nothing and no
  verdict says anything of them. Each prints its table when it is green too. Who changes a screen that a journey crosses runs the first, who changes
  a tool or a rule of Lysica's the second. (The browser suite plays each scenario once: `--only scenarios`.)
- **Full runs take turns** (`tools/ci/turn.mjs`), whichever worktree or session starts them: two at once starve each
  other, and good tests then fail. One that has to wait says whose run it waits for, at once and every minute, and
  starts when that one ends; it checks the files as they were when you asked. Among several that wait, whichever asks
  first once the turn is free gets it. `--quick` and `--only` never wait. A partial run (`--quick`, so `--no-e2e` too,
  and `--only`) starts its containers with `--cpu-shares 50` (`cpuWeight`), so the kernel gives the CPU first to the
  full runs: the timing tests of the one with the turn failed beside a builder's unit lanes. With the CPU free, the
  weight changes nothing. A full run keeps Docker's default weight, never more (more would take the CPU from the owner's
  live Fleet and other projects), with the turn or without it. Beside any busy container (a full run, another project's
  build, the owner's live Fleet) a partial run is slower. It says so when a full run is under way as it begins, and it
  looks again every 15 s while its checks run: when it ends red, it names next to the verdict every full run that had
  the turn meanwhile, the one named at the start too, since a red timing test there may be the load; with none seen, it
  says its low weight gave way to every busy container (`docker stats` shows them). A look never holds the checks up:
  Docker answers it beside them, and one that gives no answer within 10 s, or cannot be asked at all, is taken as no
  full run, so a failed look never ends the run. Not seen: a full
  run that held the turn only between two looks (under 15 s), the checks one killed outright left working, and a full
  run told not to wait that ran beside the one with the turn. runc 1.3.2 and later make 50 a cgroup weight of 10 against the default 100, an
  older runc 2; what a lane got is `docker exec <its container> sh -c 'cat /sys/fs/cgroup/cpu.weight'` (inside `sh`,
  so Git Bash does not rewrite the path into its own folder). Read on Docker Desktop
  (Engine 29.5.3, runc 1.3.5, cgroup v2; 2026-12-21): a `ci:quick` lane 50 shares and weight 10, a full run's lane 0
  and 100. The image build, once per lockfile, is not weighted.
  - **The turn** is a container named `fleet-ci-turn-<repository>`. Docker gives the name to one of two that ask in the
    same instant, and the container lives on its run's input, so a run killed outright loses it in seconds; the next one
    also ends the checks it left working. There is no lock file to go stale and no process id to be reused.
  - **Nobody waits for ever:** a turn whose container ended, or is over three hours old, is taken; and a run without a
    turn after two hours stops and says that nothing was verified. A run whose turn is gone while it works says that too,
    and records nothing: the next one may have ended its checks. Waiting can outlast a tool's time limit: an agent
    starts a full run in the background.
  - **Not to wait:** `FLEET_CI_NO_WAIT=1 bash tools/ci-local.sh`. A full run all the same, it keeps the default weight
    and shares the CPU with the one under way: the autonomous lane's revert of a red `main` runs so, and the most urgent
    run must not get the least CPU. Both runs are slower, and a red timing test in either may be a good one.
  - **Another project's build takes no turn here,** and starves the tests all the same. Sessions that share the computer
    agree by message who runs when; one that works on beside a full run holds its own test containers down
    (`docker update --cpus <n> <its container>`). Waiting costs less than a run that goes red by time alone.
  - The one-after-another run (macOS, Linux) and checkouts older than this rule take no turn, and nobody waits for them.
    The low weight and "only the run with the turn writes the seconds" hold for runners at this code or later: a runner
    on an older checkout starts its partial runs at the default weight and writes the seconds at the end of every run,
    until its checkout takes them.
- **How busy the computer was** (`tools/ci/load.mjs`) is said, never acted on. Before its lanes start a run looks for half
  a second how many of the computer's cores are taken, and says so from a quarter on. When it ends red it says next to
  the verdict how many cores other work had while it ran: all that was taken, the containers of Docker's machine
  included, less what its own lanes say they had. It names each lane that something outside held to fewer cores
  (`docker update --cpus`, which another session may use on every container here), as it was when the lane ended. The
  record of a full run and each run's line in `runs.jsonl` keep it, green or red (a `--search` writes one line more, its
  answer: its runs have their own). Nothing runs again because of it, no red is
  excused by it, and the shards stay as many: the kernel shares the CPU by container, so fewer would get less of it. Not
  told: what a lane that did not get to its end had, and who waited for the disk or for memory.
- **A red on a busy computer is a fault to find,** in a test or in what it tests. The rule each test must follow: it waits
  for what must happen, and a limit in it only ends a hang or is counted so that a busy computer does not reach it sooner
  (`.claude/rules/tests.md`). No check holds a test to it: one that breaks it shows only once it runs short of CPU. A
  browser check waits up to 60 s, so it does not see what comes late; what the owner must see at once is held to it in two
  places: `cards.spec.ts` (a card, a session's state on the map: within 30 looks, 3 s on a quiet computer) and the hub's
  `fleet/sockets.test.ts` (the hub tells its pages in the step in which it learns of it).
  Seen green, no more than that: every unit test there was before the fourth release's own came in (2763 in 295 files; some
  700 came with it, and all of them together were never run so), 31 files at once, in six runs of six on one core
  (2026-12-24), and in five of six on 0.4 to 0.8 of one (the sixth showed a fault of the hub's, since mended), with `/tmp`
  in memory, as a lane has it. With `/tmp` on a busy disk (a plain `npm test`, the run of one step after another)
  `packages/hub/src/api/handover.test.ts` goes red: the writes hold its hub up past its own 2 s for a ping and 5 s for a
  hello. Known to be too little CPU: a quarter of a core for the tools tests, where `stack.test.mjs` passes its 75 s; one
  core for 24 copies of `packages/keeper/src/run/run.test.ts` at once (12 at once were green).
- **A check that did not finish is a failure,** whatever the reason. Each has its time limit. A red test is said as it
  ends, with its lane (`✘`), so the fix can start while the rest goes on. Logs, whole, for two weeks:
  `<git dir>/fleet-ci/logs/<tree>-<run>/`, a folder per run.

### One full run for a stack
A full run costs the same for one branch as for five, and every other session waits for it: on 2026-12-22 there were 22
of them for 6 pushes. So whoever lands work stacks what is finished: `node tools/ci/stack.mjs one two=two.txt`
(`tools/ci/stack.mjs`; Docker, on every system).
- **Finished** is a branch whose files have a green `ci:quick`, or the command stops and says what to run, and whose
  review is clean, which it cannot see: whoever names a branch vouches for that. Never stack a branch the autonomous
  lane may push with one it may not ([`autonomous-lane.md`](autonomous-lane.md)): the whole push then needs the owner.
- **One commit per branch**, on top of the `origin/main` just fetched, in the order you name them, in a worktree of its
  own. The message is the branch's own when it has one commit, else the file after `=`: its first line is what the owner
  reads. No merge commits, because `git revert <first>^..<last>`, which takes a push back, stops at one. A branch that
  conflicts is left out by name; so is one whose changes are all there already.
- **Early stop:** the gates and the types run first, without the turn (unless a quick run passed these very files):
  branches that are green alone go red together there first, and a full run would only repeat it. Any other red does not
  stop a run, since it would hide the next one and cost a second run.
- **Main moved while it waited** for its turn: it stacks again on the new one, and then runs.
- **The runner is main's,** whatever the stack changes in `tools/ci`: a new runner that drops tests must not pass itself.
  So a green run these files already have counts only when main's runner made it: each record bears a hash of its
  runner's files (`RUNNER` in `tools/ci/records.mjs`), and one without it, or with another, is run again in full. That is
  the case for a branch that changes local CI and had its own full run, which was by its own runner.
  When the stack changes local CI, the command says so, and its own runner has to be green as well before the push: run
  it after the stack, not before, or it costs one run more. For a change to `tools/ci/tests.mjs` or the two scripts,
  compare the names of the tests that ran, not their number. Not checked: `--status` and the `pre-push` hook take the
  last full run's word, whichever runner made it, so land a change to local CI through a stack; and a runner that lies
  about its own files is believed.
- **Green:** it leaves a branch `stack-<commit>` and prints the push, by commit, behind `--status` for that commit. It
  never pushes. **Red:** it names what is red, and there is nothing to push. **Nothing verified** (the run lost its turn,
  or broke): it says that, and exits 2.
- **Red before:** when a full run of these very files was red, it says when and in what, before it runs them again and
  next to the green: a red that comes and goes with nothing changed is a race, in a test or in what it tests, or the
  computer (a check that did not finish), and a second run only hides it. When that red is not known to be by main's
  runner (a branch that changes local CI is run by its own too), it says that instead: the fault may be that runner's,
  and `--search` is not offered. A red by main's runner is the one it names when there are both; `--search` is not
  offered then either, since it looks for what the last run on record says.
- **Killed outright,** it leaves its worktree, a whole checkout in the temporary folder (`fleet-ci-stack-…`). The next
  stack removes it once it is six hours old, by its own path. Sooner, by hand: `git worktree remove <its path>`, as for
  `ci-local.sh`'s own (above).
- **`--search`** runs only what was red, on `main` and with each commit of the stack added, side by side under one turn.
  It names the first commit from which all are red; with `main` red too, nobody. A red that does not come back, or comes
  and goes, is **unsteady**: it says so, records it and stops, because a second try would be a retry that hides it. It
  drops no branch and stacks nothing again: that is yours to decide. It cannot search a red with no test and no check to
  run again («every test ran, once»): it says so beside its answer, with what that red names, and exits 1, since that
  is then not the whole answer; when nothing else was red, it says only that.
- Wrong if: over 20 landings, `runs.jsonl` has more than 1.5 full runs for each push to `main`, or `--search` once names
  a branch that did not bring the red.

A Windows clone made before `.gitattributes` has CRLF files in its own checkout, and the gates then fail there on
`[header]` and `no front matter`. The fix is the owner's, since agents never `reset` the clone's checkout (Law 9):
commit or set aside the work there, then `git rm -r -q --cached .` and `git reset --hard` (two commands: Windows
PowerShell 5.1 has no `&&`). A worktree made since is checked out with LF.

## Trust
The commit's code runs as you. For your own commits that is the point; for a pull request by anyone else, read its diff
first (`gh pr diff <N>`): once it is checked out in your worktree, the Stop hook runs its gates at the end of your turn,
without what each step here runs without (What it runs, above); in a session launched in that worktree its hook scripts
are the pull request's too, and run with your whole environment. Nothing here touches `~/.fleet` or `~/.claude`: the e2e
harness makes its own data dirs, and the live suite (`npm run e2e:live`, real `claude`, spends tokens) is never part of
local CI.

**Wrong if:** a commit reaches `main` whose tree has no `pass` record on the machine that pushed it, a run in containers
is green while a test that `playwright test --list` shows for its commit ran in no shard or in two, or a step can pass
while one of the commands it names fails.
