# ADR-032 · Fleet tells Lysica that outside events wait, by count and source, once for each that is new, and her answer to that is not read out

- **Status:** Accepted with the owner's yes to the push that brings it to main. That yes covers three things, to be named in the request:
  this record, which takes back a sentence the owner accepted in [ADR-020](ADR-020-one-door-for-what-happens-outside.md) (§9), the lines on it in
  the threat model (T-9, T-10), and «of what kind» in E-12's AC-1 built as «from which source».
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
2. **Once for each that is new, and rarely.** What arrives within 30 seconds is one note, of all that waits. No other goes in until an
   event newer than the last note's waits: not for time gone by, a decision, a restart, a release or a rotation. A session that takes her place,
   whose conversation holds no note, is told once. A sender that keeps on brings at most one note for each turn of hers, 15 seconds after it, and none once
   its part of the queue is full (100, and the mark that says so: ADR-020 §6).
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
- **A note for each event:** a busy sender would then keep her at work without end, on the owner's tokens.
- **Counting the owner as typing in her session (`markHuman`) for what they write on a page:** that also holds back her keeper, tasks and answers to cards.
- **Reading every answer aloud, as before:** she would speak in the room because a stranger's build failed.
- **A limit of notes an hour:** the queue's own limits bound it already. If it costs too much, that is E-2's to settle, with the owner's rules.

## Consequences
- **Text from outside now has a say in when she works,** though never in what the note says. What an event asks for still meets the fence, her
  charter and her limits, and until A-2 no gate (ADR-020, Consequences). The owner's condition there stands: no outside webhook before A-2.
- Reading and settling them is a turn of hers for each note, on the account she runs on.
- **A question about money is asked in her conversation, not on a card** (V-8). Asked in an answer to such a note, it is a dot on her portrait and not said.
- **Out of usage, she may hear of it late:** a session at its limit stays `limited` after the reset until somebody prompts it. An answer to
  a card waits the same way. The mending belongs to the node, for both.
- An old page, open since before this release, does not say that the owner writes. Reloaded, it does.
- Whoever has the owner's cookie can hold these notes back by saying that the owner writes. They can do more than that already (ADR-013).

**Wrong if:** a word an event's sender wrote is found in a prompt Fleet typed; or a second note comes while no newer event waits and the first was
answered; or one goes in ahead of words the owner was writing to her on an open page less than ten seconds before.
