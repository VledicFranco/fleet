# `harness/src/unit/` · a harness, and the ways to make one out of others

The unit of composition: `(goal, world view) → (claim, operations, intents)`. This folder holds the harness interface, the combinators that make a harness out of harnesses, and a harness whose inside is a model, with the one protocol such a harness speaks. A harness's inside is a program (Effect) that requires no service: each call of a handle and each run of a part is a step it yields, and a harness that calls nothing may answer its result as a plain value. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 33 names (12 of them types) from 4 files, every line a re-export. 33 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../unit/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `capability`, `goal`, `topology`, `world`. From outside the folder: the `effect` package. Imported by: `evals`, `kernel`, `policy`, the package's door. |
| Ports | What a harness is lent, as arguments: a handle per capability it named (`uses`), and `ctx` to run a part, ask the deployment to pick one, and read the view again. It holds nothing else: no backend, no clock, no log. Its program's type requires no service (`HarnessRun`), so the compiler refuses one that asks the context for anything, and the kernel runs it on a fiber of its own started with an empty context, so a harness that captures its fiber finds nothing of the request there either. |
| Domain | Everything a harness may touch arrives as an argument and everything it changes leaves as a value, so a system of harnesses is a harness. The combinators: `seq`, `orElse`, `attempt` (a try that leaves no fact when it fails), `repeat`, `when`, `stage`, `routed` (the deployment picks) and `planned` (a planner names one step at a time and a worker does it), held to laws by generated tests. A model-driven harness is parametrized by what the research found to be the lever: the model, its role, the capabilities it may call, how much of the view it reads (`memory`, `memoryLimit`: the newest lines, and a view that was cut says how many older ones it left out, so what was read earlier is not taken for never read), how its calls are driven (`direct` or `react`, `maxSteps`), the lowest integrity it is shown (`floor`) and what its reply may carry (`output`: `full`, or `plan` for one that only names steps). The protocol is one JSON object read by a strict parser; an untrusted statement is fenced whole wherever it is shown (what it is about, what it says and its value: a name is one line and cannot close the fence), and a value from a record is written as a quoted JSON value. Every change a model proposes reaches the kernel, also one with a name nobody declared, so that the kernel refuses it and the run says so. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | A `run` line of the trace per harness run: how it ended, whether what it wrote was kept, how many facts, refusals and held changes, the ceiling on what it wrote, its calls and cost. |
| Documentation | This file; each file's header says what it holds and why. |

## What a builder types

What the kernel lends a run besides its handles (`Ctx`): `run` and `pick` (another harness, through the kernel), `view`, `now`, `spent`, `note`, and `propose` (a change decided at once, for a loop that must read what became of it before it goes on: `Proposal`) and `taint` (the lowest integrity of what shaped the run so far).

What `harness(spec)` and `modelHarness(spec)` take besides `id`, `summary`, `regions`, `uses` and `run`:

