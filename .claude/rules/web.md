---
paths:
  - "packages/web/**"
  - "packages/mcp/**"
---
# The web UI and the supervisor's tools
- [`packages/web/UX.md`](../../packages/web/UX.md) holds the design rules and their sources: sessions are the page
  (a live map on a wide screen), what needs the owner is a decision card answered in one tap, forms are dialogs with
  working defaults, nothing is said twice. A UI change that breaks one
  says why in the commit and updates UX.md.
- Components: `data` ← `kit` ← views (`dashboard`, `session`, `new-session`, `accounts`, `audit`, `lysica`, `vault`, `decisions`, `map`, `measure`) ← `app`; a view
  imports another only through its `index.ts`. Views never call `fetch` or open a socket: `data/` does.
- The browser bundle imports runtime helpers from `@fleet/protocol/browser` and types with `import type`.
- Every view is driven by an e2e test (`packages/e2e/tests/ux.spec.ts`, `sessions.spec.ts`); pure rules (`kit/`) get unit
  tests. Screenshots the tests write are for review: look at them, and never commit one with personal data.
- `@fleet/mcp`: every tool calls a hub route as the supervisor; it never widens its own permissions. A new tool goes
  on an existing route (or a new one with its spec line first) and in `tools.test.ts`.
