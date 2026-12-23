# ADR-033 · A routine is a stored brief that the hub files as an ordinary task at its time, with no state-machine library

- **Status:** Accepted
- **Date:** 2026-12-22
- **Decided by:** Lysica, for task A-12 (issue #264), on the owner's word of 2026-12-22 to take the product decisions for them. The
  owner did not choose between the options themselves; one word of theirs reopens it.

## Context
- `docs/vision.md` leaves open «a state-machine library, or the hub's task records with their done-checks».
- A run is one worker with one brief and one check. The task record has its states already, and a step changes one only from
  the attempt it read (`packages/hub/src/store/tasks.ts`, `update`). Its key is unique, so one key starts one task.
- Two hubs share `fleet.db` during a release, and a rollback reads what the newer one wrote (ADR-006, ADR-016).
- **Nothing stopped a worker when its task ended** when this was decided. Run with the hub's test kit at `d86f45fe`: after `solved` the
  worker sat idle and the next task in its folder got 409; after the deadline, and 48 hours after a cancel, it was still busy. No
  `session.kill` was sent. Since A-24 one is (`packages/hub/src/tasks/workers.ts`).
- **On Windows a stop ended nothing** when this was decided: `stopPty` sent signals, which node-pty refuses there. Measured twice on
  2026-12-22 with a child process: after about 6 s it answered `{exitCode: -1, signal: 9}`, the process alive. Since N-14 it ends the process, and
  a stop that did not says so (`packages/terminal/src/winstop.ts`).
- **A failed check means two things.** «The file lacks the words» can be the finding the owner wants to hear; «no file» is a
  run that broke, for example because the computer restarted in mid-turn. Both end as `check_failed`: the reason is dropped
  (`packages/hub/src/tasks/runner.ts`, `move`).
- With a second attempt, a failed check tells the worker «Continue until it is» (`packages/hub/src/rules/tasks.ts:45`), which asks it to
  make a finding go away. For a task Lysica filed, that prompt is a suggestion the owner must accept.
- A deadline counts from filing (`runner.ts`, `create`), and a task that waits holds one of the 8 places. Eight tasks waiting for an
  absent computer refuse a ninth on one that is online.
- The clock's schedules (E-3) are in a file no route writes (`docs/spec.md`, «Time and weather (E-3)»), so they cannot be made by voice. An outside event waits for
  Lysica's judgement (ADR-020).
- Practice: with XState 5 a changed machine [may not fit the state it saved](https://stately.ai/docs/persistence), and
  version 6 [does not read version 5's](https://stately.ai/docs/xstate/v6/persistence). Nango left Temporal for a queue of
  [about 300 lines](https://nango.dev/blog/migrating-from-temporal-to-a-postgres-based-task-orchestrator) on Postgres.

## Decision
1. **No library. A run is a task,** with the key `routine:<id>:<planned time>:<try>`. The routine's record says which run and try
   was the last, never how far a run got.
2. **The record** is in `db.state('routines')`: a name (a slug), brief, output, file check, computer, folder, model, permission
   mode, time and weekdays, time zone, time limit, who made it and how far they were trusted, the last time handled, since when
   it waits and why, whether and why it is paused, the last run and its result, and its open card. The folder gives the domain (ADR-021).
3. **Its time** is a time of day, daily or on some weekdays. The zone is fixed when the routine is made: the one in
   `time-place.json`, else the one the owner's page last reported, else the routine is refused. A routine's time is Fleet's own
   plan, not an outside event: it does not pass the event door.
4. **A run is filed only when it can start:** its computer is online, its folder is free, an account and that computer have room, and
   so have the limits on tasks and her budget. Until then it waits, holds no place, and is not paused. Times that come meanwhile, or
   while no hub ran, are one run.
5. **Limits are mandatory.** A routine without a file check, a permission mode or a time limit is refused. The time limit is
   2 hours at most. At most 20 routines; they share the 8 active tasks and 60 a day.
6. **A run ends in one of three ways,** and each task of a routine has one attempt:
   - **Fine:** the file is new and has the words that mean «fine» (or is only new, for a routine that names no words). Silence.
   - **Off:** the file is new and lacks those words. It is never sent back, and the routine goes on.
   - **Broken:** no file, one older than the run, or a worker that was lost or did not start. Once more, as a new task; if that
     breaks too, the routine is paused. A run that reached its time limit, or whose check cannot be made, pauses it at once.

   The worker's charter says that «fine» and «off» are both good results, and that its last message is what the owner reads. A run
   canceled by hand is none of the three: the next one comes at its time.
7. **Cards,** each with its options, the first one recommended:
   - **Off:** seen, go on · run it again now · pause it. It quotes the worker's last message as outside words.
   - **Paused:** run it again now · go on at its next time · leave it paused. It gives a reason from the closed list.
   - **Waiting for 24 hours,** counted from when a hub that serves first saw the time: keep waiting · skip to the next time · pause.
     One card for each cause (that computer is away, has no account or no room; that folder is held), not for each routine.

   A routine has one card of its own open at a time, and a later finding is told once that one is answered. A card waits 30 days.
   It is taken back when nothing is left to decide. Unanswered, it changes nothing: a paused routine stays paused, and Lysica's digest lists it.
8. **A routine starts with one yes of the owner's.** One that Lysica makes, or changes so that it does more (its brief, computer,
   folder, permission mode, a longer time limit or more days), waits as one card that shows its exact words and its limits; nothing
   of it runs before the yes, and what ran before the change goes on until then. She lists, narrows, pauses, resumes and removes
   routines without a card. The hub cannot tell whether the owner asked her for one, and a routine repeats: that is why it is
   asked, once. Hers pass the provenance gate like any write, and each run counts against her budget (V-4).
9. **The permission mode** is named when the routine is made and checked against what the hub allows, as for a new session. There is
   no default: the plain one can stop a run to ask the owner.
10. **A change** counts from the next run. **Pausing** lets a run finish. **Removing** cancels it.
11. **Starting on an event is a rule of E-2 that names the routine.** Routines match no events themselves.
12. **Routines act between `serve` and `standby` only,** as cards do: never on a hub on trial.
13. **First, a worker stops when Fleet ends its task, a canceled one included (A-24), on Windows too (N-14).** It is left running
    where the owner wrote in its session, or where Lysica canceled a task of the owner's whose worker she may not drive. Nothing
    repeats unattended before that.

## Alternatives rejected
- **XState:** it would sit over states that work, and add a saved shape that both hubs of a release must read.
- **A durable-execution engine:** it saves progress between the steps of our code, and a run has one step. Temporal needs a
  server, and its one-command one is [not for production](https://docs.temporal.io/cli/server). OpenWorkflow, the closest
  fit, calls its SQLite storage [«for development and testing»](https://openworkflow.dev/llms.txt).
- **Claude Code's own scheduled tasks:** those [in the cloud](https://code.claude.com/docs/en/routines) run off the owner's
  computers by default; [Desktop's](https://code.claude.com/docs/en/desktop-scheduled-tasks) run only while that app is open. Fleet
  would see neither.
- **The clock's events as the trigger:** a full queue would lose a run, and each one would first wait as a thing to judge.
- **Two attempts in one task:** the second is the prompt that asks a finding to go away, and for Lysica's tasks it waits for the owner.
- **A pause at the first finding:** the watching would stop just when something is wrong.
- **A pause while the computer is away:** a laptop closed for a weekend would cost a card and a pause for each routine on it.
- **A check by the owner:** it would ask on every good day.
- **A limit in tokens or money:** Fleet records neither per session. A time limit bounds a run today.
- **Lysica makes routines without a card:** it saves one tap for each routine ever made. But until A-2 is enforced, outside text
  could persuade her to make one, and it would come back every day. A rule of the owner's (H-10) may cover it later.

## Consequences
- No dependency. This settles routines only: W-3 and W-4 decide workflows for themselves. On 2026-12-23 `docs/vision.md` still lists
  both as undecided; taking routines out of that line is the owner's.
- **A time limit bounds minutes, not usage.** A run can still take a large part of an account's allowance, and a broken one is tried twice.
- **The check reads a file the worker wrote.** It proves that the run finished and what it claims, not that the claim is true.
- **Outside text can at most put a card before the owner,** who reads the routine's exact words. What bounds one they said yes to:
  20 routines, once a day each, 2 hours, and her budget where the owner set one. Each is in the log and the list.
- A run can still wait for a tap: a folder's trust the first time, or a permission its mode does not cover. If nobody answers
  within the time limit, the routine is paused and its card says so.
- Eight long runs at once leave no place for another task until one ends.
- An open worker in a routine's folder, an idle one too, holds its runs back. Her tool says so when the routine is made.
- Each run leaves an ended session in the list, as every task does.
- A routine keeps its zone when the owner travels.
- Hourly and monthly routines are not there, so no rent or renewals. Revive when the owner names one.

**Wrong if:** a routine's record needs a field for which step of a run it is at; or a routine's worker still runs a minute after its
time limit, on a computer that is online and with nothing written there by the owner; or 24 hours after a serving hub saw a
planned time there is neither a run nor a card, while the routine was not paused.
