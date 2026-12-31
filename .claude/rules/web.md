---
paths:
  - "packages/web/**"
  - "packages/mcp/**"
---
# The web UI and the supervisor's tools
- [`packages/web/UX.md`](../../packages/web/UX.md) holds the design rules and their sources: the canvas is the page and is
  always there, every other view is a panel over it with its own address, what needs the owner is a decision card answered
  in one tap, forms are dialogs with working defaults, nothing is said twice. A UI change that breaks one says why in the
  commit and updates UX.md.
- Components: `data` ← `kit` ← views (`mission`, `decisions`, `plugins`, `lysica`, `list`, `session`,
  `new-session`, `browser`, `accounts`, `computers`, `audit`, `vault`, `workstreams`) ← `app`; a view imports another only through its `index.ts`.
  `mission` is the canvas with what is fixed over it; a plugin's own card comes in through `plugins/registry.ts`.
  Views never call `fetch` or open a socket: `data/` does.
- The browser bundle imports runtime helpers from `@fleet/protocol/browser` and types with `import type`.
- Every view is driven by an e2e test (`packages/e2e/tests/mission.spec.ts`, `plugins.spec.ts`, `ux.spec.ts`,
  `sessions.spec.ts`, …); pure rules (`kit/`, `mission/layout.ts`) get unit tests. Screenshots the tests write are
  for review: look at them, and never commit one with personal data.
- A change to a screen that one of the owner's journeys crosses runs `node tools/ci/run.mjs --worktree --only journeys`, which nothing
  else starts: what each costs them in seconds and touches ([`packages/e2e/src/journeys`](../../packages/e2e/src/journeys/README.md)).
- `@fleet/mcp`: every tool calls a hub route as the supervisor; it never widens its own permissions. A new tool goes
  on an existing route (or a new one with its spec line first) and in `tools.test.ts`. A plugin's tool is written in
  its package: the hub lists it and `plugins.ts` relays it.
- A change to a tool or a rule of hers runs `node tools/ci/run.mjs --worktree --only experiment`: how many of the scripted scenarios pass
  five times in a row, and what that does not say of her ([`packages/e2e/src/scenarios`](../../packages/e2e/src/scenarios/README.md)).
