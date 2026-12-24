# `hub/src/observe/` · what fails, what is refused, and her tools, in numbers

How often a part of Fleet failed, what it turned down and which tools the supervisor used, by day (roadmap O-4), so that the owner
can ask Lysica what goes wrong, and her daily review (V-14) has something to read. A sub-component of [`@fleet/hub`](../../README.md).

## Interface
[`index.ts`](index.ts): `Observe`. `answered(a)` takes how a call of the API's ended, `read(days, until?)` gives the days asked for;
`start`, `write` (as the hub stands by and stops) and `close` are its feature's (`api/features.ts`). The route is `api/observe.ts`,
the shapes and the form of every name `@fleet/protocol`'s `observe.ts`, the contract [`docs/spec.md`](../../../../docs/spec.md)
«What fails, in numbers».

## Boundary
It is told what happened and changes nothing but its own numbers. The owner and the supervisor read them (she in her conversation with
Claude), and no outside service gets any. Of a call it is given its
route's own pattern, its feature, who called and the status, never the request: there is no id, address or word to keep. It acts on
nothing it counts, and asks nobody.

## Ports
What `api/server.ts` says of each answer that is an error, and of each such end of what is done once (`Feature.answered`, `Ctx.countOnce`), the hub's bus (`event`), registry (whose session it
is), file (`db.state`: `observe.days`) and `announce`, the zone the owner is in (given by `api/features.ts`), and the clock.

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

## Inside
`counts.ts` (how a day adds up, what is told; pure) ← `observe.ts` (what is heard and kept). What was counted waits in memory at most
ten seconds, so that a page refused over and over costs the file one write and not hundreds; it leaves memory only once it is written. Two hubs of a
release both count, from their start to their last answer, and each write adds to what is there.

## Verification
[`observe.test.ts`](observe.test.ts) on a real file with a clock of its own; [`../api/observe.test.ts`](../api/observe.test.ts) over
HTTP; `packages/mcp/src/observe.test.ts` for her tool; `packages/e2e/tests/supervisor.spec.ts` for a refusal she reads back.

## Observability
`observe.errors`, on the page's list of events. A count that cannot be written is one line in the log until it can be again, stays in
memory for the next try, and never fails the call it is about.

## Documentation
This file says why; the spec says what.
