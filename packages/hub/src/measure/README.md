# `hub/src/measure/` · the owner's week, in numbers

How long the owner looked at Fleet, what was asked of them, and what the supervisor did, by week (roadmap H-12,
[`docs/vision.md`](../../../../docs/vision.md) «the one number»). A sub-component of [`@fleet/hub`](../../README.md).

## Interface
[`index.ts`](index.ts): `Measure`. `looked(report)` takes a page's report, `read()` gives this week and last; `start`/`stop` and
`serve`/`standby` are its feature's (`api/features.ts`). `pageZone(db)`: the time zone the owner's page last said, or null, for `parts.ts`, which says
where the owner is to whatever goes by their day. The routes are `api/measure.ts`, the shapes `@fleet/protocol`'s
`measure.ts`, the contract [`docs/spec.md`](../../../../docs/spec.md) «The owner's week».

## Boundary
It reads the hub's events and its registry and changes nothing but its own numbers. Only the owner's credential reads them, and
they go nowhere else. A page says which of Fleet's pages, from when to when: never what was on it, a session's id or a key.

## Ports
The hub's bus (`event`, `changed`, `typed`), how an act went (`fleet/outcome.ts`), registry, the cards that wait to be heard (`waits`, given by `api/features.ts`) and file (`db.state`: `measure.days`, `measure.weeks`, `measure.questions`, `measure.answers`, `measure.zone`), and the clock.

## Domain
- **A moment counts once.** Stretches are kept, not sums: their union is the time, so two pages at once, or one report sent
  twice, add nothing. Overlaps are merged before a report is cut into days, and a stretch is an hour at most, so a report's work is bounded. A day's stretches stay (a few kB); a week is the sum of its seven days, Monday first, where the owner is.
- **A question of Claude Code's** counts by when it was asked (`seenAt` first: a dialog read before its hook came has two times), so the same one told again (a restart, a computer back) is one,
  and several side by side are several. One Lysica answered did not need the owner and is taken back: only an answer that went
  through makes it hers, and the owner's keys there make it theirs again. While one is under way the question is not closed, as the session can go on before
  the answer is told. When the session goes on
  (`busy`, `idle`) the rest were answered by the owner, in the page or in its terminal; one stopped or removed was not.
  A folder's trust counts once the owner answered it, since Fleet answers some itself. Setup screens and logins do not count.
- **An act** is what the supervisor is audited for, less what asks, reads, notes or failed (`isAct`). A new act counts from its first
  day; one audited before it runs belongs in `TOLD_AFTER`.
- **An act without a card** (`uncarded`) is one written down while she had no answer of the owner's to act on (`answers.ts`). The mark on her
  prompt (`ownerAnswer`, V-8) is not enough alone: she can read the answer before her note comes, a note taken with another prompt has no
  mark, and a background agent reports back as a prompt nobody sent. So an answer holds from the owner's tap until the turn that took it stopped and
  the owner sent her the next prompt or answer (a note of Fleet's about anything else ends nothing), and every act meanwhile is left out. That a card was told is also read off the desk at each stop of hers (`waits`), so an answer told while no hub counted does not hold for good: rather too low than too high. What it still misses is in the spec.

## Inside
`rules.ts` (weeks, stretches, what an act is; pure) and `answers.ts` (the owner's answers she may still act on) ← `measure.ts` (what is heard and kept). In memory is only which answers are under way.
Two hubs of a release count at once, each what it hears, every change one transaction; only the one with the port follows
what sessions ask.

## Verification
[`measure.test.ts`](measure.test.ts) on a real file with a clock of its own; [`../api/measure.test.ts`](../api/measure.test.ts)
over HTTP and a node's link; `packages/e2e/tests/measure.spec.ts` with a real page.

## Observability
No event and no audit: a report is no act. A count that could not be written is one line in the log, and never fails who acted.

## Documentation
This file says why; the spec says what.
