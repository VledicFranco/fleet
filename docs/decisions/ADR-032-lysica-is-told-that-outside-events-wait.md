# ADR-032 · Fleet tells Lysica that outside events wait, by count and source, once for each that is new, and her answer to that is not read out

- **Status:** Accepted 2026-12-23 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them; E-12 was built on the
  owner's go of 2026-12-22. It takes back a sentence of [ADR-020](ADR-020-one-door-for-what-happens-outside.md) (§9), and builds «of what kind» in E-12's AC-1 as «from which source». The owner
  was not asked about what the notes can cost (Decision 2), so the threat model's T-9 cites no acceptance of it: **a limit by the hour comes before the first outside webhook.**
  That limit came with [ADR-038](ADR-038-lysica-is-told-when-a-worker-stands-still.md) (7), 2026-12-26: 6 notes about events an hour and 30 a day, of 12 and 60 in all. What Decision 2 says of no limit was true until then.
  **Amended 2026-12-27 by [ADR-041](ADR-041-lysica-is-told-when-work-she-started-ended.md):** notes that her own tasks ended use the same way and are not among the 12 and 60; and what she said of ended work is kept apart from her last reply, so her answer to an event covers it no more. In (4) a turn also broke off where her claude ended or was replaced in the middle of it and Fleet did not have her go on, and the end of a later turn no longer counts for it.
- **Date:** 2026-12-22
- **Decided by:** an agent, for task E-12 (issue #339)

## Context
- ADR-020 §9 said «An event never becomes a prompt», and its Consequences that an event can wait for hours. The owner's task
  E-12 asks that she is told within a minute, between turns, with none of an event's text.
- An event's kind is its sender's own word: a webhook's `type` is kept as it came when it is one token (`packages/hub/src/webhook/source.ts`).
  `delete.the.backups` is such a token. A source is the component's name and what the owner called the sender, joined by the hub.
- A note of Fleet's own (`packages/hub/src/fleet/note.ts`) goes in only while she is idle, the owner is not typing in her
  terminal and her prompt box is empty. It knows nothing of what the owner writes on a page, where they mostly do.
- Each note is a turn of hers, so it costs her account tokens. The page read every new reply of hers aloud.

## Decision
1. **She is told how many wait, from which source, and up to which event** (`packages/hub/src/events/words.ts`). The function that writes the
   note is handed sources and counts, nothing else. This replaces ADR-020 §9: an event still never becomes a prompt, that one waits does.
2. **Once for each that is new.** What arrives within 30 seconds is one note, of all that waits. No other goes in until an
   event newer than the last note's waits: not for time gone by, a decision, a restart, a release or a rotation. A session that takes her place,
   whose conversation holds no note, is told once.
   - **What it costs:** a turn of hers for each note. One session never gets two within 30 seconds, nor one within 15 seconds of a turn of hers. **Nothing else
     limits how many there are in an hour or a day.** Measured on the hub with a moved clock (`packages/hub/src/events/telling.test.ts`), one sender, what each note told of settled in its turn: 90 notes an
     hour with an event every 20 seconds and turns of 20; one for each event, so 60 and 30, with an event every minute or two; 120 with turns of no length, the most there can be. The queue's limit (100 for each source, ADR-020 §6) counts
     what waits, so it stops the notes only where she settles nothing.
   - **Today it is a few turns a day:** the only sources are the owner's own schedules, each at most once a day, and the weather, about one event every two hours at most for a threshold. An
     outside webhook waits for A-2 (the owner's condition in ADR-020, which no code holds).
   - **Since 2026-12-24 there is one source more** (V-13, `packages/hub/src/reminders/`): the workstreams that come back, because the day one waits for has come or nothing was written on it for 3 whole days.
     All that comes back on one day comes as that day begins for the owner, or as the hub starts after it, so it is one note a day at most, but for one more on a day the owner's time zone changes, for each day
     she sets that has already come, and about every 90 days for one still untouched, whose silence the door has then forgotten.
3. **After the owner's words.** She has been between turns for 15 seconds, and no page said in the last 10 that the owner writes or
   speaks to her (`POST /api/lysica/writing`, the owner's alone). A page says so every 4 seconds while the microphone is on or what was said is written down, and
   while words that changed in the last 2 minutes stand in a box of hers on a page that is looked at. It holds back these notes only: the owner's
   answer to a card goes in as before.
4. **Whether she had it is read off her session's log**, not off the typing. A note she never took, or whose turn an error broke off, is typed
   again a minute later and then five; then it is given up, which the log says. One she was interrupted at is not.
5. **Her answer to such a note is not read out nor laid over the canvas.** Nobody asked for it. It is in her conversation, marked unread. The note and her
   charter say so to her, and that what only the owner can decide is asked as always: on a card. News of a release and answers to cards stay aloud.

| What happens | What becomes of the note |
|---|---|
| the hub dies or is replaced as it goes in | the next hub asks her log, and types it again only if she never took it |
| two hubs run during a release | only the one that has the port tells her (`serve`, `standby`) |
| she sleeps, starts, is at a question, or her computer is away or takes a release | it waits; what she then gets is of all that waits by then |
| her account is out of usage | it waits until her session is idle again. Nothing makes it so when the limit resets: see Consequences |
| words stand in her prompt box | it waits until they are sent or cleared, and the log says why, once |

## Alternatives rejected
- **The kind too, as the criterion's words say:** a stranger would put a word of their choice into a prompt of Fleet's own. A list of kinds Fleet
  knows would say nothing the source does not, and each new source would have to be added to it.
- **A note for each event:** a burst would then cost as many turns as it has events.
- **Counting the owner as typing in her session (`markHuman`) for what they write on a page:** that also holds back her keeper, tasks and answers to cards.
- **Reading every answer aloud, as before:** she would speak in the room because a stranger's build failed.
- **A limit of notes an hour, or a pause that grows while notes follow each other:** past it she would hear later than the minute E-12's AC-1 promises, and no source of today comes near one.

## Consequences
- **Text from outside now has a say in when she works,** though never in what the note says. What an event asks for still meets the fence, her
  charter and her limits, and until A-2 no gate (ADR-020, Consequences). The owner's condition there stands: no outside webhook before A-2.
- **A steady sender could use up the account she runs on,** day and night (Decision 2), and what the owner sends her during such a turn she reads when it is over. So a limit is chosen
  before the first outside webhook is connected, with AC-1's minute given up past it.
- **A question about money is asked in her conversation, not on a card** (V-8). Asked in an answer to such a note, it is a dot on her portrait and not said.
- **Out of usage, she may hear of it late:** a session at its limit stays `limited` after the reset until somebody prompts it. An answer to
  a card waits the same way. The mending belongs to the node, for both.
- An old page, open since before this release, does not say that the owner writes. Reloaded, it does.
- Whoever has the owner's cookie can hold these notes back by saying that the owner writes. They can do more than that already (ADR-013).

**Wrong if:** a word an event's sender wrote is found in a prompt Fleet typed; or a second note comes while no newer event waits and the first was
answered; or one session gets two within 30 seconds; or one goes in ahead of words the owner was writing to her on an open page less than ten seconds before.
