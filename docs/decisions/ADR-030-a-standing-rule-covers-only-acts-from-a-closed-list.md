# ADR-030 · A standing rule covers only acts from a closed list, each with a limit, and the owner grants it by the words they read

- **Status:** Accepted (2026-12-24, by the owner, «yes to H-10's risk», to a question that named the risk of a forged rule and
  the limits it has, and recommended the yes; the Context has it whole)
- **Date:** 2026-12-22, with H-10; what it says of the owner's yes, 2026-12-24
- **Decided by:** the owner. An agent wrote this record: the rest with H-10, the acceptance from that yes, which does not say that the owner read this text.

## Context
- `docs/vision.md` D-3 has the owner's answer to a card become a rule with its limit, so the next one is done and not asked. H-10 builds that. No rule
  existed before it.
- A card's text is written by a model that may have read outside words (T-3 of [the threat model](../standards/threat-model.md)), so a rule that
  is a text cannot be held to anything.
- Until O-2, whoever reaches the hub's port gets the owner's cookie (ADR-013), and no device proves a tap until H-11.
- On 2026-12-24 (UTC) the owner was asked, word for word: «"Yes to H-10's risk" (I recommend it). After you approve ending an idle worker, Fleet can offer to make that a rule. The risk is that someone already inside your private network could approve such a rule in your name, and it would keep working after they're gone. The limits are 10 workers a day and 90 days, only workers idle for at least 12 hours, and an ended worker can be started again. Wrong if: people you don't trust can get into that network.» They answered: «yes to H-10's risk».
- Lysica can end a worker without any card today, if the owner switched on «drives every worker»: her charter alone tells her when to ask.

## Decision
1. **A closed list.** A rule names an act Fleet knows, never words. The first and only kind is `session.stop`: end an idle worker of one domain. A new
   kind is a new decision of the owner's. Money, a message in the owner's name, what cannot be undone and a login outside have no rule until H-11.
2. **Every rule has its whole limit:** idle for at least 12 hours (to 720), at most 10 in 24 hours, at most 90 days. All rules together
   do no more than 10 in 24 hours, for a domain has a rule of its own, and the owner was told of ten workers a day and nothing of domains. One without its limit is refused, and one found without it does nothing.
3. **Fleet writes the rule's words**, from the act, the domain's name and the limit. The owner grants exactly those; if they would read otherwise, the rule stops and the owner is asked.
4. **The credential decides who:** the supervisor drafts on a card of hers, and may take a rule back. She never grants, widens or renews one.
5. **A rule spares the question and gives no power:** arbitration, the gate and the drive switch decide about the act as they do without a rule. Where she may not do it, the owner is
   asked as before, and the rule says on their page that it does nothing.
6. **The owner is offered a rule only where one is possible and would do something:** after they chose the act on a card that named one of the kinds of (1), while she may do such an act. Most cards name none, and offer none.
   «Not now» is kept for thirty days, and what was taken back is offered again only on a question asked since. Their no about one worker holds for as long as that worker is there.
7. **An ended worker can be started again** from its page, so that what a rule did can be undone: the same conversation on the same account, unless a task took its folder meanwhile. What it had started is not brought back.
8. **The owner accepts a forged grant (T-5 (c)):** someone inside their private network can grant, in their name, a rule that Lysica drafted, and it goes on after they are
   gone, until its days are over or it is taken back. The yes covers the one kind of rule there is, `session.stop`, within the limits of (2): another kind, or a wider limit, is a new
   question to the owner. The question named no day on which this ends, and none is made up here in their name. O-2's AC-5 would close the gap: by it a credential
   got without the owner's enrolled device changes no rule.

## Alternatives rejected
- **A rule as a sentence that Lysica judges:** the model that reads outside text would decide what it covers.
- **A general engine of conditions:** one kind needs none (Law 3), and each condition is one more way to cover too much.
- **The owner's no undoes the count, or a failed act gives its place back:** a limit is then no longer the most that can happen.
- **A yes to the card is itself the act:** the card's yes stays Lysica's to act on (H-9); only a rule makes the hub act.

## Consequences
- What it saves is small at first: one kind of question. The next kinds cost a line in the list, a limit, words and the owner's yes.
- **A forged grant.** Whoever holds the free cookie can grant a rule Lysica drafted, as they can answer her card (ADR-028, which covers that answer and no other
  case). They could end every worker with that cookie already; new is that the rule goes on after they are gone, for as long as its limit says, and that only the
  tap is needed. It is T-5 (c) of the threat model, accepted by (8). Once O-2's AC-5 holds, the threat model cites its code and its test in the place of this record.
- `fleet_kill` is not bound by a rule's limit: with the drive switch on, she can end a worker without one. The limit holds for what is done *as covered by the rule*; her charter
  and, once it is enforced, the gate (A-2) hold the rest.
- Saying a rule in other words in a later release stops the rules that stand: the owner is asked again, and offered the rule in the new words with their next answer.

**Wrong if:** people the owner does not trust can get into that network; or a session is ended with `audit.rule.act` in the log and no rule granted before it by the owner's credential, past that rule's limit, or as the eleventh in 24 hours; the threat model cites
this record for another case than T-5 (c), or a second kind of rule is live on this yes; or two months after it is live the log holds no `audit.rule.act`: then the first kind was the wrong one.
