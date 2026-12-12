---
paths:
  - "packages/node/**"
  - "packages/hub/**"
---
# The node and the hub
- They never import each other: only `@fleet/protocol` messages pass between them (`G-FCA` refuses it).
- **Who may do what is decided by credentials** (`hub/src/auth/`), never by request data; supervisor writes go through
  `rules/arbitration.ts` (`guard` in `api/common.ts`); every write is audited (`hub.audit`). Owner-only routes are
  registered with `humanOnly`. A change here gets `/security-review` (Law 2).
- Decisions are pure functions with unit tests: the hub's `rules/`, the node's `session/signals.ts` and
  `accounts/rules.ts`. Wire them in; do not grow them inside a class.
- Process hygiene (RFC O-7): a stopped session takes everything it started; one daemon per data dir (`store/lock.ts`);
  `procs.json` remembers what each claude started. The hygiene suite (`packages/e2e/tests/hygiene.spec.ts`) proves it.
- New env var or route: its line in `docs/spec.md` in the same commit. Never `~/.fleet` in a test: the harness makes
  temp data dirs.
