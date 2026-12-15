# `harness/src/world/` · the world view, as a projection of a log

What a harness reads and what it may ask to change: facts, artifacts and directives; the operations a harness returns; the append-only log they become; the code that applies them; the view the log projects to; and conditions on a view written as data. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 39 names (20 of them types) from 7 files, every line a re-export. 39 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../world/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`. Nothing from outside the folder. Imported by: `capability`, `evals`, `goal`, `kernel`, `policy`, `unit`, the package's door. |
| Ports | None. The moment a view is projected at is an argument (`now`), so a test fixes it. |
| Domain | A world view is never stored or edited: it is what the log projects to, so a retraction is one more line. A harness returns operations and code applies them: a fact takes the lowest integrity among the evidence and facts it cites, one that cites nothing is the model's word, and the kernel's ceiling for the run caps it. Replacing or retracting a fact needs evidence at least as good (otherwise the new statement stands beside the old), and so does attaching evidence to a fact someone else wrote, since less trusted evidence would lower it; a fact stops standing when anything it was derived from does. A view with a floor withholds the facts, directives and artifacts under it and says how many facts it withheld; `lowest` is the least trusted thing it does show, artifacts included. A fact about an effect (`effect:…`) is the kernel's to write and nobody else's to replace, retract or lower; a refused part of a batch does not sink what was derived from it. A goal's «done» is a check: data that code which did not do the work can run. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | Every operation that could not be applied is a line of the log with a closed reason (`unknown_fact`, `not_live`, `lower_integrity`…); nothing is dropped silently. |
| Documentation | This file; each file's header says what it holds and why. |

## Files

| File | What it holds | Lines |
|---|---|---|
| `apply.ts` | the only way a world view changes. A harness hands in operations; this turns the ones that hold into events and records the ones that do not. | 219 |
| `checks.ts` | a condition on the world view, written as data. A goal's «done» and a protected condition are both one of these, so code that did not do the work can test them, a trace can store them and a policy can be read without running anything. | 52 |
| `events.ts` | the log. The world view is not stored: it is what the events below project to (project.ts), so any harness may be shown the trace and a retraction is one more line, never an edit. | 27 |
| `facts.ts` | what a world view holds. A fact is one claim (a subject, a predicate and a value, so code can tell two statements of the same thing from two different things), the label its author gave it, and what the kernel stamped on it: who wrote it, the evidence and roots it rests on, the facts it was derived from, the integrity of its source and the interval it holds for. | 58 |
| `log.ts` | one reading of the log, shared by what applies operations and what projects a view. It answers three questions: which observations exist, what each fact is now (after any evidence attached to it), and whether it still stands. | 77 |
| `ops.ts` | what a harness may ask of the world view. It never returns a new view: it returns operations, and code applies them (apply.ts). | 45 |
| `project.ts` | the world view, computed. It is a projection of the log at a moment: the facts that still stand, one belief per thing claimed (pooled in code from every standing statement of it, a shared root counted once), the conflicts kept as conflicts, and the artifacts and directives as written. | 166 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/world.test.ts`](../tests/world.test.ts) | labels, refusals by name, replacing and retracting, derivation chains, expiry, roots, floors, determinism, checks |
| [`../tests/kernel.test.ts`](../tests/kernel.test.ts) | a lower-integrity statement cannot replace a better one; a broken protected condition is not applied |
| [`../tests/evals.test.ts`](../tests/evals.test.ts) | the retraction and poisoning simulations |
| [`../tests/teeth.test.ts`](../tests/teeth.test.ts) | each refusal by its operation and reason; a fact replaced earlier in a batch no longer stands for the rest of it; the lengths a harness's texts are cut to |
