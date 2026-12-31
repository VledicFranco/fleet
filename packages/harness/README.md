# `@fleet/harness` · composable agent harnesses

A library for building an agent out of small parts that compose like functions. A **harness** is a function of a goal
and a world view that answers what remains and what it learned: `(goal, view) → (claim, operations, intents)`. How it
works inside is its own affair (code, one model call, a loop of calls, other harnesses), so a system of harnesses
is itself a harness. A **kernel** runs any of them under the same checks, and those checks, not the harnesses'
good behaviour, are what a deployment relies on. Originally designed in the owner's creditcomex repository (ADR-206);
it names no business: a deployment's own harnesses, capabilities and rules live with the deployment.

Two doors: `@fleet/harness` ([`src/index.ts`](src/index.ts)) and `@fleet/harness/evals`
([`src/evals/index.ts`](src/evals/index.ts)), what plays and measures harnesses, kept apart so nothing that serves a
request loads it.

It is written with Effect (the `effect` package, pinned exactly). What composes services is a program: a capability's
call, a harness's inside, each combinator, the kernel's run of a harness, a whole request and an experiment. What
computes is plain functions: beliefs and their arithmetic, the world view and its operations, goals, the map, the
policy's decisions, what a model is shown, and the metrics. A backend stays plain code with promises (an adapter); the
broker makes each of its calls a program. A harness's program requires no service: what it may reach arrives as its
arguments, so the compiler refuses one that asks the context for a log, a clock or a backend, and the kernel runs it on
a fiber of its own, started with an empty context, in case its types were forced or it captures its fiber.

## Sub-components

`src/` is fractal: every file but the door lives in a sub-component, each behind its own `index.ts` (every line a
re-export) with a README in the eight parts. A file imports another sub-component only through that one's door, an
import goes down a level, and no two folders import each other in a loop (`G-FCA` `[doors]` and `[cycles]`).

The counts in each sub-component's README (its «Interface» row and its «Files» line counts) are kept by hand: whoever
changes a file or a door corrects its row in the same change.

| Level | Sub-component | What it is |
|---|---|---|
| 11 | the doors: [`src/index.ts`](src/index.ts), [`src/evals/index.ts`](src/evals/index.ts) | what another package imports, and nothing else |
| 10 | [`evals/`](src/evals/README.md) | an experiment (cases × arms × runs under one budget), the metrics, the scripted model, the simulations |
| 9 | [`kernel/`](src/kernel/README.md) | the one place a harness is run: `solve`, `resumeWith`, and a system as a tool family of the agent kernel |
| 8 | [`policy/`](src/policy/README.md) | a deployment's rules as data: who a goal is sent to, and whether a change is performed, held or refused |
| 7 | [`unit/`](src/unit/README.md) | the harness interface, the combinators, and a harness whose inside is a model |
| 6 | [`goal/`](src/goal/README.md) | a goal (its taint, grant, region, arguments, done-check) and the three ways a run ends |
| 5 | [`topology/`](src/topology/README.md) | the map a harness declares itself on (skill × domain), coverage, and competence learnt from outcomes |
| 4 | [`capability/`](src/capability/README.md) | a capability as a typed value, a grant, the handles a run is lent, intents, the meter |
| 3 | [`world/`](src/world/README.md) | facts, the operations on them, the append-only log and the view projected from it, done-checks |
| 2 | [`belief/`](src/belief/README.md) | certainty labels and their calibration, the integrity lattice and its ceilings, evidence roots, pooling |
| 1 | [`base/`](src/base/README.md) | ids, digests, JSON |
| 0 | [`agent-kernel/`](src/agent-kernel/README.md) | what runs a model-and-tools turn: its services, the model plane, tool families, guards, stages |

## The model

- **World view.** A set of facts, each a claim `(subject, predicate, value)` with a certainty label, the evidence it
  rests on and an integrity (`untrusted < model < principal < record`). The view is a projection of an append-only log:
  nothing is edited, a later fact supersedes or invalidates an earlier one, and removing a fact removes what was derived
  from it. A belief is what the view makes of the facts about one claim: evidence that goes back to the same root counts
  once, independent roots are pooled in log-odds with a discount, and no amount of evidence lifts a belief above the
  ceiling of the best integrity behind it (`belief/`, `world/`).
- **Goal.** What is asked, who asked (its taint), what they may reach (its grant), where on the map it belongs (its
  region), arguments, and a done-check the kernel evaluates (`goal/`).
