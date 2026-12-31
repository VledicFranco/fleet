# The owner's daily journeys

What the owner does with Fleet on an ordinary day, as scripts that can be run (U-11): from their words to the finished result,
on a phone. Each has the most seconds and touches it may take, so «better» has something to be measured on, and a change that
makes a journey longer is seen. It measures the page, not the owner: the seconds are reckoned, and nobody was timed.

## Interface
`node tools/ci/run.mjs --worktree --only journeys`, in local CI's image (`npm run journeys` runs the same on Linux and macOS).
It ends with a line for each journey (seconds, touches, its limit, and the task that fixes one that misses) and under it a line
for each step, with the part of the page that was read, by its name and its test names, and how many words of it. No whole run of local CI starts it
([`local-ci.md`](../../../../docs/standards/local-ci.md)): **whoever changes a screen that a journey crosses runs it.**
One journey: `npx playwright test -c journeys.config.ts -g "journey 4 "` in `packages/e2e`, once the web UI is built.

## The journeys
| # | The owner's words | It is over | Screens | Limit | Today |
|---|---|---|---|---|---|
| 1 | «Does anything need me?» | known when the owner knows whether a decision waits | the canvas | 10 s, 1 touch | 20.25 s, 0 touches: B-16, the first screen says in a few words whether a decision waits |
| 2 | «She asked while the phone was in my pocket» | done when Lysica's card is answered | the canvas, the tray | 10 s, 1 touch | 28.5 s, 1 touch: B-16, what asks stands alone on the screen, in fewer words |
| 3 | «Get this done» | done when the page says it has started | her conversation | 20 s, 2 touches | within it |
| 4 | «Is it working?» | known when the page says which job is at work | the canvas | 10 s, 1 touch | 25.5 s, 1 touch: B-16, the first screen says in a few words what is at work |
| 5 | «Is it done?» | known when the page says that it is over and not solved | the canvas | 10 s, 1 touch | 25 s, 0 touches: B-16, the first screen says in a few words what ended |
| 6 | «May it write this file?» | done when the file is there | the canvas, the tray | 10 s, 1 touch | 20.25 s, 1 touch: B-16, what asks stands alone on the screen |
| 7 | «An account ran out» | known when the page says that the work goes on elsewhere, or until when it waits | the canvas, the session's page | 10 s, 1 touch | 31.5 s, 1 touch: B-16, the page says by itself where the work went on |
| 8 | «A computer is away» | known when the page names it as away | the canvas | 10 s, 1 touch | 23.5 s, 1 touch: B-16, the first screen says in a few words what is away |
| 9 | «The update failed» | known when the page says that it did not go out | the canvas, the list of everything | 10 s, 1 touch | 47.5 s, 2 touches: B-16, the page says by itself that an update failed |
| 10 | «What did she do this week?» | known when her acts of the week are read | the canvas, the audit log | 30 s, 2 touches | 41.25 s, 3 touches: V-14, her week stands in a short review |
| 11 | «Later, I am at the till» | done when the card is put off and comes back by itself | the tray | 10 s, 1 touch | not run: B-16 |
| 12 | «Don't ask me that again» | done when her card's answer is a rule | the tray | 10 s, 1 touch | not run: H-10 |
| 13 | «Remind me every Friday» | done when the page says that she will | her conversation | 15 s, 2 touches | not run: A-12 |

- **What is known at the first look.** 1 ends there: the amber count is of decisions alone, and where none waits the page says
  «No decision waits.» in its place (H-22). Somebody who wrote in a chat is one quiet line of the tray, and no reason to read it to its end.
- **What the run stages.** 7 has an account that takes over: that the page says until when the work waits is not walked. The week of 10 is
  four acts of hers, made in the minute before: a real week has more of them, and takes longer to read than its number says.
  One of the four is a job that ended without its result: in 5 she said so and the owner has yet to see it, in 10 they have seen it, as of a week's jobs by its end. One more
  they have not seen makes the first look of 10 longer, by the words of its card and by hers on it.
