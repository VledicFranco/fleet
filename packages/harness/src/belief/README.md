# `harness/src/belief/` · how sure, and on whose word

The two labels every fact carries and the arithmetic over them: how sure its author said it was (seven ordinal words, read through a calibration table) and where it came from (the integrity of its source, with a ceiling on what that source can make the system believe), plus the pooling of several statements of one claim into one belief. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 32 names (11 of them types) from 4 files, every line a re-export. 32 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../belief/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`. Nothing from outside the folder. Imported by: `capability`, `evals`, `goal`, `kernel`, `policy`, `topology`, `unit`, `world`, the package's door. |
| Ports | None: arithmetic over values. A calibration table and the pooling discount arrive as arguments. |
| Domain | A harness never writes a number: it picks one of `ruled_out … established`, and a table fitted on graded outcomes says what each word has meant (few outcomes stay near the prior). Integrity is a chain, `untrusted < model < principal < record`, with ceilings 0.50, 0.75, 0.90 and 0.99: a ceiling bounds how far a source moves belief, for a claim or against it, so text nobody vouched for can no more rule a record out than rule its own value in. A statement against one value is not a statement for another. Statements that go back to the same evidence root count once; different roots add in log-odds, each discounted (0.65 by default, fitted from graded claims); strong statements on both sides are kept as a conflict, not averaged. The pooled belief is bounded as each statement is: a root is whatever a fact cites, so one author restating a claim over several records has several roots. What the roots of one kind of source add together therefore stops at that kind's ceiling (six statements by a model weigh, for or against, what one at its ceiling does), and the belief cannot pass the ceiling of the best integrity that added something to it: a statement that says «open» lends its ceiling to nobody. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | None of its own: its numbers are the `p`, `roots` and `conflict` of each belief in a world view. |
| Documentation | This file; each file's header says what it holds and why. |

## Files

| File | What it holds | Lines |
|---|---|---|
| `certainty.ts` | how sure a harness says it is, and what that has meant. A harness never writes a number: it picks one of seven ordinal labels when it finishes, and a table fitted on outcomes it did not see turns each label into the share of facts with that label that were true. | 83 |
| `evidence.ts` | what a fact rests on. A piece of evidence is one observation a capability returned during a run: which capability and call, the root it goes back to (the record, the document, the catalog version, the model), and the integrity of that source. | 21 |
| `integrity.ts` | where a fact came from, kept apart from how sure its author was. A harness cannot write this label: the kernel assigns it from the evidence the fact cites, and a fact derived from others takes the lowest label among them. | 61 |
| `pooling.ts` | how several statements of one claim become one belief. Three rules, all arithmetic, all in code (never asked of a model): the same evidence root counts once however many harnesses repeat it; different roots add in log-odds, each discounted by a fitted factor because even different sources share errors; and statements for and against a claim are kept as a conflict when both are strong, not averaged away. The belief is the same whatever order the statements arrived in: at one strength the better kind of source comes first, then the kind's name. Known limit: one more agreeing statement can lower a belief, when it takes the place of the root counted in full and its own kind is already at its ceiling (a record at 0.9 with a model at 0.9 gives 0.964; a second model at 0.95 brings it to 0.926). | 119 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/belief.test.ts`](../tests/belief.test.ts) | the lattice's laws, ceilings, calibration fitting, pooling and its bounds |
| [`../tests/evals.test.ts`](../tests/evals.test.ts) | the simulations: counting a root once and the discount against naive pooling; calibration error falling with graded outcomes |
| [`../tests/teeth.test.ts`](../tests/teeth.test.ts) | the ceilings of the person's word and of a record; a ceiling under one half; what a second root is worth; where a conflict starts; a kind of source's ceiling, low or under the prior; a record's root a model restates; every step of the fitted discount |
