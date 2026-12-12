# ADR-001 · Fractal component architecture is the repository's standard, enforced by a gate

- **Status:** Accepted (2026-12-11, by the owner: «Check FCA architecture, the skills and the autonomous path from
  ../creditcomex, and adapt it here, refactor all to take FCA architecture and add a local CI like we did there in
  creditcomex, adding a gate that check for FCA compliance»). The scope of the gate, its rules and what stays a review
  item are the implementing session's design under that acceptance; each is named so the owner can amend it.
- **Date:** 2026-12-11
- **Decided by:** the owner.

## Context
- RFC 001 §7 already said "FCA conventions carry over: ports for external dependencies, co-located tests, and layer
  rules", but nothing held them: no package had a README, `hub` and `node` declared `exports: ./src/index.ts` with no
  such file, the web UI imported `../../protocol/src/frames.ts` by path, and `@fleet/mcp` imported `@fleet/protocol`
  without declaring it (found by the first run of `G-FCA`, before the refactor).
- `packages/node/src/daemon.ts` was 742 lines holding the lock, persistence, the hook server, the hub link, sessions,
  accounts, the probe and process cleanup; fake-claude was one 553-line script.
- A sibling repository of the same owner holds FCA with a gate (`G-LAYERS`) and the eight parts per component; it
  works there, and agents follow what a gate enforces far more reliably than what a document asks.

## Decision
1. **`docs/standards/architecture.md` is the standard**: packages and the folders of their `src/` are components with
   the eight parts; packages sit on levels 0–3 and import only lower levels, by name, through `exports`.
2. **`G-FCA`** (`tools/gates/fca.mjs`, levels in `fca-map.mjs`) enforces interface, boundary, direction, declared
   dependencies, folder doors at every depth, no file or folder cycles, no test code in source, readable dynamic
   imports and a header comment on every source file, reading imports with TypeScript's own parser.
   **`G-PACKAGE-SHAPE`** enforces name, door, tests, a `test` script and a README with the eight parts.
   **`G-FILE-SIZE`** holds hand-written files to 500 lines.
3. **The refactor lands with the gate**: every package got its README and door, `node` and `hub` were split into
   components (`node`: store, hooks, link, session, accounts, workdirs, daemon; `hub`: rules, store, auth, fleet, api),
   the web UI into data, kit and one folder per view, fake-claude into `src/tui/`; the pure rules came out with tests
   (unit tests 38 → 62). `exceptions.json` starts empty.

## Alternatives rejected
- **dependency-cruiser or ESLint boundaries:** a new dependency and its config for rules a 250-line gate states, with
  self-tests, and whose messages name Fleet's own fix.
- **The gate without the refactor, the debt in `exceptions.json`:** the debt was small enough to pay at once, and a
  list that starts empty is easier to keep empty.
- **Enforcing folder order inside packages:** the gate refuses loops; a declared order per package would be one more
  table to keep in step for little gain at this size. Revisit if a package grows past ~10 folders.

## Consequences
- A wrong-way import fails the Stop hook, the pre-push hook and local CI, with the fix in the message.
- Moving shared code down (into `rules/`, a leaf file, or `@fleet/protocol`) is the normal answer.
- The gate reads specifiers, not types: a component can still leak a concrete type through its door. Review holds
  ports and domain purity (Law 2).

**Wrong if:** an import in the wrong direction reaches `main` with `G-FCA` green, or a legitimate change needs an
exception more than once a month.
