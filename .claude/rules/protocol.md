---
paths:
  - "packages/protocol/**"
  - "docs/spec.md"
---
# The contract (`@fleet/protocol`)
- The protocol package is the source of truth; `docs/spec.md` says it in prose. A changed message, RPC, route or close
  code changes both in the same commit (`G-DOCS-SYNC` checks routes and variables).
- Run `/auto-boundary protocol` before changing a message shape: who sends it, who reads it, what an older node or an
  open browser does with the new shape. Bump `PROTOCOL_VERSION` when an old node could no longer talk to a new hub.
- `frames.ts` and `keys.ts` stay zod-free: the browser bundle imports them through `@fleet/protocol/browser`
  (`browser.test.ts` holds it).
- `hers.ts` holds rules of Lysica's (which keys and words of hers go in): a change to one runs
  `node tools/ci/run.mjs --worktree --only experiment` ([`packages/e2e/src/scenarios`](../../packages/e2e/src/scenarios/README.md)).
- Level 0: this package imports no other package ([`architecture.md`](../../docs/standards/architecture.md)).