| Field | Unset | What it does |
|---|---|---|
| `understands` | no phrase | Phrases a goal in its field tends to carry. They become `declares.understands`, part of the pin. Read only when a goal names no region: `resemblance` ([`../topology/`](../topology/README.md)) compares the goal's words with the words of `summary` and of these phrases. A phrase is split into its words: it is never matched as a phrase. |
| `optional` | every capability is needed | Keys of `uses` (the names the harness gave, not the capabilities' own names) it can work without. Every other capability of `uses` goes into `declares.needs`, part of the pin. `route` passes over a harness when the goal's grant lacks a need (`grant`), and a run of it on such a goal ends `not_authorized`. The handle of an optional capability the grant lacks refuses each call (`not_granted`), a change proposed through it is refused (`not_granted`), and a model-driven harness's model is told its calls are not available. |
| `accepts(goal, view)` | every goal | The harness's own look at a goal before it runs. Only `route` asks it (a `routed` system, `ctx.pick`), and last: after the transition table, the region or the words, the needs and the floor. `false` is the rejection `declined`, and the goal goes to the next candidate at no cost. A part run directly (`seq`, `ctx.run`) is not asked. It is a function, so it is not in the pin. |
| `floor` | `model` | The lowest integrity it is shown, and the most tainted goal it takes: a goal under it is not sent to it (`taint`), and a run of it on one ends `not_authorized` and denies nothing. A harness that must work for an `untrusted` asker says `floor: 'untrusted'`. |
| `author` | `model` when it names a capability of effect `model`, else `code` | Who chooses what it writes. What a `model` author writes is labelled with the lowest integrity of what drove it. |
| `version` | `'1'`; for `modelHarness`, the model, the strategy and a digest of its role and levers | Part of the pin. |

What a run answers is `{ claim, ops?, intents? }`: `claim` from `solved`, `residual` or `suspended` ([`../goal/`](../goal/README.md)), `ops` on the view (`add`, `supersede`…), `intents` from `propose` ([`../capability/`](../capability/README.md)).

What the model of a `modelHarness` writes (`prompt.ts`), one JSON object a step, the first one in its reply. `strategy: 'direct'` offers it no capability: nothing to call, nothing to propose.

| Reply | Shape | How it is read |
|---|---|---|
| a call | `{"call": "<uses key>.<call>", "args": {…}}` | Exactly two parts around one dot. The key is the name the harness gave, in `uses`, to a `read` capability the goal's grant reaches; the call is one its `calls` list. Anything else is answered «… is not a capability you may call». |
| a finish | `{"finish": {"status", "answer", "certainty", "facts", "residual", "intents", "evidence"}}` | `status` is `solved`, `partial`, `out_of_scope`, `blocked` or `failed`; any other word is not a finish. With `output: 'plan'` or `'answer'` only that mode's part is kept, and an `answer` needs no `status`. |
| a change, in a finish's `intents` | `{"call": "<uses key>.<call>", "args": {…}, "why": "…"}` | The key names a `write` or `external` capability of `uses`. `why` is cut at 300 characters. There is no `undo`. A name that resolves to nothing still goes to the kernel, which refuses it (`intent_unknown_capability`), so the run does not end solved. |
| a step for someone else, in a finish's `residual` | `{"text", "skill", "domain", "args"}` | The goal that remains. With both `skill` and `domain` it names its region. |

A model-driven harness writes three `note` lines of its own in the trace: `model_reply_invalid` (a reply that was not the protocol), `reply_intents_dropped` (a planner or a writer that proposed a change) and `model_no_finish` (out of steps: the run ends `failed` with the note `no_finish`).

## Files

| File | What it holds | Lines |
|---|---|---|
| `combinators.ts` | the algebra. | 201 |
| `harness.ts` | the unit of composition. A harness is a function of a goal and a world view that answers what remains and what it learned: `(goal, view) → (claim, operations, intents)`. | 151 |
| `prompt.ts` | the words between a model-driven harness and its model. One protocol for every such harness: the model answers one JSON object, either a call to a capability it was offered or a finish that carries its claim, its facts with the evidence each rests on, and the intents it proposes. | 294 |
| `strategies.ts` | a harness whose inside is a model. Its parameters are what the research found to be the lever: which model, what it is told it is for, which capabilities it may call, how much of the world view it reads (memory), and how the calls are driven: one call (`direct`) or a loop of calls and observations with a hard number of steps (`react`). | 210 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/algebra.test.ts`](../tests/algebra.test.ts) | the combinators' laws on hundreds of generated harnesses; nesting to any depth |
| [`../tests/model.test.ts`](../tests/model.test.ts) | direct and react, evidence a model never saw, a reply that is not the protocol, step counts, what a model cannot call, memory, fencing, budgets, the strict parser |
| [`../tests/model-prompt.test.ts`](../tests/model-prompt.test.ts) | what a model is told of the grant, the calls a key reaches, the fence text from outside cannot close, one-line names and goals |
| [`../tests/plan.test.ts`](../tests/plan.test.ts) | `planned`, a planner that can state nothing, a later answer replacing an earlier one |
| [`../tests/rules.test.ts`](../tests/rules.test.ts) | what a model reads of the view, and that a cut view says so |
| [`../tests/effect.test.ts`](../tests/effect.test.ts) | a harness that asks the context for a service does not compile, and one forced past the compiler finds nothing there; a promise is not a program |
