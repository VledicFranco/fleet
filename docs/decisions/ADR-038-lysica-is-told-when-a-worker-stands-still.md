# ADR-038 · Lysica is told when a worker stands still, and decides its next step by preferences the owner said yes to

- **Status:** Accepted 2026-12-26 by Lysica, on the owner's word of that day: «decide for me and make it build it and deploy it, and you validate it». She chose what this ADR recommended
  (Answers, below). The numbers of Decision (7) are looked at again after a week of use. It amends [ADR-008](ADR-008-lysica-is-the-supervisor-and-always-awake.md)
  (what wakes her) and share the mechanism of [ADR-032](ADR-032-lysica-is-told-that-outside-events-wait.md). It changes nothing in ADR-024, ADR-029 or ADR-030.
  **Amended 2026-12-27 by [ADR-041](ADR-041-lysica-is-told-when-work-she-started-ended.md):** a note tells her that a task of hers ended, outside the limits of (7), and she is told nothing here of a worker that stands where such a task ended until ten minutes after that note: one that Fleet left running is then told of as any other.
- **Date:** 2026-12-26
- **Decided by:** Lysica, for the owner. Written by an agent on the owner's request: «Improve Fleet, so that Lysica gets prompted whenever a worker goes idle, so that you can
  pick decisions for me and you never let a session go idle in vain. Also this should be trainable: how I prefer you manage the sessions.»

## Context
- **Nothing tells her that a worker stopped.** She learns it only inside `fleet_wait`, 10 minutes at most a call (`packages/hub/src/rules/wait.ts`, `MAX_WAIT_MS`), or when she
  looks. While she waits so she is busy, and no note of Fleet's goes in (`packages/hub/src/fleet/note.ts`, `noteRefusal`).
- **A note path exists:** typed only while she is idle, the owner is not writing and her box is empty; gathered, told once, and checked in her session's log
  (`packages/hub/src/events/telling.ts`). It has no limit by the hour, and ADR-032 wants one before the first outside webhook.
- **Some workers have somebody deciding already:** a task's worker is checked and stopped by the hub (`packages/hub/src/rules/tasks.ts`), a session at its limit is moved
  where it rotates by itself (`packages/hub/src/fleet/rotation.ts`), and work a restart cut goes on or is asked (ADR-035).
- **At its limit a session stays `limited`** after the limit resets, until somebody prompts it (ADR-032, Consequences).
- **What she starts she may only observe.** The hub gives every session she spawns the grant `observe` (`packages/hub/src/api/sessions.ts:119`). Unless the owner's switch
  «drives every worker» is on, a follow-up of hers becomes a suggestion they must tap, and ending a worker is refused (`packages/hub/src/rules/arbitration.ts`).
- **What she learns from the owner today is mostly lost to her next conversation.** A fact she keeps is trusted no more than her conversation, and one read of a worker makes
  that `untrusted`; the digest leaves such facts out (`packages/hub/src/digest/records.ts`, `digestSections`). Any note of Fleet's makes it `untrusted` too
  (`packages/hub/src/rules/supervisor-gate.ts`, `promptIntegrity`). So a preference kept in the middle of her work would not come back.
- A fact the owner keeps is `principal`, she cannot replace or forget it (409), and one of hers that names the owner as its source must quote words Fleet recorded from
  them (`docs/spec.md`, «Memory»). No page lists facts yet (A-11).
- None of the repository's documents names a roadmap task for this. The nearest are E-2 (rules that act on outside events) and A-11 (the memory page). GitHub was not asked.

## Answers
1. **Who wakes her:** her own workers at once, a session the owner was writing in only after 30 quiet minutes (2, 3).
2. **«Drives every worker»** is better on for this, but that switch is the owner's alone: it stays as they set it, its default too, and with it off her follow-ups are suggestions (8).
3. **A preference counts after one tap of the owner's** (10).
4. **At most 12 notes an hour and 60 a day,** fewer as her account runs low, and a switch on her page that ends all of it (7). Looked at again after a week.
5. **The gate (A-2) is left as it is.** Today it writes down what it would hold and holds nothing (`packages/hub/src/api/common.ts`, `shadowGate`). Which follow-ups may pass once it holds is a decision of its own, not made here.

