# `hub/src/standing-rules/` · what the owner said yes to once, and for the next ones too

One desk for the owner's standing rules (roadmap H-10, [`docs/vision.md`](../../../../docs/vision.md) D-3,
[ADR-030](../../../../docs/decisions/ADR-030-a-standing-rule-covers-only-acts-from-a-closed-list.md)): what a card of Lysica's proposes, what
the owner is offered once they answered it, their grant, the acts done under it, and taking it back. A sub-component of
[`@fleet/hub`](../../README.md). It is not [`../rules/`](../rules/), which holds arbitration's pure functions: those say who may act, these say what need not be asked.

## Interface
[`index.ts`](index.ts): `RuleDesk` (built in `parts.ts`; an ability of `api/features.ts`, which runs it between `serve` and `standby`), its
`RulePorts` and `RuleDeskOptions`, `readProposal` (a request's `act` and `rule`, or a refusal that says what is wrong), `Proposal` and `RULES` (its numbers).

| Who | How | What comes of it |
|---|---|---|
| Lysica, before a card of hers is made | `act(act, credential, allow)` | done under a rule, or why one that stands does not cover it, or nothing: it is asked |
| Lysica, once it is made | `drafted(card, proposal)` | what became of the rule she drafted (`DRAFT_SAID`) |
| The owner | `grant(id, words, credential)`, `decline(id, credential)` | the rules and offers as they are now |
| The owner, or Lysica at their word | `takeBack(id, actor, credential)` | gone at once; `underWay`: how many acts were sent already |
| Anybody with a credential | `list()` | what stands, what is offered |

The routes are `api/rules.ts` and `api/cards.ts`, the shapes `@fleet/protocol`'s `rules.ts` and `rulelog.ts`, the contract
[`docs/spec.md`](../../../../docs/spec.md) «Standing rules».

## Boundary
**A rule spares a question and gives no power.** Whether the supervisor may do the act at all is the route's to say (`allow`: arbitration and the gate, as on
`DELETE /api/sessions/:id`), and what it refuses is refused. No word of Lysica's, of a worker's or of anybody outside is in a rule: the hub makes the words of
the act's kind, the domain's name in the owner's file and the limit (`words.ts`). A request names a worker and nothing else in it counts: how long
that one has done nothing, and all else, the hub reads from its own records.

## Ports
The hub (`fleet/`: sessions, resources, domains, events, pages, `rpc`, and `noteRefusal`: whether something is on its way into a session), its file through
`db.state('rules.standing', …)` (ADR-016), the decision cards by two questions (`RulePorts`: a card by its id, whether one of a session's own waits;
bound to the card desk in `parts.ts`, which knows nothing of rules), and the clock.

## Domain
- **A closed list.** `RULE_KINDS` has one kind, `session.stop`: end an idle worker of one domain. `PROTECTED_KINDS` (money, a message in the owner's name, what
  cannot be undone, a login outside) have no rule until the owner's device proves the tap (H-11): such a card is asked, and its rule refused. A kind nobody listed is a 400.
- **No limit, no rule.** `idleHours`, `perDay` and `days` are all required, with bounds. A rule in the file whose limit does not read whole
  stands with `limit: null` and does nothing: the owner is asked, and their page says why (AC-5).
- **The owner grants the words they read.** Other words than the hub makes now are a 409. A domain renamed since, or a release that says a rule in other
  words, stops the rule (`changed`) until they grant one again.
- **Offered once they chose that act** on the card, for a day; to one kind and domain only the newest. «Not now» silences that kind and domain for
  thirty days. There is never more than one rule for a kind and a domain.
- **Every doubt asks** (`whyAsk`): the worker is not idle, not for long enough, or its computer does not say since when; a task has it; a card about it waits, or
  the owner chose otherwise on one; something is on its way in, or the owner writes there; what it started takes more than a tenth of a core, or nobody can say what it takes.
- **The use is written before the act is sent**, in one transaction with its audit, and never given back, whatever came of the act: `perDay` is the most that is
  tried in 24 hours, also across a rule taken back and granted anew.
- **Taken back holds at once.** From the last look at the rule to the act nothing waits, and the count reads the rule again in the file, which
  a release's two hubs share. What was sent before is said (`underWay`), as it cannot be called back.

## Inside
`desk.ts` (asking, granting, acting, taking back), `rules.ts` (what is kept, what covers what, when a record is spent; pure), `words.ts` (a rule in
words; pure), `desk.testkit.ts` (the tests' desk on a real hub, with cards and a clock). One record per card that named an act, by the card's id, which is the
rule's too. What narrows a rule later goes in `limit`, which an older release reads whole or not at all: never beside it, where it would be missed.

## Verification
[`desk.test.ts`](desk.test.ts): each criterion of H-10 on a real hub and its file, with every reason to ask, two hubs on one file, a rule
taken back between the look and the act, and records an older or newer release wrote. [`../api/rules.test.ts`](../api/rules.test.ts): the same over HTTP with
real credentials. `packages/e2e/tests/rules.spec.ts`: from the first question to taken back, in the page, against fake-claude.

## Observability
Audited, each with the rule and the credential: `rule.grant` (its words and limit), `rule.decline`, `rule.act` (the worker, the act, how many of how many), `rule.take-back`.
Events: `rule.refused` (a rule stands and the owner is asked: `why`), `rule.failed` (the act did not go through; `unsure`: nobody knows). These are all
(`RULE_LOG`), and the page has words for each.

**What it does not see:** words the owner left unsent in a worker's prompt box, unless typed a moment ago; what a worker started that runs apart from it and takes no CPU. A
record this release cannot read does nothing and is on no list.

## Documentation
This file says why, the spec says what, ADR-030 why the list is closed and what the owner decides about it.
