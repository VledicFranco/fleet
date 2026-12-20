---
name: auto-fca
description: >
  Add or change a Fleet component the fractal component architecture way (ADR-001): decide whether it should exist,
  where it sits (package level or a folder behind an index.ts), write its README's eight parts first, then its door,
  then its inside, and keep G-FCA and G-PACKAGE-SHAPE green without exceptions. Use it before creating a package or a
  folder under a package's src/, splitting a file that nears 500 lines, or when G-FCA is red. Trigger: "/auto-fca".
---

# auto-fca · a component the FCA way

The standard: [`architecture.md`](../../../docs/standards/architecture.md). The gate: `npm run gates` (`G-FCA`,
`G-PACKAGE-SHAPE`, `G-FILE-SIZE`, and `G-PLUGIN` for a plugin).

## 1. Does it need to exist, and where?
- **A new package** only when a second real consumer needs it, or it wraps one outside thing behind a port (like
  `terminal` wraps node-pty). Pick its level from what it imports: it may import only lower levels, and nothing on its
  own level. Add it to `tools/gates/fca-map.mjs` and the table in `architecture.md` (both are the owner's, outside the
  lane).
- **A plugin** (`packages/plugin-<id>`, an ability on the canvas) is placed by its name and listed in neither: how to write
  one is in [`packages/plugin-kit/README.md`](../../../packages/plugin-kit/README.md).
- **A folder** under a package's `src/` for a part that changes for its own reason (a rule set, an adapter, a view).
  It depends one way: name its place in the package README's «Inside».
- **A leaf file** directly in `src/` for small helpers everything shares (`util.ts`, `errors.ts`); it imports no folder.

## 2. In this order
1. **README** (a package): `## Interface`, `## Boundary`, `## Ports`, `## Domain`, `## Inside`, `## Verification`,
   `## Observability`, `## Documentation`, each with facts. A folder: its `index.ts` header says what it is.
2. **The door**, `index.ts`: a header comment and the exports consumers use; nothing else is reachable.
3. **The inside:** every file opens with a comment that says what it is. I/O comes in through ports (an argument, a
   host interface); rules are pure functions with unit tests.
4. **package.json** (a package): `"name": "@fleet/<folder>"`, `"private": true`, `"type": "module"`,
   `"exports": { ".": "./src/index.ts" }`, a `"test"` script, and every dependency it imports declared.

## 3. When G-FCA is red
- `[boundary]`/`[interface]`: import the other package by name, through its exports (add a subpath export, named in its
  README, if consumers need a separate door, as `@fleet/protocol/browser`).
- `[doors]`: import the folder's `index.ts`; export what you need from there.
- `[direction]`: the import points up a level. Move the shared piece down (into `@fleet/protocol`, a lower package, a
  `rules/` folder, a leaf file), or invert it with a port the higher one passes in.
- `[cycles]`: two files or folders need each other: move what they share into a third both import, or pass one in as
  a port (see `node/src/daemon/account-book.ts`'s `AccountHost`).
- Never an `exceptions.json` entry to get green (Law 1).

**Wrong if:** the gate is green but a consumer reaches the component other than through its door, or the README's parts
are boilerplate that would fit any package.
