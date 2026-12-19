# Architecture: every unit of Fleet is a component (fractal component architecture)

The same shape at every scale. A unit reached through one interface, with its inside hidden, is a **component**; a
component made of components follows the same rules one level up. Decided by the owner on 2026-12-11
(ADR-001, whose text moved here; its last version is `git show b0e037b2:docs/decisions/ADR-001-fractal-component-architecture-enforced-by-a-gate.md`), carried over from the
methodology runtime this repository used to be (RFC 001 §7: "FCA conventions carry over"), and enforced by the gates
`G-FCA` and `G-PACKAGE-SHAPE` (`tools/gates/`), which run on every agent stop, before every push and in local CI.

## The components
| Scale | Component | Its interface is | Its inside is |
|---|---|---|---|
| Package | `packages/<name>` | the `exports` map of its `package.json`: `.` (always `src/index.ts`, its door) and each subpath it lists (`@fleet/protocol/browser`, `@fleet/mcp/main`). A process package (`hub`, `node`) also has its bin and its wire surface; the suite (`e2e`) has none | everything else |
| Sub-component | a folder under a package's `src/` (`hub/src/fleet/`, `node/src/session/`, `web/src/kit/`, …) | its `index.ts` (`index.mjs` in fake-claude), and nothing else, at every depth | the rest of the folder |
| Leaf file | a file directly in `src/` that is not `index.ts` or `main.ts` (`hub/src/errors.ts`, `node/src/util.ts`) | its exports | |
| Process | `fleet-hub`, `fleet-node`, `fleet-keeper`, the `fleet` MCP server, fake-claude | its configuration (`docs/spec.md` «Configuration») and its wire messages (`@fleet/protocol`) | its package |

## The levels (who may import whom)
Packages import only packages on a lower level, by name, through the other's `exports`. `tools/gates/fca-map.mjs`
holds this table for the gate; a package missing from it fails.

| Level | Packages | They import |
|---|---|---|
| 0 | `protocol` | no other package |
| 1 | `terminal`, `claude`, `mcp`, `web`, `fake-claude`, `gemini`, `harness`, `memory`, `embed`, `keeper`, `vault`, `datastores` | level 0 only (`terminal`, `fake-claude`, `gemini`, `harness`, `memory`, `embed` and `datastores` nothing at all; `keeper` runs the hub and the node by path, ADR-006) |
| 2 | `node`, `hub` | levels 0 and 1; never each other: they talk only through `@fleet/protocol` messages |
| 3 | `e2e` | anything below, and the processes through their bins |

Levels follow the imports, not the runtime: the hub serves the web UI's built files, so `web` sits below `hub`.
Inside a package the same rule holds between its folders: they depend in one direction (each package README names its
order under «Inside»), and no two folders or files import each other in a loop.

## The eight parts, and what checks each
Every component has an **interface**, a **boundary**, **ports**, a **domain**, a hidden **inside**, **verification**,
**observability** and **documentation**. Every package README states all eight as `## Interface`, `## Boundary`,
`## Ports`, `## Domain`, `## Inside`, `## Verification`, `## Observability`, `## Documentation`.

| Part | The rule | Checked by |
|---|---|---|
| Interface | Another package is imported by its name or an exported subpath, never `@fleet/x/src/…` or a relative path into it; a folder under `src/` is reached from outside only through its `index.ts`; every subpath export is named in the README | `G-FCA` `[interface]`, `[boundary]`, `[doors]`; `G-PACKAGE-SHAPE` |
| Boundary | A relative import never leaves its package; every bare import is declared in the package's own `package.json` (root devDependencies serve the tooling: `tsx`, `esbuild`, `typescript`); built-ins carry `node:` | `G-FCA` `[boundary]`, `[deps]` |
| Direction | Lower levels only; a declared `@fleet/*` dependency is on a lower level and is used; no file or folder cycles, a type-only import counting as an edge | `G-FCA` `[direction]`, `[cycles]` |
| Ports | I/O comes in as an argument or a port type (`PtySpawner`, `FleetClient`, the `claude` binary path, the clock, a host interface such as `SessionHost`, `RelayHost`, `AccountHost`), so the domain runs in a test with nothing real | review; the unit tests that run without PTY, network or `claude` |
| Domain | The rules are plain functions with no I/O: who may act (`hub/src/rules/`), the session state machine (`node/src/session/signals.ts`), an account's status (`node/src/accounts/rules.ts`), the screen classifier (`claude/src/classify.ts`), what needs the owner (`web/src/kit/attention.ts`) | review; their unit tests |
| Inside | Small parts that change for one reason each: no hand-written source file past 500 lines (a line past 160 characters counts as several) | `G-FILE-SIZE` |
| Verification | A `test` script, at least one test, and the e2e suite above all of it; source never imports a test or its fixtures, nor names one by `new URL`; what only tests share in `src/` is named `*.testkit.ts` (it keeps its header and imports no test) | `G-PACKAGE-SHAPE`, `G-FCA` `[tests]`, local CI |
| Observability | Every state change and every write is an event (`FleetEvent`) with a kind and closed data; writes by the owner or the supervisor are audited (`audit.*`); processes log to stderr with a `[fleet-hub]`/`[fleet-node]` prefix; never a credential in an event or a log (P-3) | review |
| Documentation | A README with the eight parts per package; every hand-written source file opens with a comment that says what it is; every variable and route is in `docs/spec.md`; docs cite paths that exist | `G-PACKAGE-SHAPE`, `G-FCA` `[header]`, `G-DOCS-SYNC` |

## Adding or changing a component
The procedure is the skill `/auto-fca`. In short:
1. **Does it need to exist?** A new package earns its folder when a second real consumer needs it, or when it wraps
   one outside thing behind a port. Until then it is a folder of an existing package. Do not pre-scaffold.
2. Write the README first (the eight parts), then the door (`index.ts`), then the inside.
3. Export only what consumers use; anything not exported is free to change.
4. A change that crosses a boundary (hub↔node messages, hub↔browser API, supervisor↔hub tools, node↔claude
   screens) answers the five questions of `/auto-boundary` first.
5. `npm run gates`. A red `G-FCA` means the import goes the wrong way: move the shared piece down (into `rules/`, a
   leaf file, `@fleet/protocol`), or reach the other component through its door. Do not add an exception (Law 1).

## Recorded debt
`tools/gates/exceptions.json` lists what predates a gate, each entry with its reason and its fix; it only shrinks, and
an entry that no longer excuses anything fails its gate until deleted. **Empty since this standard arrived
(2026-12-11):** the refactor that introduced it split `node/src/daemon.ts` (742 lines) and fake-claude's single
553-line script, gave every package its door and README, removed the web UI's deep import into
`protocol/src/` (now `@fleet/protocol/browser`), and declared the dependencies `mcp`, `fake-claude` and `e2e` used
without declaring.

## Not enforced, on purpose
Ports and domain purity are review items (Law 2): a mechanical check would be a guess. `G-FCA` reads every ordinary
import form (static, type-only, re-export, dynamic, `require` and `createRequire` under any name, `import.meta.resolve`,
`new URL('…', import.meta.url)`), but not contortions written to dodge it: a `createRequire(…)('x')` called inline, one
destructured from a dynamic import, a require passed through another variable, `new (URL)(…)`. Review catches those. Folder order inside a package is
not declared to the gate: the gate refuses loops, and the README's «Inside» names the order a reviewer holds it to.

**Wrong if:** an import across a package boundary, past a folder's door, upward a level or in a loop reaches `main`
with `G-FCA` green, or a legitimate change can only be written by adding an exception.
