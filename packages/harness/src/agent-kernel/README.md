# `harness/src/agent-kernel/` · what runs a model-and-tools turn, whatever the business

The parts of an agent's turn that are the same for any agent: the turn's services (a clock, a log, a budget, the
person's stop, a listener for its steps), the model plane over a backend (retries, a second model), the tool family and
the ports it names, the guards before a family and the stages of a reply. It names no business and no agent: an agent
built on it brings its own loop, and the harness library ([index](../../README.md)) runs its requests on these services
(`kernel/`, `evals/`). It was originally designed in the owner's creditcomex repository, where an agent's turn was the
first built on it.

It is written with Effect (the `effect` package, pinned in `packages/harness/package.json`). The door is
[`index.ts`](index.ts): every other folder imports the kernel from there.

| File | What it holds |
|---|---|
| `services.ts` | `Clock`, `Halted` and `Steps` (services with a default: the real clock, never stopped, no listener), `Log` and `Budget` (must be given), and `kernelLayer(deps)`, which builds all of them from plain values |
| `model.ts` | `ModelBackend<Req, Reason>`: one call to a model, which fails with `ModelDown`. `modelBackend(key)` makes the key an agent's backend is provided under; `backendOf(call)` wraps a promise-returning call. `modelPlane(config)` runs a request through the backend with the agent's own retry and second-model decisions, inside the budget |
| `tools.ts` | `ToolFamily<S, R>`: a key, the names it owns, the ports it names and `run(call, state)`. `family({…})` builds one and resolves its ports; `ran`, `invalid`, `refused`, `failed` are the four ways a call ends (`TOOL_OUTCOMES`), and `reading(run, word)` says what the call read that someone outside wrote (`ToolRun.read`), which the caller's loop labels its turn with |
| `guards.ts` | `ToolGuard<C, R>` and `firstVerdict(guards, c)`: a table asked in order before a family runs |
| `stages.ts` | `Stage<D, C>` and `runStages(stages, draft, c)`: a reply's way out as a list |
| `run.ts` | `runPromise(program)`, for code written with promises: a port that threw is thrown as it was. `reportStep(step)` calls the listener, guarded |

## Building an agent on it

An agent's turn is a program (`Effect.gen`) that asks for what it needs by key. Whoever runs it provides those keys in a
layer, so the program never says where a model, a database or the time comes from.

**A new model backend** (another provider, a recorder, a cache, a meter): a value of `ModelBackend<Req, Reason>`
provided under the agent's key. Nothing in the agent's loop changes. A backend that wraps another is a layer that asks
for the one below and gives the same key.

```ts
const MyModel = modelBackend<MyRequest>('my-agent/Model');
const layer = Layer.succeed(MyModel, backendOf((req, timeoutMs, at) => callMyProvider(req, timeoutMs, at)));
```

**A new tool family:** one value from `family({ key, owns, needs, uses, run })`. `needs` are the ports the family
cannot run without (the program fails to compile until a layer provides them); `uses` are the ones it may find missing
(it gets `undefined` and answers what it answers without them). `run` receives exactly the ports it named, by the names
it gave them, and cannot reach another. The agent adds the family to its list; its loop is not edited.

```ts
export const notesFamily = family({
  key: 'notes',
  owns: isNotesTool, // a type guard: `run` gets the narrowed name
  needs: { log: Log },
  uses: { notes: NotesPort },
  async run(call, state, { log, notes }) {
    if (!notes) return refused('{"error":"notes_off"}');
    return ran(JSON.stringify(await notes.list(call.input)));
  },
});
```

**A new rule before a tool runs** (a limit, a switch, a gate): one `guard(key, check)` in the agent's table. A verdict
ends the call with the `tool_result` the model reads; `null` passes it on. The table's order is the rule's order.

**A new check on a reply:** one `stage(key, apply)` in the agent's list. A stage reads the draft and answers the next
one; the list's order is the order they apply in.

**A port of the agent's own** is a service key (`Context.Service`), provided in the agent's layer and named by the
families that read it.

**A port's call the program must survive** goes through `attempt(() => port.read(…))`: it answers
`{ ok: true, value }` or `{ ok: false, error }`, as the `try`/`catch` it stands for would (a throw before any promise
too). A call the program does not survive is `Effect.promise(async () => port.read(…))`: `runPromise` rejects with
the very exception.

## What holds it

`tests/kernel.test.ts` runs each part with no agent around it: the model plane's retries, budget and second model, a
family's ports (given and missing), the guards' order, the stages' order, the services' defaults, and that
`runPromise` rejects with the exception a port threw. The kernel imports only `effect`. `G-FCA` fails a cycle between
the folders of `src/` and an import that goes past a door: the harness library's `kernel/` and `evals/` import this
folder, so it can never import them.

## The eight parts

- **Interface:** [`index.ts`](index.ts). `G-FCA [doors]` fails an import of any other file of this folder from outside it.
- **Boundary:** it imports only `effect`. No I/O, no environment variable, no global, and no name of a business or an
  agent: what an agent is and does comes in through the services below.
- **Ports:** its services. `Log` and `Budget` are given by whoever runs the program; `Clock`, `Halted` and `Steps` have
  defaults; a `ModelBackend` is provided under the agent's own key. An agent's own ports are service keys it defines.
- **Domain:** the order of things. A model call gets what is left of the budget; a failure goes to the agent's retry
  decision, then once to its second-model decision; a family receives exactly the ports it named; the first guard
  with a verdict ends a call; stages apply in list order.
- **Inside:** one file per part (`services`, `model`, `tools`, `guards`, `stages`, `run`). Only `index.ts` is imported
  from outside; a file's helpers are free to change.
- **Verification:** `tests/kernel.test.ts`, run by `npm test` in `packages/harness`: each part above (the services'
  defaults, the model plane's retry and second model, a family's ports, the guards' and stages' order, a run's
  outcome); type-checked by `npm run typecheck`; the harness library's tests run on it.
- **Observability:** it writes no log line of its own. The model plane calls the agent's `onFailure`, `onRetry`,
  `onMoving` and `onMoved` hooks, a family logs through the `Log` service, and `reportStep` calls the turn's listener:
  the agent decides the event names and their closed fields.
- **Documentation:** this file, and each file's header.

## What it does not do

- It holds no loop. How many rounds a turn has, what it sends the model and what it answers are the agent's, built from
  these parts.
- It streams no tokens and runs no tools in parallel: a turn's tool calls run one after another.
- It knows no provider. The request and the answer are the agent's types (`Req`, and `unknown` for the answer).