## Decision
### A. She is told
1. **A component of its own, not the event door.** `packages/hub/src/idle/` looks at the hub's own sessions. A worker that stopped is no outside event: its state is known, it
   settles itself when the worker goes on, and a second record of it could only disagree. What ADR-032 built to tell her is taken out of `events/` into `packages/hub/src/notes/`
   and used by both, so they share one queue and one limit.
2. **What wakes her:**

| A worker is | She is told | Not where |
|---|---|---|
| `idle` after a turn | after 60 s | its task is still active, or its first prompt has yet to go in |
| `awaiting-permission` | after 30 s | (a task's worker too: its question is nobody's yet) |
| `limited` | after 60 s; again once its account's limit is over or another account has room | it is being moved to another account |
| `gate`, `exited` | never: a login or a folder's trust is the owner's alone, and an ended one does not wait | |

   In no state is she told of a session that a card, a suggestion or cut work already waits for, nor of a login, a probe or herself.
3. **The owner's own conversations come later.** Where the last words in a session were the owner's (a prompt or keys), she is told only once they were quiet there for
   30 minutes. Before that they are reading or thinking, and a prompt of hers would be in the way.
4. **What the note says:** how many stand still, and for each its id and state, eight at most and then a count. No name, folder or word of a worker (ADR-024). It names the tool
   `fleet_idle`, which answers with each one's state and since when, whether something it started still runs, what she may do there, how many rounds are left (6), and the owner's
   preferences (9). A worker's words stay behind `fleet_last_message`. Her answer to the note is not read out, as in ADR-032.
5. **Each one ends in a step, and the hub sees it in its own records:** a prompt, an answer, a handoff, an end, a card or a suggestion. The one step it cannot see is «leave it»,
   so there is one tool for that: `fleet_idle_leave`, for 1 to 24 hours, with a reason from a closed list (`owner-goes-on`, `waits-for-other-work`, `still-running`). One she was
   told of and took no step on within 10 minutes is told once more, then the owner is asked (6).
   Her charter gains: read before you decide; a task that passed its check is done, anything else is done only by what you saw; end a worker of yours that is done; after starting
   work end your turn instead of waiting in `fleet_wait`, as Fleet tells you.
6. **It cannot loop.** A **round** is one time she is told that a worker is idle. After five rounds with no word of the owner's in that session, the hub tells her no more of it and asks the
   owner with one card (go on for five more · end it · leave it). Being told again after «leave it» is a round too. At most three such cards wait at once. The counts are in the
   hub's file, so a restart or a release begins none anew.
7. **What it may cost.** One note tells of all that stand still by then. At most one in 5 minutes (one in 1 minute where a permission waits), 12 in an hour and 60 in a day; past that they
   wait for the next one, and `fleet_status` says so. While her account has used 80 % of its 5-hour or 90 % of its weekly limit, she is told of permissions only. A switch on
   her page, the owner's alone, turns all of it off.
8. **No wall moves.** The note gives no power. Observe-only stays a suggestion, a human typing wins (409), her keys go where ADR-029 lets them, a yes needs a question she
   read (ADR-024), and what is destructive or outward-facing is asked. First answer wins where the owner taps a permission meanwhile.

### B. She learns how the owner wants it
9. **A preference is a fact** of the kind `preference` with the reserved subject `workers`: at most 20 that stand, 200 characters each. No new store: facts have their author, source,
   quote, history and undo already. Only those **the owner's credential kept** are given to her as preferences, all of them, with every `fleet_idle` and in a section of their own in the digest.
10. **Three ways in, all from the owner:**
    - they write one on her page: it counts at once;
    - they say one to her: she keeps it as a proposal, with their words quoted. The hub refuses one on this subject without a quote of theirs. It counts from their one tap, by which the
      same words are kept as theirs in its place;
    - they decide the same way three times running about one kind of step (a closed list: go on, answer, hand off, end, leave) in one domain, by cards, suggestions or by undoing what she did: the hub
      proposes it in words of its own. «Not now» holds for 30 days.

    A worker's answer, a page, a mail or an event proposes nothing.
11. **The owner sees them in one list** on her page: the words, what each rests on, since when, and the proposals. One tap changes one or takes it back. Asked by voice, she stops going by it in that
    conversation and proposes the change; the tap makes it last, as dropping an «ask me before» would let her do more.
