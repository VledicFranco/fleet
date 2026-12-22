# `hub/src/measure/` · the owner's week, in numbers

How long the owner looked at Fleet, what was asked of them, and what was done without them, by week (roadmap H-12,
[`docs/vision.md`](../../../../docs/vision.md) «the one number»). A sub-component of [`@fleet/hub`](../../README.md).

## Interface
[`index.ts`](index.ts): `Measure`. `looked(report)` takes a page's report, `read()` gives this week and last; `start`/`stop` and
`serve`/`standby` are its feature's (`api/features.ts`). The routes are `api/measure.ts`, the shapes `@fleet/protocol`'s
`measure.ts`, the contract [`docs/spec.md`](../../../../docs/spec.md) «The owner's week».

## Boundary
It reads the hub's events and its registry and changes nothing but its own numbers. Only the owner's credential reads them, and
they go nowhere else. A page says which of Fleet's pages, from when to when: never what was on it, a session's id or a key.

## Ports
The hub's bus, registry and file (`db.state`: `measure.days`, `measure.weeks`, `measure.questions`, `measure.zone`), and the clock.

## Domain
- **A moment counts once.** Stretches are kept, not sums: their union is the time, so two pages at once, or one report sent
  twice, add nothing. A day's stretches stay (a few kB); a week is the sum of its seven days, Monday first, where the owner is.
- **A question of Claude Code's** counts by when it was asked, so the same one told again (a restart, a computer back) is one,
  and several side by side are several. One Lysica answered did not need the owner and is taken back. When the session goes on
  (`busy`, `idle`) the rest were answered by the owner, in the page or in its terminal; one stopped or removed was not.
  A folder's trust counts once the owner answered it, since Fleet answers some itself. Setup screens and logins do not count.
- **An act without a card** is what the supervisor is audited for, less what asks, reads, notes or failed (`doneAlone`). A new act
  counts from its first day. Nothing says yet which act followed from a card's answer, so such an act counts too.

## Inside
`rules.ts` (weeks, stretches, what an act is; pure) ← `measure.ts` (what is heard and kept). Nothing is held in memory.
Two hubs of a release count at once, each what it hears, every change one transaction; only the one with the port follows
what sessions ask.

## Verification
[`measure.test.ts`](measure.test.ts) on a real file with a clock of its own; [`../api/measure.test.ts`](../api/measure.test.ts)
over HTTP and a node's link; `packages/e2e/tests/measure.spec.ts` with a real page.

## Observability
No event and no audit: a report is no act. A count that could not be written is one line in the log, and never fails who acted.

## Documentation
This file says why; the spec says what.
