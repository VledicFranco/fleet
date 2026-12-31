# `hub/src/observe/` · what fails, what is refused, her tools, and how the computers hold up, in numbers

How often a part of Fleet failed, what it turned down and which tools the supervisor used, by day (roadmap O-4), so that the owner
can ask Lysica what goes wrong, and her daily review (V-14) has something to read. And which of their computers keeps dropping out, or
is slow to type on, or whether it is their own line (O-19). A sub-component of [`@fleet/hub`](../../README.md).

## Interface
[`index.ts`](index.ts): `Observe`. `answered(a)` takes how a call of the API's ended, `read(days, until?)` gives the days asked for,
`health(days, until?)` how each computer is now and held up on them; `start`, `write` (as the hub stands by), `stop` (as it stops: from
there on the hub ends every link itself) and `close` are its feature's (`api/features.ts`). The routes are `api/observe.ts`,
the shapes and the form of every name `@fleet/protocol`'s `observe.ts`, the contract [`docs/spec.md`](../../../../docs/spec.md)
«What fails, in numbers» and «How the computers hold up».

## Boundary
It is told what happened and changes nothing but its own numbers. The owner and the supervisor read them (she in her conversation with
Claude), and no outside service gets any. Of a call it is given its
route's own pattern, its feature, who called and the status, never the request: there is no id, address or word to keep. Of a typed key it
is given how long it took and on which way, never what it was; of a computer and a session it keeps the id. It acts on
nothing it counts, and asks nobody: the page says by itself when a computer goes offline.

## Ports
What `api/server.ts` says of each answer that is an error, and of each such end of what is done once (`Feature.answered`, `Ctx.countOnce`), the hub's bus (`event`; `key.took`, a
`KeyWay` of `fleet/relay.ts`), registry (whose session it is, which computers there are), file (`db.state`: `observe.days`, `observe.gone`), `respondingNodes` (a ping to each linked computer) and
`announce`, the zone the owner is in (given by `api/features.ts`), and the clock.

## Domain
- **Refused or failed.** A 4xx is Fleet saying no. So is a 503: a part that is off, a computer that is away, a release under way.
  Any other 5xx is a fault. Only faults are told of: refusals are mostly Fleet working as it should. One is not: a message of the owner's of
  which nobody can tell whether it arrived is a 409, so a computer that takes them and never answers shows among the refused, as `fleet_counts` says.
- **`none` is what is not there.** An address that is no route counts under `none` as its feature and as its route: what was sent is a word
  of whoever sent it, and is not kept. The page's login is a route (`POST /api/login`) of no feature, so its feature alone is `none`.
- **Once, however often it is sent.** The owner's page sends a message until it knows what became of it, and a browser an answer once more
  when its line is cut. Counted by what each was answered, one message whose computer was away for 45 seconds was sixteen faults, and set
  off the day's warning. So what has a mark counts as it ends, by the hub that learns how, and `not known yet` counts as nothing. What the counts then do not show is in the spec.
- **Ten in a day, and not a share.** Where little happens, one failure of two calls is half. The tenth writes `observe.errors`, in
  the same transaction as the count that reached it: of two hubs on one file one tells it, and after a restart nobody again.
- **A day is the owner's,** by the zone their page last said, and a count's day is decided as it is counted, not as it is written.
- **Two hundred names.** Routes, kinds and tools are few, and their names are Fleet's and Claude Code's. Should something make up
  tools, the day stays small: one more than two hundred counts as `other`. A call keeps its feature then, so what a feature failed is always whole.
- **A name is one Fleet knows, or `other`.** What is not in a name's form is none (`COUNTED_NAMES`). A form alone still lets a slug of
  somebody's words through, and a computer writes some kinds of event and names her tools: of the failures it can write, only those Fleet's
  own code there tells of keep their name (`countedName`), and which tools there are is known where they are offered, so `fleet_counts` puts
  the unknown ones under `other` (`packages/mcp/src/observe.ts`).
- **Whose word it is.** Only the computer that reports her session is heard on what she used. Whoever holds the node token can report a
  session of hers, and so forge these numbers (threat model T-2), as any session on her computer can (T-4).
- **A drop is any end of a link that no release and no end of the hub explains** (`linkSaid`). Asleep, shut, crashed and off the network cannot be
  told apart from here, and need not be: for how long it was away does that, one drop of hours or many of seconds. A computer often knows first that its line
  was cut and dials again over the link the hub still has open; the hub sees no link end then (it closes that one itself), so `node.connected` says so (`again`), or
  half of a bad line would be missed.
- **A release explains a link's end only once the computer said that it restarts into it,** until its keeper's verdict. A rollout asks it an hour and more before,
  while it builds and waits for its turns, and a line that flaps in that time is a bad line.
- **The time away belongs to the day it went,** and is known once the computer is back, perhaps on another hub: who is away is written down at once (`observe.gone`).
- **Two ways, never one number.** A key is slow on the way to its computer or on the way to the owner's page, and only one of the two is
  the computer's doing. The way to the page is the owner's line, whichever session they typed in, so the day has it over all of them.
- **Counts in steps.** Averages of two hubs do not add up, and hide the slow keys. How many keys there were never leaves `health.ts`: how much the owner
  uses Fleet is theirs alone (H-12), so she is told only that they were few.
- **Not counted is not none.** A day that only a hub from before O-19 wrote has no `computers`, and `health` leaves it out; an empty list says that nothing happened.

## Inside
`health.ts` (what a link's end counts, steps, a day of the computers; pure) ← `counts.ts` (how a day adds up, what is told; pure) ← `observe.ts` (what is heard and kept). What was counted waits in memory at most
ten seconds, so that a page refused over and over costs the file one write and not hundreds; it leaves memory only once it is written. Two hubs of a
release both count, from their start to their last answer, and each write adds to what is there.

## Verification
[`observe.test.ts`](observe.test.ts) and [`health.test.ts`](health.test.ts) on a real file with a clock of its own (both on `observe.testkit.ts`);
[`../api/observe.test.ts`](../api/observe.test.ts) and [`../api/health.test.ts`](../api/health.test.ts) over HTTP and real links, the hub's stop and a release
through the hub's own list of features; `packages/mcp/src/observe.test.ts` for her tools; `packages/e2e/tests/supervisor.spec.ts` for a refusal she reads back,
and a key typed in a real browser.

## Observability
`observe.errors`, on the page's list of events; of the computers nothing, for `node.connected` and `node.disconnected` are there already. A count that cannot be written is one line in the log until it can be again, stays in
memory for the next try, and never fails the call it is about.

## Documentation
This file says why; the spec says what.