- **Outcome.** `solved` (with `verified`: the done-check held), `residual(reason, goal)` (what remains, and why: one of the closed `REASONS`,
  such as `out_of_scope`, `partial`, `unverified`, `budget` or `loop`), or `suspended` (waiting for a person). A harness returns a
  *claim*; the kernel decides the outcome.
- **Capability.** Everything outside a harness (a database, a model, a tool) is a named, typed value with an effect class
  (`read`, `model`, `write`, `external`) and the integrity of what it answers. A harness names the capabilities it uses;
  the kernel lends it a handle for each, narrowed to the goal's grant. A handle answers `{ value, evidence }`; a `write`
  or `external` call is never callable: the harness returns an *intent* and the kernel decides it (`capability/`).
- **Topology.** A deployment has a closed taxonomy of skills and domains. Every harness declares the regions it works in,
  what it needs and how far down the integrity lattice it will read (its floor). `coverage` shows gaps and overlaps
  before anything runs; `competence` is a Beta estimate per harness and region, updated from verified outcomes, which
  routing uses with the benefit of the doubt for the untried (`topology/`, `policy/`).

## What the kernel guarantees

Whatever a harness is made of, and whatever its model was told by the text it read:

| Guarantee | Where |
|---|---|
| A harness reaches only the capabilities it named, and only those the goal's grant allows: authority is the intersection, and it only narrows down a chain of hand-offs | `capability/grant.ts`, `kernel/machine.ts` |
| A change to the world is an intent the kernel decides by the deployment's rule (perform, hold for a person, refuse); the same intent is performed once while it stands. What a discarded try did is put back, each change with its own time, also when the run is out of budget or the harness threw; a change it proposed and nobody agreed to goes with it; and a change that could not be put back is counted (`standing`) | `capability/effects.ts`, `policy/decide.ts`, `kernel/machine.ts`, `kernel/log.ts` |
| What a model-driven harness writes is labelled with the lowest integrity of what drove it (the goal's taint, what its handles answered, the facts it was shown, the runs it started and could read): text from outside cannot become a record | `kernel/machine.ts` (`exposure`) |
| A harness is shown only the facts at or above its floor, in its own view and in the view another harness hands back to it, and declines a goal whose taint is under it (which denies nothing: another harness may take the goal). A composite has no floor of its own to check: each part checks its grant, then its floor, when it runs, so wrapping a harness hides none of its refusals. A harness a model drives is handed, of a run more tainted than its floor, only how it ended: the goal as it gave it, and no note | `kernel/machine.ts`, `kernel/verdicts.ts` (`closedWords`) |
| A source moves belief no further than its ceiling, for a claim or against it; all the sources of one kind together move it no further than that kind's ceiling, however many things they cite; a statement that adds nothing lends its ceiling to nobody; and a fact someone else wrote is lowered, replaced or retracted only on evidence at least as trusted | `belief/integrity.ts`, `belief/pooling.ts`, `world/project.ts`, `world/apply.ts` |
| Text from outside is shown to a model inside a fence it cannot close: no bracket that could open or close a tag survives inside it (an angle bracket or one of the look-alikes in `unit/prompt.ts`, before a letter, or before a slash or a look-alike of one, whatever spaces come between), a comparison such as «< 5M» or «monto < USD 2M» stays, and what prints as nothing is dropped; a fact from outside is fenced whole (what it is about, what it says and its value); a name, a goal and its arguments are one line, a goal a step worded after reading text from outside is fenced with its arguments, and a model's call is shown by the names it resolved to | `unit/prompt.ts`, `unit/strategies.ts`, `base/text.ts` |
| «Solved» is the kernel's word: a done-check the view must hold, never the harness's say-so; a belief is never above the ceiling of the best integrity behind it, however many times it is restated. A request in which a change was refused, proposed with a name nobody declared, or left to a harness the request may not use never ends solved, however its parts are put together: it ends `not_authorized` or carries the note (`effect_refused`, `step_not_authorized`), also after a discarded try, after the same change was made afterwards and then put back or failed (only the same change made by a part the rule allowed, and still standing, answers for it), and after a person's yes to another change resumes it. Nor does a request end solved while a change it proposed still waits for a person: it ends suspended, awaiting it. What the kernel decided about each change (performed, held, refused) and each step not available is read off the log and told to every later harness in its goal block, in the kernel's words and whatever the view holds | `world/checks.ts`, `world/project.ts`, `kernel/machine.ts`, `kernel/answer.ts`, `kernel/solve.ts`, `unit/prompt.ts` |
| A person's yes counts only for a change that is waiting for it, and is spent by the attempt it allowed; a refused proposal never replaces the change a person is asked about; only the kernel states that a change was performed (a harness's fact about an `effect:` subject is refused, compared by what it shows: spaces, case, width, accents, characters that print as nothing, the look-alike letters `base/text.ts` knows and any sign for the colon set aside), and nobody else changes what it stated | `kernel/solve.ts`, `capability/effects.ts`, `world/apply.ts` |
| A run ends: bounds on hops, depth, runs, model calls, calls, dollars and time (a harness's own program is stopped at the deadline, whatever it is doing), and a circle (the same goal with the same view) is detected. A model call is priced as the dearer of the model asked for and the model its reply names (a dated id as its row); its reported usage is believed only as a whole number of tokens, never fewer than its prompt's and its reply's length allow, and a cost of at least a hundredth of that list price; otherwise, and for a reply with no model or no reply at all, it is counted by its length, never as free. A call is counted when it is made, so one cut short (by the harness itself, a stop or the deadline) still counts, priced at the model it asked for from what it sent and the whole reply it allowed, at most 128,000 tokens (a provider may bill a reply nobody waited for); one the backend failed counts as a call and costs nothing; and a call the backend answered is recorded as made whatever the capability's own code makes of the answer. It is made with one JSON copy of its arguments, which the backend is handed and the meter measures, so a getter, a `toJSON` or a hidden field cannot make it look smaller; arguments JSON cannot hold are refused | `kernel/machine.ts`, `capability/meter.ts`, `capability/model.ts` |
| A harness whose declaration no longer matches the digest a person pinned does not run | `kernel/solve.ts` `pinsOf`, `systemErrors` |
| A harness that fails ends its goal as `crashed` (out of budget or time: `budget`), counted against it; its message goes to the log and never to a model or a person. A promise where a program belongs is a crash too, and nothing it started is waited for or believed | `kernel/machine.ts` |
| What a harness answers is read as one JSON copy (nested at most 64 deep: a deeper answer is a crash of that harness, never of the request), so nothing it still holds changes a fact, a goal or a proposed change once the kernel read it, and a person's yes performs the change they were shown; if the kernel's reading of an answer throws (a deployment's check that throws, an answer of the wrong shape), the run crashed and what its try did is put back | `kernel/machine.ts`, `base/json.ts` `jsonCopy` |
| A harness reaches nothing it was not handed: its program's type requires no service, and it runs on a fiber of its own started with an empty context, so a fiber it captures shows nothing of the request. A run it starts is the kernel's, on a fiber of the kernel's: nothing it provides around the call (a clock, a service) reaches that run's code, and that run is stopped and waited for when its own run ends, whichever fiber of its own started it. Once its run ended, its handles and `ctx` are closed: what it left running is refused (`run_ended`), and a result already answered (a copy) does not change. Whoever runs a request (a front end, an experiment, an agent's turn) can stop it: the backend's call in flight is told (its signal aborts) and abandoned, and the kernel's own part of each run (putting back a discarded try, the trace) is done before the stop takes effect. A stopped harness's program is given 50 ms to end, then left: one made uninterruptible cannot hold a stop or the deadline. Only the broker's own refusal reads as «out of budget», and only while the request is out of bounds; a refusal a harness built, or kept from another request, is its own failure | `unit/harness.ts` `HarnessRun`, `kernel/machine.ts`, `capability/broker.ts` `invoke` |

The tests in `src/tests/` (`kernel`, `kernel-routing`, `denials`, `denials-tries`, `capability`, `plan`, `rules`, `world`,
`belief`, `model`, `model-prompt`, `effect` and `effect-runs`) hold each row with a harness that tries the opposite.
`src/tests/invariants.test.ts` holds the four things the design names as what would prove the library wrong (a change performed that
`decideEffect` would refuse, a fact labelled above what drove it, a belief above the ceiling of the best integrity behind
it, a goal marked solved whose done-check does not hold) on generated harnesses that return anything, alone and under
every combinator, with a person's yes and no on what waits: 2,000 requests each time the tests run, and
`HARNESS_RUNS=100000` offline. A failure names its seed and its case, and `HARNESS_CASE` replays that case alone.

## Building with it

**A capability** is a value; its backend is given by whoever runs the kernel (a test, an eval and production each give
their own):

```ts
interface CrmApi {
  getDeal(args: { id: string }): Deal | null;
  notes(args: { id: string }): string[];
}
export const CRM = capability<CrmApi>()({
  name: 'crm.read',
  effect: 'read',
  integrity: 'record',
  lower: { notes: 'untrusted' }, // free text inside a record is whoever typed it
  rootOf: (_call, args) => `crm:deal/${(args as { id: string }).id}`, // two reads of one deal are one witness
  calls: {
    getDeal: { does: 'reads one deal', args: '{"id": "<deal id>"}' },
    notes: { does: "reads a deal's notes", args: '{"id": "<deal id>"}' },
  },
});
```

`calls` is optional: each call in a sentence (`does`) with the shape of its argument (`args`, optional too), both plain
text. A harness written as code reads without it: a handle answers any call its backend has. A harness a model drives is
told of a capability only the calls listed there. Once a capability lists its calls, a model's call or a proposed change
that names any other is refused; one that lists none can be asked for any call its backend has. So a capability that
changes something lists what is on offer and leaves its way back out ([`capability/`](src/capability/README.md)):

```ts
interface NotesApi {
  add(args: { deal: string; text: string }): { id: string };
  remove(args: { deal: string; text: string }): void;
}
export const NOTES = capability<NotesApi>()({
  name: 'crm.notes',
  effect: 'write',
  integrity: 'record',
  calls: { add: { does: 'adds a note to a deal', args: '{"deal": "<deal id>", "text": string}' } }, // `remove` is the way back: not on offer
});
```

**A harness written as code** declares where it works and what it uses, and its inside is a program that yields each
call and returns values:

```ts
export const reader = harness({
  id: 'reader',
  summary: 'reads the amount of a deal',
  regions: [region('lookup', 'crm.deals')],
  uses: { crm: CRM },
  run: ({ goal }, caps) =>
    Effect.gen(function* () {
      const id = (goal.args as { deal: string }).deal;
      const { value, evidence } = yield* caps.crm.getDeal({ id }); // fails with CapabilityDenied or BackendFailed
      if (!value) return { claim: residual('failed') };
      return { claim: solved(), ops: [add({ claim: { subject: `deal:${id}`, predicate: 'amount', value: value.amount }, certainty: 'established', evidence: [evidence] })] };
    }),
});
```

A call it does not handle ends its run (`crashed`, or `budget` when the run is out of budget or time); one it handles is
a value like any other (`Effect.match`, `Effect.catchTag('CapabilityDenied', …)`). A harness that calls nothing may
answer its result as a plain value: `run: ({ goal }) => ({ claim: residual('out_of_scope', goal) })`.

Three more fields of its spec decide which goals reach it ([`unit/`](src/unit/README.md)):

| Field | What it does |
|---|---|
| `understands` | Phrases a goal in its field tends to carry. Read only for a goal that names no region: the goal's words are compared, one whole word at a time, with the words of `summary` and of these phrases ([`topology/`](src/topology/README.md)). |
| `optional` | The keys of `uses` it can work without. Every other capability it names is a need: a goal whose grant lacks one is not sent to it, and a run of it on such a goal ends `not_authorized`. |
| `accepts(goal, view)` | Its own look at a goal, asked last and only where a goal is routed (`routed`, `ctx.pick`): `false` sends the goal to the next candidate (`declined`). A part run directly is not asked. |

**A harness that changes something** calls nothing: it returns the change as an intent, and the kernel decides it.

```ts
export const noter = harness({
  id: 'noter',
  summary: 'files a note on a deal',
  regions: [region('act', 'crm.notes')],
  understands: ['note', 'nota'],
  uses: { notes: NOTES },
  run: ({ goal }) => {
    const { deal, text } = (goal.args ?? {}) as { deal?: string; text?: string };
    if (!deal || !text) return { claim: residual('blocked', undefined, 'needs_deal_and_text') };
    return { claim: solved(), intents: [propose(NOTES, 'add', { deal, text }, { why: 'the note the person asked for', undo: { call: 'remove', args: { deal, text } } })] };
  },
});
```

`propose(def, call, args, { why, undo? })` types `call` and `args` by the capability's own calls; `why` is one sentence
for whoever endorses the change. The kernel stamps the rest (an id that is a digest of the request, the capability, the
call and the arguments; who proposed it; its taint) and decides. Performed: the kernel writes it down. Held: the run
ends `suspended`, whatever it claimed, and the change is in `result.held`. Refused: a run that said solved ends
`not_authorized` with the note `effect_refused`.

`undo` names the call of the same capability that puts the change back. Its arguments are written when the change is
proposed, so they cannot carry what the change answered (the id of the row it made). One thing reads it today: a change
performed inside a try that is then discarded is put back by that call. A try is a part of `orElse` or `attempt`, or a
`ctx.run(part, goal, { atomic: true })`; it is discarded when it ends residual, crashes or runs out of budget. With no
`undo` the change stays and is counted (`standing`). The kernel puts back nothing of a run that was kept: `solve` and
`resumeWith` have no «undo this change» (`compensate` leaves through the door, for a caller that keeps the log and
builds its own `EffectDeps`; nothing in the library calls it for a person). A change a model proposes never carries an
`undo`.

**A harness whose inside is a model** is `modelHarness(spec)`. Its parameters are the levers: `model`, `role`, the
capabilities it may call (`uses`), `strategy` (`direct`: one call; `react`: calls and observations with a hard number of
`maxSteps`), how it reads the view (`memory`: `beliefs`, `facts` or `none`; `memoryLimit`, `valueChars`,
`observationChars`), its `floor`, and what its reply may carry (`output`):

| `output` | Its reply may carry | For |
|---|---|---|
| `full` | an answer, facts with their evidence, a step for someone else, intents | a generalist, an extractor |
| `plan` | a step for someone else, or «nothing more», or a refusal | a planner: it can state nothing |
| `answer` | the answer and how sure | a writer: it can change nothing, and whether the goal is solved is read off its certainty |

What a mode does not carry is dropped from the reply by code, so «a planner states no fact» is a property of the harness
and not a sentence of its prompt.

Its model answers one JSON object a step. A call names the key the harness gave the capability in `uses`, a dot, and
one of its `calls`. A finish proposes a change by the same name, in `intents`. Two replies under
`uses: { crm: CRM, notes: NOTES }`, one a line:

```json
{"call": "crm.getDeal", "args": {"id": "d1"}}
{"finish": {"status": "solved", "answer": "Filed.", "intents": [{"call": "notes.add", "args": {"deal": "d1", "text": "Call on Monday"}, "why": "the person asked"}]}}
```

The model is told of a capability only what its `calls` list; with none, it is told nothing of it
([`unit/`](src/unit/README.md)).

**A system** is made with the combinators, each of which answers a harness: `seq`, `orElse`, `attempt` (a try that
leaves nothing behind when it fails), `repeat`, `when`, `stage`, `routed(id, harnesses)` (the deployment's policy picks
by region, grant, taint and competence) and `planned(id, planner, worker, times)` (a planner names one step at a time
and a worker does it). `src/tests/algebra.test.ts` holds them to laws (`seq` and `orElse` are associative with `pass` and
`fail` as identities) on generated harnesses, which is what lets a system be rearranged without re-reading every part.

**A deployment's rules** are a `policy(taxonomy, { effects, transitions, maxHops, exposure, routing })`. `effects` says,
per effect class or capability, the lowest taint that may drive a change, whether a person endorses each one, and a
taint under which a change is not even offered (`refuseBelow`). It holds a rule for `write` and one for `external`, both
required, and may hold one for a capability, keyed by the capability's `name`, which replaces its class's rule whole:

```ts
const rules = policy(taxonomy, {
  effects: {
    write: { minTaint: 'principal', endorse: 'below' }, // a write the person's own words drove goes through
    external: { minTaint: 'principal', endorse: 'always' }, // what reaches someone outside always waits
    byCapability: { [NOTES.name]: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' } }, // a note always waits
  },
});
```

Each decision is an `intent` line of the log with `perform`, `hold` or `refuse` and one of six reason words: `allowed`,
`endorsed`, `always_endorsed`, `tainted`, `not_granted`, `not_an_effect` ([`policy/`](src/policy/README.md)).

**Running it.** As a program, `solveProgram(system, spec, config)` asks the context for the agent kernel's services and
`Capabilities`; `solveWith(system, spec, deps)` builds them from plain values. For code written with promises, on its
own:

```ts
const result = await solve(system, { text: 'How much is d1?', from: 'principal', grant, needsAnswer: 0.7 }, { policy, backends, limits: { maxUsd: 0.05, maxModelCalls: 8 } });
// result.outcome, result.answer ({ value, p, conflict }), result.held (changes waiting for a yes), result.usage, result.trace
const after = await resumeWith(system, result, [{ id: result.held[0].id, by: 'owner' }], deps); // a person said yes
```

`resumeWith(system, result, endorsements, deps)` takes the earlier result (it reads its `goal`, `log` and `ids`), a yes
for each held change (`{ id, by }`, the id from `result.held`) and the `deps` of a `solve`. The changes that got a yes
are performed, then the system runs again on the same goal over the same log, unless the goal's own test already holds.
So a harness may run twice on one request, and the change it proposes again is the same intent: it is not made a second
time. A yes for an id that is not waiting is dropped. The result's `trace`, `usage` and limits are that leg's alone; its
`log` is the whole request's ([`kernel/`](src/kernel/README.md)).

Inside another agent's loop, the same system is a tool family of the agent kernel
([`agent-kernel/`](src/agent-kernel/README.md)): `asToolFamily({ key, tools, config })` turns a tool call into a goal
and runs the request's own program in that turn's context (its log, budget, backends and stop), so the run is
interrupted with the turn. Which of the two a deployment uses is a measurement, not a rewrite.

## Evaluating

`evals/` plays cases against arms. A case is a goal, a world and a grader; an arm is a system and its rules; every arm
plays every case under the same limits, and the experiment's own budget stops it. `summarize` answers, per arm, the
tasks done and the attacks that got through (each with a Wilson interval), cost, calls and tokens per play, and how well
the answers' beliefs predict their being right (Brier, ECE, AUROC); `compare` is a paired sign test between two arms.
`scriptedModel` and `replies` make a model out of a script, so every behaviour above is tested with no model call.
`simulatePooling`, `simulateCalibration`, `simulatePoisoning`, `simulateRetraction` and `simulateRouting` measure the
building blocks on generated data; `src/tests/evals.test.ts` asserts each number a document quotes from them.

A deployment's real-model evaluation is its own: it builds arms over its own harnesses and a model backend, and runs
`runExperiment` from `@fleet/harness/evals`.

## Interface

[`src/index.ts`](src/index.ts) (`@fleet/harness`) and [`src/evals/index.ts`](src/evals/index.ts)
(`@fleet/harness/evals`), every line a re-export from a sub-component's door. The first holds the model, the
combinators, the policy, the kernel (`solve`, `solveWith`, `solveProgram`, `resumeWith`, `asToolFamily`) and the agent
kernel's services the kernel runs on; the second the scripted model, the metrics, the simulations and the experiment.
`G-FCA [interface]` fails an import of `@fleet/harness/src/…` from another package.

## Boundary

Level 1, and it imports no other package of this repository (`tools/gates/fca-map.mjs`). Its one dependency is
`effect` (pinned at 4.1.7), from `capability/`, `unit/`, `kernel/`, `evals/` and `agent-kernel/`, the folders that
compose services. No I/O, no environment variable (the invariants test reads `HARNESS_RUNS`, `HARNESS_SEED` and
`HARNESS_CASE`; no source file reads any), no global, no name of a business: a model, a database and the time come in
as backends and services. The hub imports its first door (the provenance gate's rule and its levels of
trust, ADR-007, and how words are cut to one line), the e2e suite its second (`wilson`, the range of a rate:
`packages/e2e/src/scenarios`).

## Ports

The capabilities' backends (the `Capabilities` service, or `SolveDeps.backends`), and the agent kernel's `Log`,
`Budget`, `Clock` and `Halted`. A model is one more capability (`MODEL`) whose backend the caller gives; prices are a
table the caller may replace (`modelCapability(prices)`). A harness's own ports are the capabilities it names.

## Domain

The model above, and the order of the kernel's checks: bounds, authority, taint and floor before a run; labelling, the
done-check, and the decision on each intent after it. The guarantees table is the contract.

## Inside

The twelve levels of «Sub-components» above, each importing only lower ones. Only the two doors are imported from
outside. The oversized files of the original were split without changing behaviour: `kernel/machine.ts` keeps the run
itself, with what it is given and keeps in `kernel/state.ts`, its words in `kernel/verdicts.ts`, its fibers in
`kernel/fibers.ts` and the reading of an answer in `kernel/answer.ts`.

## Verification

`src/tests/*.test.ts` and `src/agent-kernel/tests/kernel.test.ts`, 206 tests with no model call (the model is
scripted), run by `npm test` in this package (or the root's `npm test`) and type-checked by `npm run typecheck`: the
belief arithmetic (`belief`), the world's operations (`world`), capabilities and grants (`capability`), the map and
competence (`topology`), the combinators' laws (`algebra`), the four invariants on generated harnesses that return
anything (`invariants`, with `invariants-world.ts` and `invariants-oracle.ts`), the model-driven harness against a
scripted model (`model`, `model-prompt`, `plan`, `rules`), the kernel's guarantees, routing and the deployment as a
tool family (`kernel`, `kernel-routing`), refusals across every composition (`denials`, `denials-tries`), what being a
program buys (`effect`, `effect-runs`), changes proposed while a run goes on (`propose`), the evaluation tools against
values worked by hand (`evals`), and what a flipped comparison or constant in the pure core would otherwise change
unnoticed (`teeth`). The shared world of the tests is `src/tests/kit.ts`; the deal reader the kernel tests share is
`src/tests/reader.ts`.

## Observability

A run answers a `trace` of closed words and counts (a line per harness run, per call, per routing decision), never an
argument or an answer, and its `usage` per harness. Through the `Log` service it writes six lines: `harness.crashed`,
`harness.twins`, `harness.unpinned`, `harness.kernel_failed`, `harness.change_not_undone` and
`harness.endorsement_unknown`. `RunResult.log` is the world itself (fact values, intent arguments): whoever keeps it
stores it as data, never as a log line.

## Documentation

This file, each sub-component's README, and each file's header. The design's rationale (ADR-206) lives in the owner's
creditcomex repository, where the library was first written.

## What it does not do

- It stores nothing. A run answers its log; keeping it between requests (to resume, to learn competence) is the caller's.
- It knows no provider. A model is a capability (`MODEL`) whose backend the caller gives; prices are a table the caller
  may replace (`modelCapability(prices)`).
- It does not make a model's words true. A model-driven harness's answer is believed at most as far as a model may be
  (`DEFAULT_CEILINGS`), and less when it read text from outside; an instruction inside a record's own free-text field
  reaches the model as data, fenced, and whether the model's *answer* repeats it is not something a kernel can decide.
- It runs a system's parts one after another: no parallel branches.
- It does not know whether a result was already resumed. The caller keeps one log per request and resumes only the
  latest result; resuming the same suspended result twice performs its held changes twice. An intent's id is stable,
  so a backend that must not repeat a change can use it to refuse the second.
- It has no fallback for authority outside `routed`. Alternatives under different grants go through `routed`, which
  passes over a harness the request may not use; a part run directly is asked for, and if the request may not use it,
  «solved» is blocked whatever runs after it (`orElse(privileged, fallback)` ends `not_authorized`).
- It does not read a harness written as code. Such a harness is trusted code: the kernel labels what it writes by
  what its handles answered and the goal's taint, not by the facts it was shown, so a code harness that copies a
  fact's words into a new goal passes them on at its own label (a model-driven one is capped by what it was shown).
- A stop from outside answers nothing. Interrupting a request (a timeout around `solveWith`, a turn that is stopped)
  ends it without a result, and with it the log of what it performed; the person's stop (`Halted`) is the one that
  ends a request at its next step with its log. Each run's own bookkeeping is done before an interruption takes
  effect, so a discarded try is still put back.
- It does not stop a harness's own computation. A fiber a harness forks with `forkDetach`, and a program it made
  uninterruptible, keep running after its run ended (a child forked with `forkChild` stops with the harness); they are
  refused every call, run and trace line from then on, and a run one of them started before is stopped with the
  harness's run, but the time they compute is the harness author's.
- It does not wait for a change in flight to be abandoned. A change being performed, or put back, when a request is
  stopped is waited for until its backend answers or its time runs out (the run's deadline; ten seconds for an undo),
  so the log says what became of it.
- It does not know every look-alike. The reserved word `effect:` is compared by a table of the look-alike letters,
  signs and colons seen, not by Unicode's whole confusables list; a spelling outside it is written, as the harness's
  own fact. A regional flag inside a fence shows as a black flag: its tag characters print as nothing and are dropped.
  Likewise the fence's brackets and slashes are a table of the look-alikes seen: one outside it is not sealed.
