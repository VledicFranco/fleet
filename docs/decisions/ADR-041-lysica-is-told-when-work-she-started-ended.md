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
- **A worker stands still as its task ends**, for up to 30 seconds until Fleet stops it (A-24), or for good where Fleet leaves it running: the owner wrote in it, or refused its result or its retry. The idle desk would tell of it too.
- **A reason can hold a computer's words** (`deadline: it never had room (…)`), and a brief anyone's.
- **Her last reply is one value** (`packages/hub/src/store/db.ts`, `lastReply`). A note about outside events can come right behind the one about ended work, and her answer to it takes that place.
- `lysica.seen` is the newest reply of hers the owner saw. A page read the hub's value before it wrote its own (`packages/web/src/data/saved.ts`, `send`), and the hub took any. So two devices close behind each other, another client, or a number from another log could
  still take it back or run it ahead.
- At most 60 tasks a day are filed, 8 at once (`packages/hub/src/rules/tasks.ts`, `TASK_LIMITS`).

## Decision
1. **What she is owed is on the task's record** (`told_in`), written in the same step as the end: nobody is told (no value), she is still to be told (0, or below it once given up: 7), or the event that told her. No value is what
   a task has that ended before this release, was canceled, was filed by the owner or is a routine's run (its key begins `routine:`, which no request may use). So nothing has to know when the release first ran.
2. **One note for all of them,** 30 seconds after the first end she was not told of, by the queue the two others use (`packages/hub/src/tasks/told.ts`).
3. **The note has numbers, outcomes, tries and closed words only** (`packages/hub/src/tasks/words.ts`): what failed first, twenty by number, the rest counted, «confirmed by the owner» where they did.
   It asks for one short sentence each: what the owner has now, or what is missing and what she does about it; and to leave out what they know already. Where the same work failed twice it has her ask the owner instead of filing it a third time.
   Where a note before it was typed for one of these ends, it says that some may be a repeat and has her look in `fleet_tasks` and in the briefs of the newer ones before she files one again.
4. **A failure is hers first.** No card of Fleet's, no colour that calls the owner. She decides what to do about it and says so.
5. **These notes are not among the 12 and 60, and wait for neither them, her account's percentages nor the switch for idle workers.** One is made for a task she filed that ended, so no sender from outside and no worker
   can cause more of them; counted in, a busy day would leave the owner without the news they wait for most.
6. **She hears of an end once, and of a worker left standing all the same.** The idle desk says nothing of a worker whose task ended while its stop is owed, until she was told of the end, and for the ten minutes she then has to take a step. One that still
   stands there after that was left running, which is news of its own: she is told of it as of any other, and then the owner is asked (ADR-038). So is, at once, one whose end she could not be told, and one that was given a new prompt.
7. **Told means that her log shows that she took it.** That event goes on the record as soon as it is seen (`TaskInfo.toldIn`). A note she never took, or whose turn broke off, is typed again after 1 and 5 minutes, then given up and logged.
   - **The three tries are each end's own.** One that comes while notes on others do not go in is told within its minute, and those go along.
   - **Given up is not told:** `toldIn` stays null, so the owner sees its card, and it goes along in the next note. Where her turns broke off, as while the network is away, it is typed once more for each turn of hers that ended since. Where nothing says that she
     took a note, nothing would say it of the next, so it waits for the next task that ends.
   - **Broken off is also a turn whose claude ended or was replaced,** by a crash, her sleep or a move to another account, where Fleet did not have her go on (`packages/hub/src/notes/turn.ts`, for all three tellers). Where another prompt came after the break, what Fleet has her go on with is that one's turn, not the note's. What a restart of her computer cut stays ADR-035's. The end of a later turn does not count for it.
   - A session that takes her place is told only of what the one before did not hear to its end, with three tries of its own.
8. **What she said of ended work is a value of its own** (`endedWork` of `GET /api/lysica`): the first words she said after each such note, whatever she answered since and in whichever session, until the owner saw them. Where she took any other prompt before she said a word, but one of Fleet's that has her go on, there are none: what she says then may be about that. `lastReply` stays what it was: ADR-032 (5) promises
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
- Each note is a turn of hers over her whole conversation: up to 60 more a day, and more for those that have to be typed again.
- **A chain of failures can run unseen:** she files the failed work again, and its end is the next note. The note has her ask the owner after two failures, which nothing enforces; what bounds it is the 60 tasks a day, the owner's own among them.
- **She may be told of one end twice,** where the owner has her go on with it in their own words. A limit breaks her turn on the note off, no other account is free, and hours later they write «continue»: her log does not tell that from any other
  prompt, so what she says then is no answer to the note. It is in her last reply alone, and the note goes in again. The same where she went on with the note though the owner had asked something else after it broke off. Twice is the safe side of never. What it could cost is the work filed twice, so
  the second note says that it may be a repeat (3); nothing enforces that she looks. Her sentence to that one is what the page has as her answer, also where it is only that the owner knows already.
- **She may say what the owner knows:** one she followed in `fleet_wait` is in the note too. The note asks her to leave that out; nothing checks it.
- What she says is hers: the note has no outside word, but she reads the brief or the worker before she speaks, so her sentence can hold what they say. She may also say nothing of one; its card (AC-5) will be there still.
- A hint the owner typed into a worker is no wish to keep it: after their half hour and the notes of ADR-038 they get its card, as before this.
- **A hub put back to an older release** writes no `told_in`: what ends under it is told by no later one either.
- Where nothing says that she takes notes at all, what is given up waits for the next task that ends, or another session of hers; the owner sees its card until then.
- **An answer the owner interrupted before a word of it is not asked for again.** So a failure may be said by nobody: she has read the note, and its card goes back to an ordinary one with the next reply of hers the owner sees. The same where she ends her turn on a note without a word, and where a restart of her computer cut that turn and she never goes on with it: the note counts as told once she rests, also while the owner is asked on a card whether she goes on, or after a turn on something else they wrote first (ADR-035 then leaves that work). To type it again there could set work going that a card holds, or tell her twice of what she goes on with. Not so where her conversation was gone after that restart, or where an error or another start of her claude came before a turn of hers ended or she rested: then her turn on it broke off (7), and it is typed again.
- A prompt nobody sent through Fleet (a task of hers in the background reports, keys in her terminal) ends the search for her sentence too. It is then in her last reply alone.
- **The page half must mark a reply as seen only while somebody can look at it.** Today an open conversation marks each as it arrives (`packages/web/src/lysica/LysicaView.tsx`), and since seen no longer goes back, one left open at home would take the sentence from the phone.

**Wrong if:** a task she filed ends, she is awake, between turns and not written to for a minute, and her log has no note with its number; or a number is in two notes whose turns both ended; or a word of a brief, a folder or a computer is in one; or a worker left running as its task ended stands there for two hours, while she is awake, free and under ADR-038's limits, with nobody told or asked and no word of the owner's in it; or a sentence shown
on one device is given to another after the first said that it was seen.
