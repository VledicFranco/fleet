# ADR-041 · Lysica is told in one note when work she started ended, and what she says of it waits until the owner saw it

- **Status:** Accepted 2026-12-27 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them; they named the task (A-25) to be built. It amends
  [ADR-032](ADR-032-lysica-is-told-that-outside-events-wait.md) and [ADR-038](ADR-038-lysica-is-told-when-a-worker-stands-still.md), whose words «No note tells that a task ended» no longer hold.
  **Built so far: the hub's half** (Decision 1 to 7, and what 8 to 10 say of the hub). What the page shows of it (A-25, AC-5 to AC-8) is not built.
- **Date:** 2026-12-27
- **Decided by:** an agent, for task A-25 (issue #366)

## Context
- **Nothing told her that a task ended.** Her charter had her look (`fleet_tasks`) or stay in `fleet_wait`, which follows one worker and keeps her busy. So the owner asked her how it went.
- **Two tellers share one queue already:** outside events (`packages/hub/src/events/telling.ts`) and workers that stand still (`packages/hub/src/idle/desk.ts`), through
  `packages/hub/src/notes/`, with 12 notes an hour and 60 a day in all. In a full hour the next note waits longer than the minute AC-1 allows.
- **A worker stands still as its task ends**, for up to 30 seconds until Fleet stops it (A-24), or for good where the owner wrote in it. The idle desk would tell of it too.
- **A reason can hold a computer's words** (`deadline: it never had room (…)`), and a brief anyone's.
- **Her last reply is one value** (`packages/hub/src/store/db.ts`, `lastReply`). A note about outside events can come right behind the one about ended work, and her answer to it takes that place.
- `lysica.seen`, the newest reply of hers the owner saw, was whatever the last page to write said: one that was open for days took it back.
- At most 60 tasks a day are filed, 8 at once (`packages/hub/src/rules/tasks.ts`, `TASK_LIMITS`).

## Decision
1. **What she is owed is on the task's record** (`told_in`), written in the same step as the end: nobody is told (no value), she is still to be told (0), or the event that told her. No value is what
   a task has that ended before this release, was canceled, was filed by the owner or is a routine's run (its key begins `routine:`, which no request may use). So nothing has to know when the release first ran.
2. **One note for all of them,** 30 seconds after the first end she was not told of, by the queue the two others use (`packages/hub/src/tasks/told.ts`).
3. **The note has numbers, outcomes, tries and closed words only** (`packages/hub/src/tasks/words.ts`): what failed first, twenty by number, the rest counted, «confirmed by the owner» where they did.
   It asks for one short sentence each: what the owner has now, or what is missing and what she does about it; and to leave out what they know already.
4. **A failure is hers first.** No card, no colour that calls the owner. She decides what to do about it and says so.
5. **These notes are not among the 12 and 60, and wait for neither them, her account's percentages nor the switch for idle workers.** There is one at most for each task she filed, so no sender from outside and no worker
   can cause more of them; counted in, a busy day would leave the owner without the news they wait for most.
6. **She hears of an end once.** The idle desk says nothing of a worker that stands where its task ended, or whose stop is owed, where she is told of that end. What the worker does after a new prompt is news again.
7. **Told means that her log shows that she took it.** That event goes on the record as soon as it is seen (`TaskInfo.toldIn`). A note she never took, or whose turn broke off, is typed again after 1 and 5 minutes, then given up and logged. A session that takes
   her place is told only of what the one before did not hear to its end.
8. **What she said of ended work is a value of its own** (`endedWork` of `GET /api/lysica`): the first words she said after each such note, whatever she answered since and in whichever session, until the owner saw them. `lastReply` stays what it was: ADR-032 (5) promises
   the unread mark for her answer to an outside event, and a page reads from it that the log was restored.
9. **Seen only moves forward,** and never past the end of the log (`lysica.seen`, `packages/hub/src/api/state.ts`). So what one device showed no other shows again.
10. **Hub and page go by one rule** for an end the owner has yet to see (`endUnseen`, `packages/protocol/src/told.ts`), and `GET /api/tasks?unseen=1` gives those tasks.

## Alternatives rejected
- **A third way of telling her,** beside the two: three queues can type over each other. **One general teller for all three:** what is owed, when it is over and what counts as new differ in each; what is the same is in `notes/`.
- **A list of ended tasks in `db.state`:** a second record beside the task, and a hub that dies between the two writes loses an end or tells it twice.
- **`lastReply` passes over her answers to outside events** (the roadmap task's pointer): her answer to an event would lose its unread mark, and only one sentence on ended work could wait.
- **A card for each failure:** the owner would decide what she can decide. **A push to the phone:** H-19.
- **A note for each task:** three that end together would cost three turns.

## Consequences
- Each note is a turn of hers over her whole conversation: up to 60 more a day, and one more for each that has to be typed again.
- **She may say what the owner knows:** one she followed in `fleet_wait` is in the note too. The note asks her to leave that out; nothing checks it.
- What she says is hers: the note has no outside word, but she reads the brief or the worker before she speaks, so her sentence can hold what they say. She may also say nothing of one; its card (AC-5) will be there still.
- A worker the owner kept for themself, at the stop where its task ended, is in no note about idle workers until it is given something new.
- **A hub put back to an older release** writes no `told_in`: what ends under it is told by no later one either.
- Given up after three typings, the tasks count as told by the event that says so. The owner sees their cards until they next see a reply of hers.
- An answer she was interrupted in, with nothing said, leaves the first words of her next turn for the sentence.

**Wrong if:** a task she filed ends, she is awake, between turns and not written to for a minute, and her log has no note with its number; or a number is in two notes whose turns both ended; or a word of a brief, a folder or a computer is in one; or a sentence shown
on one device is given to another after the first said that it was seen.
