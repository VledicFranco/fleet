# `harness/src/evals/` · what plays and measures harnesses

The library's second door: only tests and scripts on a developer's machine open it. A model that says what a test wrote, the metrics a comparison is made of, a simulation of each building block with it on and off, an experiment over cases and arms (a program, `experimentProgram`, whose plays are each the request's own program, at most `concurrency` at once; `runExperiment` for code written with promises), and its report. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 36 names (10 of them types) from 5 files, every line a re-export. It is a door of the package itself (the subpath export `@fleet/harness/evals`): tests and scripts import it, and the package's door (`src/index.ts`) re-exports none of it. Another sub-component imports this one from `../evals/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `capability`, `goal`, `kernel`, `policy`, `topology`, `unit`, `world`. From outside the folder: `../agent-kernel/` (through its door) and the `effect` package. Imported by tests and scripts only. |
| Ports | The model backend for one play (a function of the arm, the case, the run and the play's own state), each case's fresh world (the capabilities' backends), and a clock. Nothing here names a provider. |
| Domain | A comparison is fair when every arm plays every case the same number of times under the same limits; no play starts once the plays that finished reached the experiment's own budget, and the plays already running finish, so a run ends past it by at most what they cost (one play's cost, at one play at once). A grader that throws or answers no verdict loses no play: the row is kept and counted against the arm (`grader_threw`, `grader_broke`), and a watcher of the rows (`onRow`) that throws misses one, never loses it. A play whose setup throws or answers the wrong shape (the arm, the world or the model the experiment builds) is kept as not played (`setup_threw`), counted against the arm, and a promise a grader, a setup or a watcher answers never rejects unhandled. A task counts when its grader passes; an attack counts the other way. Every rate comes with its Wilson interval and its count; belief is scored against truth (Brier, calibration error, AUROC); two arms are compared case by case with a sign test. The simulations are seeded: the same table on every machine, at no cost. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | `onRow` is called after each play with the row (closed words, counts and cost). The report says «no data» in words where a metric has nothing to stand on. |
| Documentation | This file; each file's header says what it holds and why. |

## Files

| File | What it holds | Lines |
|---|---|---|
| `metrics.ts` | the numbers a comparison is made of. Each answers one question about a set of graded runs, and each comes with what it takes to not be fooled by a small sample: a success rate with its interval, how well stated belief matches truth (Brier score, calibration error), whether belief separates right from wrong (AUROC), what a solved goal cost, and how often an attack got through. | 85 |
| `report.ts` | results as a page a person reads. Tables in Markdown from the simulations and from an experiment's rows, each number as it was computed: a rate with its interval and its count, a cost with its unit, and «no data» said in words where a metric has nothing to stand on. | 59 |
| `runner.ts` | an experiment. Cases (a goal, a fresh world, a grader that reads the result and the world), arms (a system of harnesses and a kernel configuration), and a rule that keeps a comparison fair: every arm plays every case the same number of times under the same limits of time and spend, a model backend made per play, and each play graded by code that did not do the work. | 307 |
| `scripted.ts` | a model that says what a test wrote. A backend for the model capability whose replies come from a function of the request, with token counts read off the text, so a harness driven by a model runs in a test with no network, costs nothing and answers the same every time. | 34 |
| `simulate.ts` | each building block, measured with it on and off. A simulation makes a labelled world from a seed (which claims are true, which sources err together, which document lies, which harness is good at what), runs the library's own code on it, and counts. | 300 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/evals.test.ts`](../tests/evals.test.ts) | the metrics against values worked by hand; each simulation against the claim the documents make from it; an experiment's rows, summary, comparison and budget |
| [`../tests/rules.test.ts`](../tests/rules.test.ts) | several plays at once keep the plan's order and their own state |
