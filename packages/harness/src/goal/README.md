# `harness/src/goal/` · what is asked, and how a run ends

A goal as a value that travels between harnesses, and the closed union a run ends with. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 19 names (8 of them types) from 2 files, every line a re-export. 19 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../goal/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `capability`, `topology`, `world`. Nothing from outside the folder. Imported by: `evals`, `kernel`, `policy`, `unit`, the package's door. |
| Ports | None. |
| Domain | A goal carries what a hand-off tends to lose or forge: a test of being done that code can run, the taint of whatever shaped its words, the grant it was given (which only shrinks on the way), the request it serves and how many hand-offs it has taken. A run ends one of three ways that code can tell apart: solved (and whether the goal's own test agreed), residual (what remains, with a reason from a closed list, so «not my field» is never read as «I failed»), or suspended (waiting for a person's endorsement or an answer). |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | An `opened` line of the trace per goal: its root, hops, taint and region. Never its words. |
| Documentation | This file; each file's header says what it holds and why. |

## What a builder types

A harness states a claim with one of four functions (`outcome.ts`); the kernel answers the outcome.

| Claim | What the harness says, and what the kernel makes of it |
|---|---|
| `solved(note?)` | The goal is done. The outcome is `solved` with `verified: true` when the goal's own test holds, `unverified` when it has a test that does not hold, and `solved` with `verified: false` when it has none. |
| `residual(reason, goal?, note?)` | Something remains. `reason` is one of the twelve `REASONS` below. `goal` is what remains, in one of three forms. Left out: the goal the run was given. A draft (`{ text, region?, args?, done?, protect?, grant? }`): one more hop, which the kernel stamps with an id, a taint no better than the run's, a grant no wider, the parent's `args` when the draft has none, and its region only if it is on the map. A goal the kernel made: that goal, as the kernel holds it. `note` is one word for whoever reads the outcome (`needs_a_deal`). |
| `suspended(awaiting, note?)` | The run waits for something outside it: `awaiting` is `{ kind: 'endorsement' \| 'input' \| 'time', what, intents? }`. A harness that proposes a change does not say this: the kernel ends its run suspended when a change is held. |
| `passOn(outcome)` | What a harness that ran another claims: the inner run's outcome, as it came. |

`note` travels on the outcome (`result.outcome.note`, and what `ctx.run` answers); the trace's `run` line does not carry it. The kernel writes words of its own there, among them `effect_failed` when a change it went to perform failed, and `effect_refused` or `step_not_authorized` when something was denied on the way. Of those two, a note the harness gave stands in their place on any ending but `solved`.

| Reason | Whose | When |
|---|---|---|
| `out_of_scope` | the harness's | Not its field: send it on. |
| `partial` | the harness's | It did part. |
| `blocked` | the harness's | Something it needs is missing. |
| `failed` | the harness's | It tried and could not. Counts against it. |
| `unverified` | the kernel's | It said solved and the goal's test says no. Counts against it. |
| `budget` | the kernel's | Out of time, spend or runs, or the person stopped it. |
| `hop_limit` | the kernel's | More hand-offs than the policy's `maxHops`. |
| `loop` | the kernel's | Too deep, or the same harness on the same goal with nothing new to go on. |
| `no_harness` | `routed`'s | Nobody on the map takes it. |
| `not_authorized` | the kernel's | The grant lacks what the harness needs, or the goal is more tainted than its floor; a change was refused (note `effect_refused`); a step found only harnesses the request may not use (note `step_not_authorized`). |
| `protected` | the kernel's | Its operations broke a protected condition. Counts against it. |
| `crashed` | the kernel's | It threw. Counts against it. |

## Files

| File | What it holds | Lines |
|---|---|---|
| `goal.ts` | what is being asked, as a value that travels. | 122 |
| `outcome.ts` | how a run ends, as a closed union. Three ends, and code can tell them apart: the goal is solved; something remains (with the goal that remains and a reason from a closed list, so «not my field» is not read as «I failed»); or the run waits for something outside it (a person's endorsement, an answer, a time). | 51 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/kernel.test.ts`](../tests/kernel.test.ts) | a goal is solved when its own test says so; a harness that says «solved» without it is not believed; hand-offs are bounded |
| [`../tests/model.test.ts`](../tests/model.test.ts) | what a model hands on names a place on the map |
| [`../tests/plan.test.ts`](../tests/plan.test.ts) | a step keeps its place and its arguments |
