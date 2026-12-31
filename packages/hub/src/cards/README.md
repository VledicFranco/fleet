# `hub/src/cards/` · what is asked of the owner, and who hears the answer

One desk for every question that is the owner's to decide (roadmap H-9, `docs/vision.md` «Decide»): it keeps the cards,
sends them to every open page (mission control's tray draws them first), takes the owner's answer once, and sees that whoever asked hears how each one ended. A
sub-component of [`@fleet/hub`](../../README.md); the card's shape is `@fleet/protocol`'s (`src/cards.ts`).

## Interface
[`index.ts`](index.ts): `CardDesk` (built in `parts.ts`; an ability of `api/features.ts`, which runs it between `serve` and
`standby`), `CARD_RULES` (its numbers) and `CardDeskOptions` (its clock and how often it looks, for tests). `list()` gives every card kept, with
whether its asker heard; `open()` those that wait, which Lysica's digest lists by `card:<id>` and no word of (`digest/tray.ts`).
The routes are `api/cards.ts`; the pages get `cards` as they connect and `card` at each change (`Hub.browserChannel`); the
contract is [`docs/spec.md`](../../../../docs/spec.md) «Decision cards».

| Who asks | How | How it hears the end |
|---|---|---|
| The owner's credential, for a worker or Lysica's session | `ask(card, 'human', sessionId)` | Fleet types the session a note |
| The supervisor's credential: Lysica, for herself (V-8) | `askAsLysica(card)` | Fleet types a note to the session that is hers by then |
| The owner's credential, for nobody | `ask(card, 'human')` | it is read back: `get(id)` |
| The hub itself, for a session whose work a restart cut and that does not go on by itself (`cuts/`) | `ask(card, 'system', sessionId)`; `takeBack(id, why)` once the answer is of no use, with `true` behind it also an answer that was not heard yet | Fleet types the session a note |

On a hub
that does not serve (replaced, or just started by fleet-keeper) `ask` and `answer` throw a 503 and write nothing: ask again,
and the hub that serves takes it. `stateOf(id)` says how a card stands, or that none is kept, for whoever names one (an outside
event is `carded` only to one that waits, `events/`). `read(id, actor)` is `get` as a credential reads it back: the supervisor's
with `forYou`, whether it is her own or was asked for the session that is Lysica now. What somebody outside wrote goes in `outside` and nowhere else: every other text of a card is shown as
the asker's own.

## Boundary
It decides nothing for the owner, and an unanswered card changes nothing. It does not know who may ask: the routes do
(the owner's credential for any session, the supervisor's for Lysica alone). Only the owner answers: `answer` refuses any other (403), as the route does. It keeps no copy of the questions Claude Code's own sessions ask: those live in
the session (`SessionInfo.pendingPermission`) and are answered on their own route, and a second copy here would go stale
when someone answers in the terminal. The page draws both alike.

## Ports
The hub (`fleet/`: its sessions, events, audit, the pages, and `noteRefusal` / `typeNote` of `note.ts`, the one way a note of
Fleet's goes into a session), `lysica/` (which session is Lysica now, `findLysica`, `readList`), its file through
`db.state('cards', …)` (ADR-016), the prompts a session took that name a card (`Db.promptsHolding`, its log) and the clock.

## Domain
- **A card says everything or is refused** with all that is missing: the question, why now, two to four options that each
  say what they cost, a recommendation, and how it is undone. A field that is not known is refused too, so a misspelt
  `money` cannot pass. One that moves money is refused until the owner's device can prove the tap (H-11).
- **A card never changes.** The owner answers what they read; another question is another card.
- **The first answer counts.** The same one again (a tap whose reply was lost) changes nothing; another is refused (409),
  since the asker may have acted already. So is any answer to a card that ended.
- **One question at a time about one matter** (V-17, `waitingAbout`): a card may name the workstreams it is about, and while it waits no other about one of them is taken, from whoever asks: the refusal names every such card and
  what it is about, so an asker mends it in one go, and comes before the one for want of a place, since a place would not help. It counts by the ids a card names, never by its words. Whether they are there and open the route says (`api/cards.ts`), and
  only where they would be written. The ids say nothing of whose answer counts: a no to the very question holds a rule back whichever it is asked about (`answeredLast`).
- **Silence is never a yes.** A card ends after a week, or at its `until` (thirty days at most); its asker is told that
  nobody answered.
- **At most 5 open cards per asker, 20 in all.** The next is refused (429) and none is dropped: a card the owner never saw
  must not vanish, and an asker that floods spends only its own places.
- **Its asker is gone.** Its session was removed, or ended ten minutes ago: the card is taken back, since nobody would act
  on the answer; so is one the hub itself asked, once the session was given other work, and once it was stopped its answer is not told any more either. A session on a computer that is away, or that lists it in a way this hub cannot read, still waits (`Hub.gone`), and so does Lysica's while she is down, as Fleet wakes
  her; not once another has her place. One of hers that said the day of a to-do goes the same way once that to-do is over (`../reminders/cards.ts`, A-13): the owner told her by voice, and no tap is owed.
- **A card of Lysica's own is hers, not her session's** (V-8, `isHers`: made with the supervisor's credential). It is not taken back when her
  session ends, and goes on to the one that takes her place (`follow`), with the sessions it was typed into before (`into`): one that took the note
  has heard it. What nobody can know: a session that took it and whose computer never said so; then her next one is told too.
- **The same question is asked once** (`askedAlready`): the last card of hers with the same `what`, spacing, its last marks and the encoding of an accent aside. While
  it is open she gets it back, with the names of what differs (`differs`); answered and not heard yet, or given up on this week (`lost`, once: giving it back tells
  her), only when nothing the owner read differs, else it is a new card. What a request does not say of the worker is no difference; one that names a worker, in `worker` or by the act it asks leave for, is compared by it, so a yes to
  ending one worker never answers a request to end another (ADR-042, [`../api/card-worker.test.ts`](../api/card-worker.test.ts)). Nothing cleverer: a wrong match would give the owner's yes to something they were not asked, and
  her tool tells her that an answer covers the card as first asked, and to name in `what` the very thing that is decided. One card more is the cheaper mistake.
- **The owner's answer is marked by the hub's record, not by words** (V-8): her note says it in a line of Fleet's own, by the option's id, and its event has `ownerAnswer`
  (`fleet/prompts.ts`). All else of the card in it is quoted, and the prompt stays untrusted.
- **The asker hears it at least once, and can tell a repeat.** The answer goes as a note of Fleet's, through `fleet/note.ts` and
  nothing else: what the hub knows refuses it first (its computer away or taking a release, the session not idle, another
  prompt of Fleet's on its way in or a resume prompt waiting, the owner writing there), then the session's computer, which
  types it only into an empty prompt box (`session.note`: no words in it, no keys a moment ago, no other prompt of Fleet's
  under way, its first included). A refused note was surely not typed: it waits, is offered again ten seconds later, and
  costs none of its three typings. Two prompts in the box at once go in as one, so every other prompt, and the supervisor's
  keys, wait for a note on its way in, and it is decided after it whether they may (`Hub.telling`); the owner's own keys
  are never held up. A note that may have gone in (a timeout, a hub that died) counts as heard when the session's own log
  shows a prompt that holds every word of it, in its order, however long ago (as words, `promptWords` of `@fleet/protocol`):
  its opening and the card's id anybody can type, with another option behind; else it is typed again, three times at most: an asker left waiting for ever is worse than a
  note that comes twice and says so. After a week it is `lost`.
- **Until its asker knows, the card says why not** (`untold`): the owner answered, and would believe it arrived. The reason is
  kept and sent when it changes, so a session that works for hours is one line, not one every five seconds.
- **A note quotes the question and the chosen option**, never what somebody outside wrote, which would reach the session
  as a prompt. It opens as every note of Fleet's does (`NOTE_OPENING`) and is sent as the hub's (`system`), and the prompt it
  is in stays untrusted (`rules/supervisor-gate.ts`). Its words are no proof of who speaks: whoever can type into the session
  can type them too, so the page names a sender only by the hub's record, the desk counts only the whole note as heard, and
  Lysica's charter has her act only on the answer her `fleet_card` reads here (`read`, over `GET /api/cards/:id`), once, and only
  on a card asked for her: a note naming a card that is not kept, not answered or asked for another session is no answer.
  A note's words pick which card she reads, so whose card it is the hub says, by her session's id (`forYou`), never by the
  name it was asked for: a worker may be called Lysica too.

## Inside
`desk.ts` (asking, answering, ending, telling), `rules.ts` (what a card must be, the numbers; pure), `words.ts` (the note
a session gets, and Lysica's for a card of her own; pure), `desk.testkit.ts` (the tests' desk on a real hub). Nothing is kept in memory that a restart would miss: only when to try again, and since when a
session is seen to have ended. A hub that does not serve writes nothing: the pages hang on another.

## Verification
[`cards.test.ts`](cards.test.ts) (what a card must be, how it ends) and [`telling.test.ts`](telling.test.ts) (who hears
of it) and [`hers.test.ts`](hers.test.ts) (Lysica's own: whose, heard once by whichever session is hers, not asked twice, no yes to what was not shown) on a real hub and its file with a clock of their own; [`../api/cards.test.ts`](../api/cards.test.ts) over HTTP
and the socket; the digest's list in `../parts.test.ts`; `packages/e2e/tests/cards.spec.ts` against fake-claude: a card
answered in the tray, read back, heard by its session, and read by Lysica's `fleet_card`; one asked with her `fleet_card_ask` and heard as her next prompt.

## Observability
Audited: `card.create`, `card.answer` (who, which option), `card.withdraw`, `card.told` (`asked`: she got it by asking the same again), `card.lost`. Events:
`card.expired`, `card.untold` (it was tried and failed, or the session's computer refused it, once for each reason; what it
only waits for is on the card). None carries what somebody outside wrote.

## Documentation
This file says why; the spec says what. Answers that become rules are [`../standing-rules/`](../standing-rules/README.md)'s, which reads a card here (`find`) and
asks whether a question of Lysica's is asked already, whether that card names a worker, and which card with that very question the owner answered last (`lookUp`); money is H-11's.
