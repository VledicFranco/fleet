# ADR-042 · One question about one worker: while a card of Lysica's names it, the hub asks none of its own

- **Status:** Accepted 2026-12-27 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them; on 2026-12-27 they asked for the cards that wait for them to be changed, as
  annoying. It amends [ADR-038](ADR-038-lysica-is-told-when-a-worker-stands-still.md): its decision (5) on when the owner is asked, and what its code made of «a card already waits for».
- **Date:** 2026-12-27
- **Decided by:** an agent, after three voices argued the tray's design apart from each other (for calm, for one tap, for the surfaces between the parts) and agreed on this part.

## Context
- **Two cards about one worker waited in the owner's tray:** Lysica's («End it?», with her reason and her two answers) and the hub's own («What should become of it?»: go on · end it · leave it).
  They recommended different things, and a card's first answer is final: both could have been answered.
- **ADR-038 already says** that she is not told of a worker a card waits for, and the hub asked nothing about one while something waited (`packages/hub/src/idle/rules.ts`). It failed in three ways:
  1. Her card named no worker (`worker` is optional), so the hub could not know what it was about.
  2. A card that only names a worker counted for a day (`packages/hub/src/rule-ports.ts`), though it may wait for thirty. From the second day on she was told again, and after two tellings
     the owner was asked the hub's question beside hers.
  3. Where the hub had asked first, a card of hers about that worker came to stand beside it.
- **What others do,** as the research for this change read it: one subject gets one notification, which is updated and never issued a second time (Apple's and Android's guidelines for
  notifications); each further reminder of the same thing lowers how often it is acted on (Ancker and others, 2017, on alerts in medicine).

## Decision
1. **A card of Lysica's that names a worker is the question about that worker.** While one is open the hub asks none of its own, however long that is (`Standing.named` and `verdict`,
   `idle/rules.ts`). She is told of the worker as before: not for a day, then again, within her rounds.
2. **Where the hub asked first, it takes its own back in the step that makes hers** (`givesWay` in `idle/desk.ts`, on the event that a card was made), whatever the hub does at that
   moment: it does not wait for a look, and one that is under way changes nothing. Hers stands, with what she saw there and her own answers. A page is sent the end of the hub's card before
   it is sent hers, so no tap finds the two side by side. A card of hers that was made while no hub looked, or as its own could not be taken back, is found at the next look.
3. **Naming is the typed field alone:** `worker {session, step, option}` on a card made with the supervisor's credential (`names`, `rule-ports.ts`). `worker` says which step is asked for
   there, so a card that has it asks what becomes of that worker. No word in a card's text counts, no name, and no card made with another credential.
4. **A card that asks leave to end a worker names it by that.** Where its `act` is `session.stop` and she gave no `worker`, the hub writes `worker {session: act.session, step: end, option:
   act.option}`, for an option the card has (`api/cards.ts`), and that is the worker her request is compared by. Asked again, a question is the same or another by these three rules:
   - *A request that names a worker,* in `worker` or by its act, is compared with the worker her card names. The same worker is the same question, also once that worker has ended:
     she gets her card and its answer. Another worker is another question, though the words be the same: the owner's yes to ending one is no yes to ending another. A request
     whose `worker` and `act` name two workers is refused (400), also beside a card she asks already.
   - *A card of hers that names no worker,* from before this release or first asked without its act, stands as she asked it when she asks it again with the act: the owner read no
     worker there, and no second card asks them the same.
   - *A request that names no worker at all* differs from no card in that (`differing`, `cards/rules.ts`): it says nothing the card did not show.

   Whether the session is a worker that runs is checked before a card is made, by the desk of the standing rules and in its words. Nothing else of her request is mended: what was
   refused is refused in the same words.
5. **She is told to name it,** in the note on workers and in `fleet_card_ask`.
6. **No answer settles another card:** there is one. When hers ends, the hub's rules go on from there. An answer is the owner's word there and begins the count anew; not answered in
   time, the worker is as due as it was, and the hub asks at its next look, also where she has not heard of that end. A card of hers ends in no other way: the hub takes none of hers back.

## Alternatives rejected
- **Refuse hers while the hub's waits:** the hub's card is there because she took no step, and her card is that step, with a reason of her own.
- **Keep both, and let one answer close the other:** the two offer different answers. Only `worker.step` and `worker.option` are typed, so one set cannot be mapped on the other, and a
  card that is taken back tells nobody.
- **Merge the two on the page:** the page would guess from two cards' words what the hub knows from one field, and another device and her digest would still hold two.
- **Tell what a card is about from its words or from a session's name:** a worker names itself, so that is being steered by text.
- **«Later» on a card,** which the same three voices weighed: a card that is put off still fills the limits of 5 and 20, a second device reads a card that left as answered, and it can end
  unseen.

## Consequences
- A card of hers with neither `worker` nor an act that ends a worker is unknown to this rule: the hub may still ask beside it. Her note and her tool say how to avoid that, and nothing checks
  her words.
- A card of hers that is left open hushes the hub's question for as long as it waits, 30 days at most. It stands in the tray all that time, and is counted.
- The hub's three answers go with its card. «Leave it there» and «End it» in one tap are then offered only where she offers them: a card of hers need offer no end.
- A card of hers that waited before this release, or that she first asked without its act, names no worker and hushes nothing: where the hub's question waits beside such a one at the
  release, both stay until one is answered. Where hers names the worker, the first look after the release takes the hub's back.
- A request that says nothing of the worker no longer differs from a card of hers that names one (before, `differs` said `worker`): she gets that card.
- A card of hers that names the act `session.stop` now carries `worker`, and so counts towards how the owner wants workers managed (ADR-038 (10)), as her tool said of one that names both.
- Not measured: how often she asks about a worker in a week.

**Wrong if:** while a card of hers is open that names a worker, in `worker` or by `act: session.stop`, the owner's tray holds a card of the hub's about that worker too
(`packages/hub/src/api/idle-one-card.test.ts`, `packages/hub/src/api/card-worker.test.ts`).