12. **How she weighs them:** one that says to ask first wins over one that says to go on; else the newer wins. When she acts on one she says which.
13. **A preference chooses among what she may do already and never adds to it.** Nothing in arbitration, the gate or the standing rules reads it. «End workers idle for more than an hour» holds for workers
    she may end anyway. Where the owner would have to be asked first it needs a rule of ADR-030, whose least is 12 hours: she says so and offers that rule.

## Alternatives rejected
- **The event door (ADR-020):** its records are outside text that she must triage. Each stop of a worker would be a row, a decision and a log line, stale as soon as the worker goes on, and a burst would fill
  the queue that mail and webhooks need.
- **A note for each worker at once:** ten workers that stop together would cost ten turns.
- **She stays in `fleet_wait`:** it follows one worker, keeps her busy so that no note goes in, and ends with her turn.
- **The hub types «continue» by itself:** it cannot tell done from stuck. It would have finished workers go on for ever.
- **A small model decides first, she only hears the rest:** a second decider with neither the owner's words nor her memory. Worth another look if the measured cost is too high.
- **Preferences as typed settings** (`endAfterHours: 1`): the hub could enforce them, but «always review before a PR» fits no field. What must be held is a standing rule, and that list stays closed.
- **What she keeps counts at once, without a tap:** she would nearly always write it after reading a worker, so a worker's words could become a standing order in every later conversation. ADR-022 keeps exactly that out.

## Consequences
- **Her account pays for each note:** a turn over her whole conversation, whose length costs more than the note. Fleet records no tokens for a session, so what it costs is **not measured**: the limits of (7)
  bound turns, not tokens. The notes and steps are counted per day beside her account's usage, and the numbers in (2), (3), (6) and (7) are proposals until a week of that.
- **With «drives every worker» off, this adds taps:** nearly each idle worker becomes a suggestion. The feature saves screen time only with it on.
- **More happens with nobody looking.** A worker's words can steer her (T-3 of the threat model), and now she reads them unasked, day and night. What holds is her charter, the walls of (8) and the
  limits; the threat model gets this case in the same change that builds it.
- **Enforcing the gate (A-2) as it is planned would undo most of this.** The note, and reading a worker, each make her conversation `untrusted`, and a write from there would go to the owner. Whoever builds A-2 has to
  settle which follow-ups inside the owner's own brief may pass. That is the owner's decision, and not made here.
- **A preference is read by a model, not enforced.** She can miss one. A promise that must hold needs a rule or a wall.
- **Whoever is inside the owner's private network can keep or confirm a preference in their name** (ADR-013), as they can answer a card. It adds no power (13), and the owner sees it in the list.
- A worker whose own background command still runs is idle for Fleet. `fleet_idle` says that something runs, by what it takes of the processor: one that waits quietly does not show.
- A worker the owner left on purpose is told of after 30 minutes. «Leave it» holds for a day at most, so a session kept open for weeks comes to a card after its five rounds.
- Asleep, or with no account left, she decides nothing: the owner's tray shows permissions and limits as today, and an idle worker waits.

## How it is built
Built in one change, on the owner's word above, with no roadmap task: GitHub was not asked. The three phases, each of use alone:
1. **Told (A).** `hub/src/notes/` (out of `events/telling.ts`, whose tests stay as they are) · `hub/src/idle/`: `rules.ts` (who stands still, rounds, limits; pure), `words.ts`, `desk.ts` (`serve` to `standby`),
   README · `hub/src/api/idle.ts`, a line in `features.ts`, `parts.ts` · `protocol`: `IDLE_NOTE`, the shapes, `fleet_idle_leave` in `STATES_ONLY_TOOLS`; `fleet_idle` is counted by the hub as `fleet_digest` is ·
   `mcp/src/idle.ts` · the charter · web: the switch, and the note among the answers nobody asked for (`lysica/chat.ts`) · `docs/spec.md`, the threat model.
2. **Preferences (B, but for learning from decisions).** `hub/src/idle/preferences.ts` over `@fleet/memory` (the tap is `remember` with `replaces` and the source named again: without it the store gives back the proposal as it stood) · the check on the subject `workers` in `hub/src/api/memory.ts` · the digest's section · the list on her page, which A-11 can take over.
3. **Learning from decisions.** A closed `step` on her cards about a worker · counting in `hub/src/idle/` · the proposal, with «Not now» as in `standing-rules/`.

