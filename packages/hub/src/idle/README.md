# `hub/src/idle/` · no worker stands still in vain

Who sees that a worker stands still, tells Lysica, and asks the owner where that brought nothing; and how the owner wants workers managed
([ADR-038](../../../../docs/decisions/ADR-038-lysica-is-told-when-a-worker-stands-still.md)). A sub-component of [`@fleet/hub`](../../README.md).

## Interface
[`index.ts`](index.ts): `IdleDesk` (built in `parts.ts`, an ability of `api/features.ts` that runs between `serve` and `standby`), its `IdlePorts`, `WorkerPreferences` and
`isWorkers` (whether a fact is on this subject). The routes are `api/idle.ts`, the shapes `@fleet/protocol`'s `idle.ts`, the contract [`docs/spec.md`](../../../../docs/spec.md) «Workers that stand still».

## Boundary
It decides nothing about a worker but one thing: to end it where the owner chose that on its card. It gives no power: arbitration, the gate and the standing rules never read a preference. The note is made
of ids, states, how the plan of the account it stopped on stands, whether what one asks is Claude's own question with answers to choose from, and whether the owner chose to end one in vain (`words.ts` is handed nothing else). A worker's words reach neither the note, the list nor a proposal.

## Ports
The hub (sessions, accounts, events, `rpc`), `notes/` (what is typed between her turns, its limit shared with `events/`; `tasks/` uses it too, outside the limit), its file through `db.state`, the clock, the memory store, and `IdlePorts`, bound in
[`../rule-ports.ts`](../rule-ports.ts): what waits for the owner about a session, whether something is on its way in, a card made, read and taken back, and to end one.

## Domain
`rules.ts` has the numbers (`IDLE`) and the one verdict: tell, ask, or nothing and why; from when her account runs low is [`../rules/low.ts`](../rules/low.ts)'s to say. A **stop** is one time a worker came to stand still, known by its latest turn, question or limit. A **round** is one time she took a note that says
it is idle; the owner's next word there begins the count anew. While a card of Lysica's that names a worker is open, the owner is asked no question of the hub's own about that worker, and one that was asked is taken back in the step that makes hers (ADR-042): one question about one worker. An «End it» of theirs is on the worker's own record as soon as it is seen, so it outlives its card; one that could not be done in ten minutes stands until that word too: Lysica is told of it. One whose task ended is told of by [`../tasks/`](../tasks/) first, where that end is told of, and here only where it still stands ten minutes after (ADR-041). Their answer to another card about the worker is such a word, and which word is the later the hub's clock says. A **preference** counts with the owner's credential as its author, and a **proposal** never does.

## Inside
`desk.ts` the looks, the note and the cards; `rules.ts` pure; `words.ts` the note and the card; `log.ts` what the hub's own log says of a stop, of who spoke last, of who started it and of a dismissed suggestion; `preferences.ts` what
counts and what waits; `decisions.ts` three decisions the same way running, and which count.

## Verification
`rules.test.ts` the verdict row by row; `words.test.ts` what the note says of an account that was refused, case by case; in [`../api/`](../api/), where the ports are bound: `idle-desk.test.ts`, `idle-questions.test.ts`, `idle-one-card.test.ts` (ADR-042), `idle-asks.test.ts` (a question of Claude's own, and an offer over the prompt box), `idle-ends.test.ts`, `idle-answers.test.ts` and `idle-preferences.test.ts` (with `idle.testkit.ts`) on a real file with a moved clock, and
`idle.test.ts` who may do what; `packages/e2e/tests/idle.spec.ts` with real processes.

## Observability
`lysica.idle.told`, `lysica.idle.failed`, `idle.asked`, `idle.not-ended`, `audit.idle.*`, `audit.preference.*`; `fleet_status` says what holds the notes back.

## Documentation
This file, the ADR and the spec.
