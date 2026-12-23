# ADR-030 · A standing rule covers only acts from a closed list, each with a limit, and the owner grants it by the words they read

- **Status:** Proposed
- **Date:** 2026-12-22
- **Decided by:** nobody yet. An agent wrote it with H-10; it is the owner's to accept, and it binds nothing until then.

## Context
- `docs/vision.md` D-3 has the owner's answer to a card become a rule with its limit, so the next one is done and not asked. H-10 builds that. No rule
  existed before it.
- A card's text is written by a model that may have read outside words (T-3 of [the threat model](../standards/threat-model.md)), so a rule that
  is a text cannot be held to anything.
- Until O-2, whoever reaches the hub's port gets the owner's cookie (ADR-013), and no device proves a tap until H-11.
- Lysica can end a worker without any card today, if the owner switched on «drives every worker»: her charter alone tells her when to ask.

## Decision
1. **A closed list.** A rule names an act Fleet knows, never words. The first and only kind is `session.stop`: end an idle worker of one domain. A new
   kind is a new decision of the owner's. Money, a message in the owner's name, what cannot be undone and a login outside have no rule until H-11.
2. **Every rule has its whole limit:** idle for at least 12 hours (to 720), at most 10 in 24 hours, at most 90 days. One without it is refused, and one found without it does nothing.
3. **Fleet writes the rule's words**, from the act, the domain's name and the limit. The owner grants exactly those; if they would read otherwise, the rule stops and the owner is asked.
4. **The credential decides who:** the supervisor drafts on a card of hers, and may take a rule back. She never grants, widens or renews one.
5. **A rule spares the question and gives no power:** arbitration, the gate and the drive switch decide about the act as they do without a rule. Where she may not do it, the owner is
   asked as before, and the rule says on their page that it does nothing.
6. **The owner is offered a rule only where one is possible and would do something:** after they chose the act on a card that named one of the kinds of (1), while she may do such an act. Most cards name none, and offer none.
   «Not now» is kept for thirty days, and what was taken back is offered again only on a question asked since. Their no about one worker holds for as long as that worker is there.
7. **An ended worker can be started again** from its page, so that what a rule did can be undone: the same conversation on the same account, unless a task took its folder meanwhile. What it had started is not brought back.

## Alternatives rejected
- **A rule as a sentence that Lysica judges:** the model that reads outside text would decide what it covers.
- **A general engine of conditions:** one kind needs none (Law 3), and each condition is one more way to cover too much.
- **The owner's no undoes the count, or a failed act gives its place back:** a limit is then no longer the most that can happen.
- **A yes to the card is itself the act:** the card's yes stays Lysica's to act on (H-9); only a rule makes the hub act.

## Consequences
- What it saves is small at first: one kind of question. The next kinds cost a line in the list, a limit, words and the owner's yes.
- **A forged grant.** Whoever holds the free cookie can grant a rule Lysica drafted, as they can answer her card (ADR-028, which covers that answer and no other
  case). They could end every worker with that cookie already; new is that the rule goes on after they are gone, for as long as its limit says, and that only the
  tap is needed. It is T-5 (c) of the threat model, which lists it as open until the owner decides.
- `fleet_kill` is not bound by a rule's limit: with the drive switch on, she can end a worker without one. The limit holds for what is done *as covered by the rule*; her charter
  and, once it is enforced, the gate (A-2) hold the rest.
- Saying a rule in other words in a later release stops the rules that stand: the owner is asked again, and offered the rule in the new words with their next answer.

**Wrong if:** a session is ended with `audit.rule.act` in the log and no rule granted before it by the owner's credential, or past that rule's limit; or two months after it is live
the log holds no `audit.rule.act`: then the first kind was the wrong one.
