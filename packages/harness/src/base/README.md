# `harness/src/base/` · the values everything else is made of

Plain JSON, one copy of a value read once and nested at most 64 deep (`jsonCopy`), one stable text per value, two digests of that text, the ids a run hands out, and text as a pattern and a model read it (`oneLine`, `withoutInvisible`, `beginsWithWord`, `clip`, which cuts by characters and never leaves half an emoji). The lowest level of the library: it imports nothing. A sub-component of the harness library ([index](../../README.md)).

| Part | Here |
|---|---|
| Interface | [`index.ts`](index.ts): 20 names (8 of them types) from 3 files, every line a re-export. 14 of them leave the folder through [`../index.ts`](../index.ts). Another sub-component imports this one from `../base/index.ts` and from no other file (`G-FCA [doors]`). |
| Boundary | Imports no other sub-component. Nothing from outside the folder. Imported by: `belief`, `capability`, `evals`, `goal`, `kernel`, `policy`, `topology`, `unit`, `world`, the package's door. |
| Ports | None. It reads no clock and no source of chance; SHA-256 is the runtime's own (`crypto.subtle`). |
| Domain | Two equal values give the same text (keys sorted), so a digest of a value is a name for it: a loop detector compares the short one, a pin shown to a person is the SHA-256. Ids are a prefix and a counter the run owns (`f12` a fact, `e3` evidence, `g2` a goal, `x…` an intent), so two runs of the same inputs give the same ids and their traces compare line by line. A reserved word is compared by a table of the look-alikes seen (letters, signs and colons of other scripts), not by Unicode's whole confusables list: a spelling outside the table is written as the harness's own fact, labelled as such. |
| Hidden internal architecture | The files below; they import one another directly. |
| Verification | The tests below, run by `npm test` in `packages/harness` and type-checked by `npm run typecheck`; `G-FCA` holds its door and the graph (no cycle, type-only imports included). |
| Observability | None of its own: its ids are what every trace line and log line names. |
| Documentation | This file; each file's header says what it holds and why. |

## Files

| File | What it holds | Lines |
|---|---|---|
| `ids.ts` | names for the things a run refers to. Each is a plain string with a prefix that says what it is (`f12` a fact, `e3` a piece of evidence, `g2` a goal), handed out by a counter the run owns, so two runs of the same inputs give the same ids and a trace can be compared line by line. | 32 |
| `json.ts` | the values everything above is made of. A plain JSON value, one way to write it so two equal values give the same text (keys sorted), and two digests of that text: a short one a loop detector or a cache key compares in memory, and SHA-256 for what is pinned and shown to a person (a declaration's hash). | 93 |
| `text.ts` | text as a pattern reads it and as a model reads it. What prints as nothing, and a letter of another script that looks like a Latin one, are what a pattern misses and a model does not; these functions take them out before a text is matched against a reserved word or shown on one line. | 94 |

## Tests

| Test file | What it proves of this sub-component |
|---|---|
| [`../tests/topology.test.ts`](../tests/topology.test.ts) | a pin is a digest of a declaration: any change shows |
| [`../tests/capability.test.ts`](../tests/capability.test.ts) | the same call for the same intention has the same id |
| [`../tests/world.test.ts`](../tests/world.test.ts) | the same log always gives the same view |
| [`../tests/world.test.ts`](../tests/world.test.ts) | twenty spellings of the reserved word refused, and the ordinary words that only mention it accepted |
