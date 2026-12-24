# `hub/src/standing-rules/` · what the owner said yes to once, and for the next ones too

One desk for the owner's standing rules (roadmap H-10, [`docs/vision.md`](../../../../docs/vision.md) D-3; what the owner said yes to is
[ADR-030](../../../../docs/decisions/ADR-030-a-standing-rule-covers-only-acts-from-a-closed-list.md)): what a card of Lysica's proposes, what
the owner is offered once they answered it, their grant, the acts done under it, and taking it back. A sub-component of
[`@fleet/hub`](../../README.md). It is not [`../rules/`](../rules/), which holds arbitration's pure functions: those say who may act, these say what need not be asked.

## Interface
[`index.ts`](index.ts): `RuleDesk` (built in `parts.ts`; an ability of `api/features.ts`, which runs it between `serve` and `standby`), its
`RulePorts` and `RuleDeskOptions`, `readProposal` (a request's `act` and `rule`, or a refusal that says what is wrong), `Proposal` and `RULES` (its numbers).

| Who | How | What comes of it |
|---|---|---|
| Lysica, asking again what the owner answered before | `heed(card, act, yes)` | nothing is said: where they answered no, that is kept for the worker she names now too |
| Lysica, before a card of hers is made | `act(act, credential, allow)` | done under a rule, or why one that stands does not cover it, or nothing: it is asked |
| Lysica, once it is made | `drafted(card, proposal)` | what became of the rule she drafted (`DRAFT_SAID`) |
| The owner | `grant(id, words, credential)`, `decline(id, credential)` | the rules and offers as they are now |
| The owner, or Lysica at their word | `takeBack(id, actor, credential)` | gone at once; `underWay`: how many acts were sent already |
| Anybody with a credential | `list()` | what stands, what is offered |

Each word of the owner's comes with its page's mark, by which one sent twice is taken once and told as given (`api/answers.ts`). The routes are `api/rules.ts` and `api/cards.ts`, the shapes `@fleet/protocol`'s `rules.ts` and `rulelog.ts`, the contract
[`docs/spec.md`](../../../../docs/spec.md) «Standing rules».

## Boundary
**A rule spares a question and gives no power.** Whether the supervisor may do the act at all is the route's to say (`allow`: arbitration and the gate, as on
`DELETE /api/sessions/:id`), and where she may not, the owner is asked as before. The desk asks arbitration itself only what it shows: no rule is offered for workers she
may not end, and one that stands says that it does nothing. No word of Lysica's, of a worker's or of anybody outside is in a rule: the hub makes the words of
the act's kind, the domain's name in the owner's file and the limit (`words.ts`). A request names a worker and nothing else in it counts: how long
that one has done nothing, and all else, the hub reads from its own records.

