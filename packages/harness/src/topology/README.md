# `harness/src/topology/` · the declared map, and what was shown on it

The ontological topology: a closed map of skills and domains a deployment draws, what each harness declares about itself on it (as data, with a digest a person can pin), what each has shown it can do (kept apart from what it says), and what the map covers before anything runs. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 29 names (8 of them types) from 4 files, every line a re-export. 29 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../topology/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports, through their doors: `base`, `belief`, `capability`. Nothing from outside the folder. Imported by: `evals`, `goal`, `kernel`, `policy`, `unit`, the package's door. |
| Ports | None. A source of chance is an argument where a draw is taken (`sample`). |
| Domain | A region is a skill in a domain; domains nest by dots and a declared region covers what is inside it; the closer declaration fits better, so a specialist goes before a generalist. A declaration is the regions, the grant (derived from the capabilities the harness names, so the two cannot drift), who writes its content (code or a model) and the lowest integrity it accepts; its pin is the SHA-256 of all of it. Competence is a Beta count per harness and region that starts from the declaration and moves only with verified outcomes. Coverage answers, before a run, which regions nobody claims and which several do. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | A `routed` line of the trace says how a goal was matched (by region or by words), how many candidates there were and why the others were rejected, by closed word. |
| Documentation | This file; each file's header says what it holds and why. |

## What a builder types

A goal that names a region is sent by it, and `understands` is not read. A goal that names none is matched by its words (`resemblance` in `coverage.ts`), never by its meaning:

| Step | What happens |
|---|---|
| The goal's words | `words(goal.text)`: lower case, accents dropped, cut at anything that is not `a` to `z` or a digit. Words of one or two characters are dropped, and so are 29 stop words (`the`, `of`, `is`, `el`, `la`, `de`, `para`…). |
| The harness's words | The same reading of its `summary` and of each phrase of its `understands`. A phrase counts as its words, one by one: «monto del crédito» is `monto` and `credito`. |
| The score | The share of the goal's distinct words the harness carries, 0 to 1. A word matches whole and nothing is stemmed: `deals` is not `deal`, `financieras` is not `financiera`. |
| The cut | A harness is a candidate at `policy.routing.resemblance` or more (0.15 unless the policy says another). Two harnesses that both carry a word of the goal can both be candidates: what each has shown, plus a fifth of its score, ranks them. |

With `summary: 'reads the amount of a deal'` and `understands: ['how much', 'monto del crédito']`: «How much is the deal d1?» scores 1 (`how`, `much`, `deal`; `d1` is too short to count), «¿Cuál es el monto del crédito d1?» scores 0.67 (`monto` and `credito`, of `cual`, `monto`, `credito`), and «amounts of the deals» scores 0.

`understands`, `summary`, the regions, the needs and the floor are all in the pin (`pinOf`, with the id, the version, the grant and the author). Where a deployment gives `pins`, a request to a system one of whose harnesses changed any of them ends `not_authorized`, with a note that starts `unpinned`.

## Files

| File | What it holds | Lines |
|---|---|---|
| `competence.ts` | what a harness has shown it can do, kept apart from what it says. For each harness and region the store keeps a count of verified successes and of failures as a Beta distribution; its mean ranks the candidates, read with the benefit of the doubt so one early failure does not hand a region to a middling harness for good. | 70 |
| `coverage.ts` | what the map says before anything runs. With every harness's declaration and the taxonomy, code can answer three questions a prompt cannot: which regions nobody claims (a goal sent there has no taker), which regions several claim (where the ranking decides), and which harness a goal with no region most resembles (a fallback by shared words, used only when the goal names no place). | 86 |
| `declare.ts` | what a harness says about itself, in a form code can check. A declaration is its place on the map (the regions it claims), what it may touch (a grant, derived from the capabilities it names, so the two cannot drift), who chooses its content (code or a model) and the lowest integrity it accepts as input. | 53 |
| `taxonomy.ts` | the map a deployment draws of its own work. A region is one kind of thing to do (a skill) in one part of the business (a domain); both come from closed lists the deployment writes, so two harnesses that say «pipeline» mean the same place and a goal can be sent by name. | 68 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/topology.test.ts`](../tests/topology.test.ts) | containment and fit, a map that is not closed, declarations and their errors, pins, competence, coverage, matching by words |
| [`../tests/evals.test.ts`](../tests/evals.test.ts) | the routing simulation: a declaration alone against competence learnt from outcomes |
