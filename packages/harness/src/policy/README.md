# `harness/src/policy/` · what a deployment decides once

The policy a deployment declares before anything untrusted is read, as data, and the two decisions code takes from it: where a goal goes, and what happens to a proposed change. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 19 names (10 of them types) from 2 files, every line a re-export. 19 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../policy/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `capability`, `goal`, `topology`, `unit`, `world`. Nothing from outside the folder. Imported by: `evals`, `kernel`, the package's door. |
| Ports | None: both decisions are pure functions of their arguments. A source of chance is an argument, read only when the policy ranks by a draw. |
| Domain | Which harness may hand to which (a table: open, or a closed list), how many hand-offs a request may take, whether what a model was shown caps what it writes (`strict`) or only what it observed does, how candidates are ranked (`mean`, `optimistic`, `sample`), and what a change needs: the lowest taint that goes through unasked (`minTaint`), when a person must endorse it (`below`, `always`, `never`), and a floor under which it is refused outright and never offered to a person (`refuseBelow`), per effect or per capability. Which harness comes next is never a harness's word: a residual names where it belongs and `route` decides. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | Its decisions are in the log and the trace: an `intent` line with `perform`, `hold` or `refuse` and a closed reason; a `routed` line with the rejections counted by reason. |
| Documentation | This file; each file's header says what it holds and why. |

## What a builder types

`policy(taxonomy, over)` fills what `over` leaves out: `transitions` open, `maxHops` 6, `effects` `DEFAULT_EFFECTS`, `exposure` `strict`, `routing` `{ rank: 'optimistic', resemblance: 0.15 }`. A field given replaces its default whole: nothing is merged.

`effects` is `{ write, external, byCapability? }`. `write` and `external` are both required. `byCapability` is a rule of its own for one capability, keyed by the capability's `name` (`'crm.notes'`, never the key a harness gave it in `uses`): `byCapability: { 'crm.notes': { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' } }`. For that capability it replaces the rule of its class whole. `{ ...DEFAULT_EFFECTS, byCapability: { … } }` adds one to the defaults.

| Field of a rule | Values | What it says |
|---|---|---|
| `minTaint` | `untrusted`, `model`, `principal`, `record` | The lowest taint that may drive the change with nobody asked. |
| `endorse` | `always`, `below`, `never` | `always`: a person endorses each one. `below`: only one whose taint is under `minTaint`. `never`: one under `minTaint` is refused. |
| `refuseBelow` | an integrity, optional | A taint under which the change is refused and never offered, also when a person said yes. |

| Ready-made | `write` | `external` |
|---|---|---|
| `DEFAULT_EFFECTS` | `{ minTaint: 'principal', endorse: 'below' }` | `{ minTaint: 'principal', endorse: 'always' }` |
| `PROPOSE_ONLY` | `{ minTaint: 'principal', endorse: 'always' }` | `{ minTaint: 'principal', endorse: 'always' }` |

`decideEffect` answers the first row that applies, and the kernel writes it as the `intent` line of the log. The line's `why` is one of these six words and no other (its type is `string`: the list is closed by this one function, which is all that writes it).

| Order | When | Decision | `why` |
|---|---|---|---|
| 1 | the goal's grant, met with the harness's, does not allow the capability and its effect | `refuse` | `not_granted` |
| 2 | the capability is not a `write` or an `external` | `refuse` | `not_an_effect` |
| 3 | the taint is under `refuseBelow` | `refuse` | `tainted` |
| 4 | a person endorsed this change | `perform` | `endorsed` |
| 5 | `endorse` is `always` | `hold` | `always_endorsed` |
| 6 | the taint is at least `minTaint` | `perform` | `allowed` |
| 7 | `endorse` is `never` | `refuse` | `tainted` |
| 8 | otherwise (`below`) | `hold` | `tainted` |

`tainted` is the word of a refusal and of a hold: read it with the decision. The taint of a change is the lowest integrity of what drove it: the goal's taint, what the proposing run's handles answered and, for a harness a model drives under `strict`, the facts it was shown.

A harness `route` passes over is counted on the `routed` line under one of six words (`REJECTIONS`), checked in this order: `tried`, `transition`, `region`, `grant`, `taint`, `declined`.

## Files

| File | What it holds | Lines |
|---|---|---|
| `decide.ts` | the two decisions code takes for a run. Which harness a goal goes to: the declarations filter (allowed from here, on its region or resembling its words, able to work under the goal's grant, accepting input as tainted as the goal), what each has shown ranks, and the harness's own look at the goal has the last word. | 101 |
| `policy.ts` | what a deployment decides once, before anything untrusted is read. The policy is data: the map of its work, which harness may hand to which, how many hand-offs a request may take, how much of what a model was shown caps what it writes, and what a change to the world needs before it happens. | 87 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/kernel.test.ts`](../tests/kernel.test.ts) | a write under untrusted influence waits; what reaches someone outside always waits |
| [`../tests/kernel-routing.test.ts`](../tests/kernel-routing.test.ts) | the transition table; what was shown outranks what was declared |
| [`../tests/rules.test.ts`](../tests/rules.test.ts) | a change under the rule's floor is refused and no yes performs it |
| [`../tests/model.test.ts`](../tests/model.test.ts) | a policy that only counts what a run observed |
| [`../tests/teeth.test.ts`](../tests/teeth.test.ts) | each rejection by its reason; the resemblance a goal's words must reach; what was shown against how closely the place was declared; the three rankings; a call that is not a change is refused; the decision on a change, row by row |