## Ports
The hub (`fleet/`: sessions, resources, domains, events, pages, `rpc`, and `noteRefusal`: whether something is on its way into a session), which session is Lysica (`lysica/`), arbitration (`rules/`), its file through
`db.state('rules.standing', …)` (ADR-016), the clock, and four things it asks of others (`RulePorts`, bound in [`../rule-ports.ts`](../rule-ports.ts), which the api folder's tests run too; none of them knows of rules): a card by its id; whether
something about a session waits, a card of its own (`cards/`), a prompt that waits for the owner's yes, or what becomes of work a restart cut (`cuts/`); whether a message of the owner's is on its way into it, or may wait there untaken (`fleet/messages.ts`); and to stop one, the way everybody's stop goes (`tasks/` `stopSession`).

## Domain
- **A closed list.** `RULE_KINDS` has one kind, `session.stop`: end an idle worker of one domain. `PROTECTED_KINDS` (money, a message in the owner's name, what
  cannot be undone, a login outside) have no rule until the owner's device proves the tap (H-11): such a card is asked, and its rule refused. A kind nobody listed is a 400.
- **No limit, no rule.** `idleHours`, `perDay` and `days` are all required, with bounds, and all rules together do no more than `RULES_PER_DAY` in 24 hours: each domain has
  a rule of its own, and the owner was told of ten workers a day. A rule in the file whose limit does not read whole
  stands with `limit: null` and does nothing: the owner is asked, and their page says why (AC-5).
- **The owner grants the words they read.** Other words than the hub makes now are a 409. A domain renamed since, or a release that says a rule in other
  words, stops the rule (`changed`) until they grant one again: a rule that can cover nothing keeps no other from being offered, and ends as that one is granted.
- **Offered once they chose that act** on the card, for a day; to one kind and domain only the newest. «Not now» silences that kind and domain for
  thirty days, and what was taken back is offered only on a card asked since. There is never more than one rule for a kind and a domain.
- **The owner's no holds** for as long as the worker it was about is on record. How each card ended is written in the desk's own record, as the desk of cards forgets its
  oldest, and a card nobody can say the end of counts as a no. A question asked again while its card waits is about the worker she names now too. Where
  that card named no act and its options were others than now, any answer to it is a no.
- **A no she has heard is still one** (`heed`). The last card of hers with this very question (`what`, as the desk of cards compares it) that the owner answered is looked at before any rule is,
  heard or not. If they chose any option but the yes to the act, the owner is asked again, and that no is kept for the worker she names now too. Which option was the yes, that card's own record
  says; without one (it named no act, or its record is spent) the option they chose must have the label that the yes has now, and any other counts as a no: one card more is
  the cheaper mistake. A later yes to the question lets a rule cover the next worker she asks it for, never one that a no is kept for.
- **Every doubt asks** (`whyAsk`): the worker is not idle, not for long enough by the hub's clock or by its computer's own, or its computer does not say since when, or has told of it since in a way this
  hub cannot read (one gone back to an older release); a task has it; a card about it or a prompt for it waits, or the owner chose otherwise on one; a restart cut its work, and what becomes of that is open or was left there; something is on its way in (a message of the owner's for ten minutes from when it came, as long as its page sends it again, unless it was taken, or refused with nothing typed: where nobody can tell, or it was typed and not taken, its words may stand in the prompt box), a move to another account was asked for
  a moment ago (until its computer says that it starts there it reads as idle as before), or the owner writes there; what it started takes more than a tenth of a core, or nobody can say what it takes.
- **The use is written before the act is sent**, in one transaction with its audit, and never given back, whatever came of the act: `perDay` is the most that is
  tried in 24 hours, also across a rule taken back and granted anew. A worker that is being ended is not ended twice.
- **Taken back holds at once.** From the last look at the rule to the act nothing waits, and the count reads the rule again in the file, which
  a release's two hubs share. What was sent before is said (`underWay`), as it cannot be called back.

## Inside
`desk.ts` (asking, granting, acting, taking back), `rules.ts` (what is kept, what covers what, when a record is spent; pure), `words.ts` (a rule in
words; pure), `desk.testkit.ts` (the tests' desk on a real hub, with cards and a clock). One record per card that named an act, or whose question was asked again with one, by the card's id, which is the
rule's too. One that offers no rule and holds no worker back is dropped at the next look (a minute at most), so what stays has a tap of the owner's behind it.
What narrows a rule later goes in `limit`, which an older release reads whole or not at all: never beside it, where it would be missed.

## Verification
[`desk.test.ts`](desk.test.ts): each criterion of H-10 on a real hub and its file, two hubs on one file, a rule
taken back between the look and the act, and records an older or newer release wrote; [`covers.test.ts`](covers.test.ts): every reason to ask, and the owner's no. [`../api/rules.test.ts`](../api/rules.test.ts): the same over HTTP with
real credentials. `packages/e2e/tests/rules.spec.ts`: from the first question to taken back, in the page, against fake-claude.

## Observability
Audited, each with the rule and the credential: `rule.grant` (its words and limit), `rule.decline`, `rule.act` (the worker, the act, how many of how many), `rule.take-back`.
Events: `rule.refused` (a rule stands and the owner is asked: `why`), `rule.failed` (the act did not go through; `unsure`: nobody knows), and on her own session
`rule.used` (what came of an act, with the worker's name: her conversation is made of her session's events alone). These are all (`RULE_LOG`), and the page has words for each.

**What it does not see:** words the owner left unsent in a worker's prompt box, unless typed a moment ago; what a worker started that runs apart from it and takes no CPU; a no
the owner said in the conversation, on a card that was not hers, or on one of hers that did not name this worker (`act`), unless she asks that very question again for this one
while the desk of cards keeps the card (it goes only once 200 others ended later). In other words, or after that, Lysica's charter alone holds her to such a no.
Which option of a card is the yes to its act is her word. How long a worker
has done nothing is its computer's word (`stateAt`), so a clock there that was hours behind and was put right while the worker stood idle makes it idle for longer than it was. A computer on an older Fleet, which
a release does not move on Windows, says less: not that a restart cut the worker's work (from before ADR-035), nor that it stands at a question only its terminal shows; there it reads as idle. A restart of its Fleet keeps it (`@fleet/node`'s `IdleSince`), but a Fleet from before H-10, or one restarted again while
the worker still starts, begins anew: then the owner is asked, and the log says `not-idle`. A record this release cannot read does nothing and is on no list.

## Documentation
This file says why, the spec says what, ADR-030 why the list is closed and what the owner accepted with it.