- **The kinds of things in them are invented** (a contract, a garden, a receipt), never the owner's own: their profile stays on the hub.
- **A journey is the shortest way there is today.** Whoever makes one shorter changes its steps (`walks.ts`) and its record. No check
  knows whether a shorter way exists: a run measures the way that is written down. For 4, 7, 8 and 9 every thing that can be tapped on
  the first screen, and on the menu it opens, was tried on 24 December 2026, and none was shorter. 5 needs none: until the owner has seen that a job
  ended, its card says so on the canvas and Lysica over her line (ADR-041).
- 11 to 13 are written down and not run: their result cannot be reached yet. The task that makes it possible gives them their walk.

## Domain
- **Seconds** of a step: the words read in it divided by four, plus 1.5 for each touch. Four words a second is the average for
  silent reading ([238 a minute](https://www.bps.org.uk/research-digest/most-comprehensive-review-date-finds-average-persons-reading-speed-slower));
  1.5 is a guess. A swipe is a touch. Wrong if they rank the journeys differently from the owner's own weeks (H-12 has the minutes of each page).
- **What is read.** Each step names the whole part of the page that answers (a card, the tray, her conversation, a page), never a piece of
  it. The first look is the whole screen: the owner does not know yet where the answer stands, and what has come to the front by
  itself (2, 6) stands among the rest. Only where they come to give an order (3) is nothing read before it: they look nothing up. With
  the whole screen first, 3 would go over its limit too. A button whose place they know is not read. After a swipe, only what came
  into sight is.
- **A word counts** when it is in sight: drawn inside the window, not cut by a box that hides, and on top (`sight.ts`; its cases:
  `sight.spec.ts`). An icon is no word, and neither is what is painted: a live terminal, where one is shown, counts for nothing. The page of the session in 7 opens on
  its conversation, whose words count: that step grows with what stands there. The preview of a terminal in the list of everything (9) is text, and counts; nothing was asked of the two sessions there, so their rows have none.
- **What the owner says or types** is counted apart and never in the seconds. Neither is how long the computer takes (S-7), nor
  how long the real Lysica's answers are (V-12, V-16): what she says in 2, 3 and 5 is this folder's, and as long as it was made.
- **A record** says why a journey may miss its limit or its result for now: the task on the roadmap that fixes it (its epic where none
  does yet), what has to change, its seconds and touches, and for one without a result the step where it stops. Like
  `tools/gates/exceptions.json`, it only shrinks: the run fails when a journey does worse than its record, and when one that has a record no
  longer needs it. **A limit or a result never changes to make a run pass.**

## Boundary
Every journey is walked twice at once, each time on a Fleet, a page and stand-ins of its own, and must take the same both times.
What would make two runs differ is held still: one day for every clock (`day.ts`), stand-ins with no news, a temp folder whose name is
as wide as the next one's, and each swipe comes to rest at the same place. **The numbers count only from local CI's image**, whose
letters are always the same: with others, lines break elsewhere and other words are in sight, so a red run outside it says nothing yet.

Each test ends the Fleets it began when it is over, also after an error or a timeout (`staged.ts`). A run that is killed itself leaves
them running: what to do then is in [`packages/e2e/README.md`](../../README.md), «Documentation».

## Ports
The owner's phone is one: 390x844, with touch, as `tests/tray.spec.ts` has it. The page is used as a hand uses it (`phone.ts`), through the
test names of its parts; the world and Lysica are played over the API, she with the API token (`stage.ts`). Journey 9 needs
fleet-keeper, which refuses Windows: there the set runs in the container alone.

## Inside
`rules.ts` (what a step costs, when a run may pass, the report's lines; pure) ← `journeys.ts` (the journeys, their limits and records)
and `sight.ts` (the words in sight; runs in the page) ← `phone.ts` ← `walks.ts` (each journey, touch by touch), with `stage.ts` and
`day.ts` (the Fleet and the day it is walked on) ← `staged.ts` (the test that hands out stages and ends them) ← `journeys.spec.ts`.
`report.ts` is the reporter that ends a run.

## Verification
`journeys.test.ts` and `rules.test.ts`, by `npm test`: the set is whole, this table says what the code says, and each way a run passes
or fails. `journeys.spec.ts`, `sight.spec.ts` and `stage.spec.ts` (a walk that throws leaves nothing running) run with the set.
