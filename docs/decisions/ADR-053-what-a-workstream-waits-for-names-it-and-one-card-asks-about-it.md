# ADR-053 · What comes from the source a workstream waits for names that workstream; one card at a time asks about it; a domain sets how long it may be quiet

- **Status:** Accepted 2026-12-31 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. It amends [ADR-020](ADR-020-one-door-for-what-happens-outside.md) in two
  points: attaching an event also writes it on the workstream's timeline, and an origin may say that it is listed for its problem alone.
- **Date:** 2026-12-31
- **Decided by:** an agent, for task V-17 (#360), from a design that another agent attacked before it was built.

## Context
- **A workstream waited in words alone.** `waits {kind, what}` said «the result of the build», and only a day brought it back (V-13). When the build answered, Lysica had to
  remember which matter had waited for it, or the owner asked «any news?».
- **`attached` left no trace where she reads.** The event's own row named the workstream; its timeline said nothing, unless she wrote it there in a second call.
- **Two cards about one matter could wait at once,** with different advice, each final at the first tap. [ADR-042](ADR-042-one-question-about-one-worker.md) settled that for workers only.
- **Three whole days without a word brought any workstream back** (`QUIET_DAYS`, `packages/hub/src/reminders/rules.ts`). For a matter that moves once a week that is a reminder with nothing in it, each one a turn
  of hers and sometimes a card.
- Two hubs share the records during a release (ADR-016), so a record grows by optional fields only: a new value of `WAIT_KINDS` would make it unreadable to the hub before.

## Decision
1. **A wait may name the source it hears by:** `waits.on`, `source:<id>`, beside any kind, a day too. It is one of the sources set up on this hub (404 with the list otherwise): one misspelt would be waited
   for in silence. The source by which a workstream comes back (`workstream.*`) is none, nor is `clock.file`, which only says that the clock's file has a mistake.
2. **The hub names the match, and does nothing by it.** An event that waits is given with the open workstreams that wait for its source, by their ids. That is worked out at each read and kept nowhere, so a wait that is
   set after the event came still meets it. Equal ids prove neither who wrote it nor that this is the answer: they are no leave for anything. No word of an event is ever compared with anything.
3. **Lysica attaches it, and the hub writes it on the timeline, once:** its source and its summary, by the hub (`source: fleet`), marked `outside`, with the event's id. Both or neither: a timeline that is full refuses, and
   the event goes on waiting. An event by which the workstream itself came back is attached as before and not written. The entry stays if the decision is changed later.
4. **The wait ends when she sets the next step,** never by the hub. A to-do that keeps its day on a new step keeps the day alone.
5. **One open card for each workstream, whoever asks.** A card may name the workstreams it is about (several: one card may ask about three to-dos). While it waits, another that names one of them is refused (409) with every such
   card and what it is about. What counts is what a card names, never its words. Her tool has to say it each time, `[]` for none: a rule she can forget to set off is none.
6. **The ids change nothing about whose answer counts.** A question is the same by its words, as before (`asksThis`, `packages/hub/src/cards/rules.ts`), so a no of the owner's to it still holds a standing rule back when it is asked
   about another workstream. An act that a rule covers is done without a card, so nothing holds it back.
7. **A domain may set its patience:** `quietDays`, 1 to 90 whole days, in the owner's domains file. A workstream goes by its own domain, never by its parent's; without one it is three days.

## Alternatives rejected
- **The hub attaches by itself what matches:** any build would then be written on every workstream that waits for one, and whoever can reach a sender would write on the timelines of their choice.
- **A match by the words** (a subject, a name, a number in the text): the sender chooses those.
- **`about` on an event, by the ids of contacts, and a column for it:** nothing sets it before a mailbox or a chat brings events (E-4, E-7), so it would be built ahead of need. `on` is an `EventRef`, so a wait
  can name another kind of thing later without a new field.
- **Ending the wait as the event is attached:** the one attached may be only the first of what she waits for.
- **A second card that takes the place of the first:** what the owner is reading would leave under their finger. That is a task of its own (W-3), and only where she asks for it.
- **Merging two cards on the page:** the hub knows from one field what the page would guess.
- **Patience on each workstream:** one more thing to set at every opening. A domain is set once, by the owner.

## Consequences
- **Triage now writes outside text on a timeline without passing the provenance gate** (ADR-020 left it out of the gate because it changed the event's own row alone). It is written by the hub and marked, never `last`, so no list
  returns it, and `fleet_workstream`, which shows it, counts as reading outside text. It raises no trust in anything. What she then does passes the gate.
- A source is a sender, not a subject: with one sender for ten builds, each of the ten names every workstream that waits for it, and she tells them apart by reading.
- A source that is taken away after a wait was set brings nothing more: the workstream comes back by its silence.
- A question she words as being about no workstream is unknown to the rule. Nothing checks her words.
- A card that waits for four weeks holds back every other question about its matter that long, a new day of a to-do on it included. She then tells the owner in the conversation what is new, and attaches the event that made her
  ask. She does not card it to the card that waits: the hub takes a card back with its to-dos only while nothing but their days is carded to it (A-13, `packages/hub/src/reminders/cards.ts`), so a reminder the owner answered by
  voice would stand for its four weeks. For the same reason a to-do's day is carded only to a card that asks whether it is done: any other question would go as the to-do gets another day.
- **Undone by a revert.** Every new field is optional, and a hub from before keeps those of a workstream. Two things to know: such a hub drops the ids of a card it writes back, so a second card may then come; and it **does not
  start with a domains file that has `quietDays`**, so that key is written once this release has stayed and is taken out before going back.
- Not measured: how often she names the right workstreams on a card, and how often a source's event is what was waited for.

**Wrong if:** an event that no one attached is on a timeline; or two cards wait that name the same workstream; or an event's words, and not its source, decide which workstream is named with it
(`packages/hub/src/events/desk.test.ts`, `packages/hub/src/cards/hers.test.ts`).
