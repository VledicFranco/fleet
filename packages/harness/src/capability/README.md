# `harness/src/capability/` · what a harness may touch, as a value

A capability is a named set of calls with two labels a policy reads without running it (what its calls do, how far their answers are trusted). This folder holds the definition, the grant that only shrinks, the broker every call goes through, a change to the world as an intent before it is an act, the meter and its limits, and a model as one more capability. A call is a program (Effect): it answers what was observed or fails with one of two typed errors, `CapabilityDenied` (not made, with a closed word) or `BackendFailed` (the backend threw). A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 61 names (31 of them types) from 6 files, every line a re-export. 61 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../capability/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `world`. From outside the folder: the `effect` package. Imported by: `evals`, `goal`, `kernel`, `policy`, `topology`, `unit`, the package's door. |
| Ports | The backends: a record from capability name to the object that answers its calls, handed to the broker by whoever runs the request (the kernel reads it from the run's context). The clock and the deadline arrive the same way. A backend stays plain code with promises (an adapter): the broker makes each call a program and hands the backend an `AbortSignal` that aborts when the program is interrupted. A backend whose own code is a program may answer that program, with everything it needs already provided: the broker runs it in the call's own fiber, so the deadline and a stop interrupt it, its failure is the backend's and its defect stays a defect. A definition holds no backend. |
| Domain | A harness holds handles, never a backend, cut to the goal's grant met with what the harness declared. A call answers the value and the id of the evidence to cite. A capability whose calls change something or reach someone is never callable: it is proposed as an intent, whose id is a digest of the request, the capability, the call and its arguments, so the same intention is performed once. What was performed is put back newest first, each change with ten seconds of its own, and what cannot be is reported as standing; performing and putting back never fail as programs (whatever went wrong is the change «failed»). At the run's deadline a call is interrupted and abandoned, whether or not its backend listens. One answer may be trusted less than the capability declares (`lowerWhen`), never more. Every call is counted under the harness's name against the run's limits; a model call is priced from its tokens at the dearer of the model asked for and the model the reply names, and one that reports none (or zero), names no model or is no reply at all is counted by its length, never as free. A call is counted when it is made, so one cut short (by the harness's own timeout, the deadline or a stop) still counts, priced at the model it asked for from what it sent and the whole reply it allowed (at most 128,000 tokens); one the backend failed counts as a call and costs nothing; a call the backend answered is recorded as made whatever the capability's own code (`spent`, `rootOf`, `lowerWhen`) makes of the answer, so a change the backend made is never reported as not made; a `spent` that throws fails the call as `BackendFailed`, and the limits still see it. A call is made with one JSON copy of its arguments, which the backend is handed, the meter measures and the evidence reads: a getter, a `toJSON` or a hidden field cannot make it look smaller to one than to another, and arguments JSON cannot hold are refused (`not_json`). A run's handles close when the run ends: whatever it left running is refused (`run_ended`). Only the broker's own refusal of a call out of budget or time is read as one (`isOutOfBounds`), and only while the request really is out of bounds; a refusal a harness built, or kept from another request, is its own failure. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | Each call is one line of the trace: harness, capability, call, how it ended (a closed denial word), the evidence id and the milliseconds. Never an argument or an answer. The meter's totals by harness are in every result. |
| Documentation | This file; each file's header says what it holds and why. |

## What a builder types

| Name | What it is |
|---|---|
| `capability<Api>()({ name, effect, integrity, lower?, lowerWhen?, rootOf?, spent?, calls?, previews? })` | A capability's definition. `name` is the key of a grant, of a declaration's needs, of the backend table and of a policy's `byCapability`. `effect` is `read`, `model`, `write` or `external`. |
| `calls: { <call>: { does, args? } }` | Optional. Each call in a sentence and the shape of its argument, both plain text that nothing parses. What reads it is the next table. |
| `propose(def, call, args, { why, undo? })` | A change as a harness returns it in `intents`: `{ capability: def.name, call, args, why, undo? }`. `call` and `args` are typed by the capability's own calls; `why` is one sentence for whoever endorses it. The kernel stamps `id`, `effect`, `by`, `taint`, `root` and `at`. |
| `previews: { <call>: <call> }` | Optional, for a capability that changes something. By call, the call of the same capability that prepares what a person is shown when that change is held for their yes; it changes nothing of the system of record. The kernel makes it at once for a change a run proposes while it goes on, with the change's own arguments, and hands the run its answer. |
| `compensations: [<call>, …]` | Optional. The calls of the capability that put a change back. A change's `undo` names one of them and no other, or the change is not made: the kernel makes a way back with nobody asked when a try is discarded. Unset: no change of the capability can name a way back. |
| `undo: { call, args }` | The call of the same capability that puts the change back, one of its `compensations`. `call` is typed by the capability's calls; `args` is any JSON, written when the change is proposed, so it cannot carry what the change answered (the id of the row it made). |
| `readEffects(log)` | What a log says of its changes: `intents` by id, and the ids `performed`, `held`, `endorsed`, `refused` and `standing`. |

`calls` is read in four places. A harness written as code reads through its handles, which do not read it: a handle answers any call its backend has, and refuses one it lacks (`unknown_call`).

| Reader | A capability that lists its calls | One that lists none |
|---|---|---|
| `../unit/prompt.ts` `listCalls` | A model-driven harness's model is told each one, as `- <uses key>.<call> <args>: <does>`: under «You may call» for a `read`, under «You may propose» for a `write` or an `external`. | The model is told nothing of it. |
| `../unit/strategies.ts` `modelHarness` | A model's call that names another is answered «… is not a capability you may call». When the goal's grant does not reach the capability, its calls are named to the model as not available. | Any name goes to the backend. Nothing is named as not available. |
| `../kernel/machine.ts`, on each proposed change | A change that names another call is not made and not offered: the trace gets a `note` line `intent_unknown_call`, and the request does not end solved (`effect_refused`). So a way back left out of `calls` cannot be proposed. | Any call the backend has can be proposed, its way back included. |
| `../kernel/machine.ts` `intentionOf` | What later harnesses are told of a change names the capability and the call. | It names the capability only. |

`undo` is read in one place: `compensate` (`effects.ts`), which the kernel calls only when it discards a try (`discard` in `../kernel/machine.ts`). A try is a run started with `{ atomic: true }`: each part of `orElse`, the part of `attempt`, a harness's own `ctx.run(part, goal, { atomic: true })`. It is discarded when it ends residual, crashes or runs out of budget. Each change it performed is then put back by its `undo` call, newest first, and the log gets an `effect` line `compensated` (or `compensation_failed`); one with no `undo` stays, and is counted on the `run` line as `standing`. The kernel never puts back a change of a run that was kept: `compensate` leaves through the door for a caller that wants to, and nothing in the library calls it for a person. An intent a model-driven harness proposes carries no `undo`: `../unit/strategies.ts` builds it from `call`, `args` and `why`.

## Files

| File | What it holds | Lines |
|---|---|---|
| `broker.ts` | the one place a harness's calls go through. A harness never holds a backend: it holds handles the broker made for the capabilities it named, cut to what its goal's grant allows. | 290 |
| `define.ts` | what a harness is allowed to touch, as a value. A capability is a named set of calls (read the CRM, ask a model, write a note) with two labels a policy reads without running it: the kind of effect its calls have, and the integrity of what they return. | 69 |
| `effects.ts` | a change to the world, as a value before it is an act. A harness cannot call a capability that writes or reaches someone: it proposes an intent (which call, with what, why, and how it is undone), and code decides whether it is performed, held for a person's endorsement or refused. | 182 |
| `grant.ts` | authority as a set that only shrinks. A grant names the capabilities and the kinds of effect whoever holds it may use. | 36 |
| `meter.ts` | what a run spent, counted where it is spent. Every call a harness makes goes through the broker, which adds it here under the harness's name: calls, model calls, tokens, list-price dollars and time. | 80 |
| `model.ts` | a model, as one more capability. The request and the reply name no provider: text in, text out, the model's id and what the call spent. | 118 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/capability.test.ts`](../tests/capability.test.ts) | grants as intersections, handles and their refusals, limits, pricing, intents performed once, compensation, held and refused intents, a backend that answers a program, and names never read off an inherited key |
| [`../tests/rules.test.ts`](../tests/rules.test.ts) | one answer trusted less than the next (`lowerWhen`) |
| [`../tests/kernel.test.ts`](../tests/kernel.test.ts) | a call that outlives the deadline is abandoned and its backend told to stop |
| [`../tests/effect.test.ts`](../tests/effect.test.ts) | a call fails with one of two typed errors, read by kind; a stopped request aborts the backend's signal |
