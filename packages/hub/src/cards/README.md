# `hub/src/cards/` · what is asked of the owner, and who hears the answer

One desk for every question that is the owner's to decide (roadmap H-9, `docs/vision.md` «Decide»): it keeps the cards,
sends them to every open page (mission control's tray draws them first), takes the owner's answer once, and sees that whoever asked hears how each one ended. A
sub-component of [`@fleet/hub`](../../README.md); the card's shape is `@fleet/protocol`'s (`src/cards.ts`).

## Interface
[`index.ts`](index.ts): `CardDesk` (built in `parts.ts`; an ability of `api/features.ts`, which runs it between `serve` and
`standby`), `CARD_RULES` (its numbers), `CARDS` (its collection) and the types below. `list()` gives every card kept, with
whether its asker heard; `open()` those that wait, which Lysica's digest lists by `card:<id>` and no word of (`digest/tray.ts`).
The routes are `api/cards.ts`; the pages get `cards` as they connect and `card` at each change (`Hub.browserChannel`); the
contract is [`docs/spec.md`](../../../../docs/spec.md) «Decision cards».

| Who asks | How | How it hears the end |
|---|---|---|
| The owner's credential, for a session | `ask(card, 'human', sessionId)` | Fleet types the session a note |
| The owner's credential, for nobody | `ask(card, 'human')` | it is read back: `get(id)` |
| A part of the hub | `part(name, hears)`, at every start; then `ask(card, ref?)`, `withdraw(id, why)` | `hears(card)` is called |

A part of the hub (the event door, E-1) needs three lines:
```ts
const cards = desk.part('events', (card) => settle(card.asker.ref!, card.answer?.option ?? null)); // null: nobody answered
const card = cards.ask({ what, why, options, recommend, undo, outside: [{ from, text }] }, `event:${id}`);
// later, if the choice no longer stands: cards.withdraw(card.id, 'the message was deleted')
```
On a hub that does not serve (replaced, or just started by fleet-keeper) both throw a 503 and write nothing: ask again, and
the hub that serves takes it. What
somebody outside wrote goes in `outside` and nowhere else: every other text of a card is shown as the asker's own.

## Boundary
It decides nothing for the owner, and an unanswered card changes nothing. It does not know who may ask: the routes do
(the owner's credential alone until V-8). It keeps no copy of the questions Claude Code's own sessions ask: those live in
the session (`SessionInfo.pendingPermission`) and are answered on their own route, and a second copy here would go stale
when someone answers in the terminal. The page draws both alike.

## Ports
The hub (`fleet/`: its sessions, events, audit, the pages, and `noteRefusal` / `typeNote` of `note.ts`, the one way a note of
Fleet's goes into a session), its file through `db.state('cards', …)` (ADR-016), whether a session took a prompt
(`Db.tookPrompt`, its log) and the clock.

## Domain
- **A card says everything or is refused** with all that is missing: the question, why now, two to four options that each
  say what they cost, a recommendation, and how it is undone. A field that is not known is refused too, so a misspelt
  `money` cannot pass. One that moves money is refused until the owner's device can prove the tap (H-11).
- **A card never changes.** The owner answers what they read. When its options no longer hold, its asker takes it back and
  asks anew. An unanswered card of a part, asked again with the same `ref`, is the same card.
- **The first answer counts.** The same one again (a tap whose reply was lost) changes nothing; another is refused (409),
  since the asker may have acted already. So is any answer to a card that ended.
- **Silence is never a yes.** A card ends after a week, or at its `until` (thirty days at most); its asker is told that
  nobody answered.
- **At most 5 open cards per asker, 20 in all.** The next is refused (429) and none is dropped: a card the owner never saw
  must not vanish, and an asker that floods spends only its own places.
- **Its asker is gone.** Its session was removed, or ended ten minutes ago: the card is taken back, since nobody would act
  on the answer. A session on a computer that is away still waits, and so does Lysica's while she is down, as Fleet wakes
  her; not once another has her place.
- **The asker hears it at least once, and can tell a repeat.** The answer goes as a note of Fleet's, through `fleet/note.ts` and
  nothing else: what the hub knows refuses it first (its computer away or taking a release, the session not idle, another
  prompt of Fleet's on its way in or a resume prompt waiting, the owner writing there), then the session's computer, which
  types it only into an empty prompt box (`session.note`: no words in it, no keys a moment ago, no other prompt of Fleet's
  under way, its first included). A refused note was surely not typed: it waits, is offered again ten seconds later, and
  costs none of its three typings. Two prompts in the box at once go in as one, so every other prompt, and the supervisor's
  keys, wait for a note on its way in, and it is decided after it whether they may (`Hub.telling`); the owner's own keys
  are never held up. A note that may have gone in (a timeout, a hub that died) counts as heard when the session's own log
  shows it, however long ago; else it is typed again, three times at most: an asker left waiting for ever is worse than a
  note that comes twice and says so. A part's callback is repeated until it returns. After a week it is `lost`.
- **Until its asker knows, the card says why not** (`untold`): the owner answered, and would believe it arrived. The reason is
  kept and sent when it changes, so a session that works for hours is one line, not one every five seconds.
- **A note quotes the question and the chosen option**, never what somebody outside wrote, which would reach the session
  as a prompt. It opens as every note of Fleet's does (`NOTE_OPENING`), so it is sent and counted as the hub's (`system`),
  never as the owner's words, and the prompt it is in stays untrusted (`rules/supervisor-gate.ts`). That is no proof of who
  speaks: whoever can type into the session can type those words too.

## Inside
`desk.ts` (asking, answering, ending, telling), `rules.ts` (what a card must be, the numbers; pure), `words.ts` (the note
a session gets; pure), `desk.testkit.ts` (the tests' desk on a real hub). Nothing is kept in memory that a restart would miss: only when to try again, and since when a
session is seen to have ended. A hub that does not serve writes nothing: the pages hang on another.

## Verification
[`cards.test.ts`](cards.test.ts) (what a card must be, how it ends) and [`telling.test.ts`](telling.test.ts) (who hears
of it) on a real hub and its file with a clock of their own; [`../api/cards.test.ts`](../api/cards.test.ts) over HTTP
and the socket; the digest's list in `../parts.test.ts`; `packages/e2e/tests/cards.spec.ts` against fake-claude: a card
answered in the tray, read back, and heard by its session.

## Observability
Audited: `card.create`, `card.answer` (who, which option), `card.withdraw`, `card.told`, `card.lost`. Events:
`card.expired`, `card.untold` (it was tried and failed, or the session's computer refused it, once for each reason; what it
only waits for is on the card). None carries what somebody outside wrote.

## Documentation
This file says why; the spec says what. Who else may ask is V-8's to add (in `api/`), answers that become rules are
H-10's, money is H-11's.