**What was settled as it was built:**
- The limit by the hour and the day is one for both kinds of notes, and it is the limit ADR-032 waited for. News from outside gets at most half of it (6 and 30), so that no sender can keep her from hearing of her workers. The other way round nothing is kept back: on a day with 60 notes about workers an event waits for her digest or for the next day's notes.
- A tap on a suggestion of hers is a word of the owner's for the rounds: they looked there. For the 30 minutes it is hers, as the words are.
- One the owner dismissed settles that stop: neither she nor they are asked again until the worker went on and stopped anew.
- The question is asked once and stays open while its worker goes on by itself and stops again; a word of the owner's or hers there that has it go on, or its end, takes it back. It asks about one that is idle, so she is told of a permission or a limit there as ever. New work of hers that took the question back, or that she gives it once the question is over, has her told of its next stop, one round at least, however many there were.
- «End it» on the hub's card is done by the hub as soon as the worker stands still, at its limit, a permission or a gate too, where no word of the owner's or hers there had it go on since they were asked: they chose its end. What is in its way is waited for up to ten minutes from when it is seen, but its computer, and the owner's hold of the browser it works in (ADR-040), for as long as they take; where it was not done then, she is told of the worker anew and that they chose to end it, and may do so whoever started it. Of a gate she is never told, so one that comes to a gate by then is ended there, where the owner said nothing there after that, nor on another card about it but to end it too; where they chose its end on a card of Lysica's too, only until she is told of it again or leaves it. «Go on» and «leave it» hold whatever it did meanwhile.
- No note tells that a task ended or that a worker exited: her charter has her look for those (`fleet_tasks`, `fleet_wait`). (Since ADR-041 one tells that a task she started ended.)
- What (13) says of ending holds by who started the worker: `fleet_idle` says that, and which are hers to end. One that had ended and the owner handed on is started by them; one she hands on stays whose it was. The others take the owner's yes on a card or a rule of ADR-030; her charter and the tool say so, and the hub refuses none that «drives every worker» allowed before.
- The tap on a proposal carries what the owner read of it, also which one of theirs would go; where that reads otherwise by then it is refused.
- Of the decisions of (10) each no counts. A yes counts for nothing to a worker's permission question, so the hub never proposes that she answer those by herself; nor where the card named an act no rule may cover (money, a message, a login, what cannot be undone), nor to ending a worker she did not start. A card to have one go on that names no act counts, and so does a suggestion, whatever was in it: so the words the hub proposes for that name what still takes the owner.
- Her ten minutes for a step begin when her turn on the note is over. The owner's answer to a card of hers about a worker is their word there.
- The hub's card holds back no standing rule, so what ADR-030 grants goes on; «leave it there» is a word against one, until the owner writes there.
- One at its limit is no round and makes no card: there is nothing to decide until there is room.
- A note she never took, or whose turn broke off, is no round.

**What proves it** (unit tests on a moved clock, and `packages/e2e/tests/idle.spec.ts` against fake-claude; no gate is added or loosened):
- a worker that stops is told of within 2 minutes while she is free; ten that stop together are one note; planted words in a worker's name, folder and answer are in no note (`states-only.test.ts` for the tool that acts);
- every row of (2), a task's worker and the owner's 30 minutes included; two hubs of a release tell once; a restart keeps rounds and limits;
- a worker that always stops again gets five rounds, then one card and no sixth; the thirteenth note in an hour waits;
- observe-only gives a suggestion and 409 stands, with the note and with a preference that says otherwise;
- a proposal is in neither `fleet_idle` nor the digest before the owner's tap; the API token cannot make that tap; one whose quote only a worker said is refused; one taken back is gone from the next answer.

**Wrong if:** while she is awake, free and under her limits, a worker of hers stands idle for 15 minutes with no step, card or «leave it» on record; or one session gets a sixth round with no word of the owner's between, nor new work of hers after they were asked; or she is
given a preference that no owner's credential kept; or an act is allowed with a preference that is refused without it; or after two weeks the owner's minutes on Fleet's pages (H-12) have not gone down.
