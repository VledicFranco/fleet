---
paths:
  - "packages/node/**"
  - "packages/hub/**"
  - "packages/keeper/**"
---
# The node and the hub (and fleet-keeper, which runs them)
- They never import each other: only `@fleet/protocol` messages pass between them (`G-FCA` refuses it).
- **Who may do what is decided by credentials** (`hub/src/auth/`), never by request data; supervisor writes go through
  `rules/arbitration.ts` (`guard` in `api/common.ts`); every write is audited (`hub.audit`). Owner-only routes are
  registered with `humanOnly`. A change here gets `/security-review` (Law 2).
- A change to a rule of Lysica's (what she may do and where, what she must have read first, who goes before her) runs
  `node tools/ci/run.mjs --worktree --only experiment`, which nothing else starts: how many of the scripted scenarios pass
  five times in a row ([`packages/e2e/src/scenarios`](../../packages/e2e/src/scenarios/README.md)).
- Decisions are pure functions with unit tests: the hub's `rules/`, the node's `session/signals.ts` and
  `accounts/rules.ts`, the keeper's `rules.ts`. Wire them in; do not grow them inside a class.
- fleet-keeper (ADR-006): code from a commit (`npm ci`, its build) runs only with `buildEnv`'s allowlist, in its own
  process group, and ends when the keeper stops (SIGKILL aside); the hub and nodes it runs get `childEnv` (no Claude
  credential). Its state machines are tested against stand-in processes (`run/run.test.ts`).
- Process hygiene (RFC O-7): a stopped session takes everything it started; one daemon per data dir (`store/lock.ts`);
  `procs.json` remembers what each claude started. The hygiene suite (`packages/e2e/tests/hygiene.spec.ts`) proves it.
- New env var or route: its line in `docs/spec.md` in the same commit. Never `~/.fleet` in a test: the harness makes
  temp data dirs.
