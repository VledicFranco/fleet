# @fleet/web

The page the owner drives everything from: the fleet at a glance (what needs them first), live terminals of every
session, and the dialogs to start sessions and add accounts. React and xterm.js, bundled with esbuild into `dist/`,
which the hub serves. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)): it imports only
`@fleet/protocol` (the browser bundle takes `@fleet/protocol/browser` at run time and types with `import type`).

## Interface
- `@fleet/web` (`src/index.ts`, Node only): `webDistDir`, the built UI's folder, so the hub can serve it.
- The built bundle (`npm run build:web` → `dist/index.html`, `dist/app.js`, `dist/app.css`), entered at
  `src/main.tsx`. It talks to the hub only through `/api/*` and `/ws` (`docs/spec.md`).

## Boundary
Runs in the browser with the owner's cookie and nothing else: no token, no node, no PTY. Everything it shows comes
from the hub's `FleetState` and terminal frames; everything it does is a REST call the hub audits.

## Ports
`data/` is the port to the hub: `api.ts` (REST, cookie auth, 401 handling), `ws.ts` (the one WebSocket: fleet state,
terminal streams, reconnect and re-attach) and `store.ts` (UI-only state). Views never call `fetch` or open a socket.

## Domain
What needs the owner now (`kit/attention.ts`), events in plain words (`kit/events.ts`) and the design rules in
[`UX.md`](UX.md): sessions are the page, forms are dialogs with working defaults, trust, approve and switch-account
are one click.

## Inside
Each folder is a component behind its `index.ts`, and they depend in one direction:
`data` ← `kit` ← views (`dashboard`, `session`, `new-session`, `accounts`, `audit`) ← `app` ← `main.tsx`.
`kit` holds the shared pieces (format, events, attention, routing hooks, icons, widgets, particles); `session` owns the
xterm.js terminal (`Terminal.tsx`). The dashboard reuses the New session choices and the account naming rule
through those dialogs' doors.

## Verification
`npm --workspace @fleet/web test`: the pure rules (`kit/kit.test.ts`, `accounts/accounts.test.ts`). The views are
verified in a real browser by the e2e suite (`packages/e2e/tests/sessions.spec.ts`, `ux.spec.ts`, …), which also takes
screenshots for review.

## Observability
`window.__fleetTerm` exposes the attached terminal's screen for tests; hub errors arrive as toasts and are logged to
the console.

## Documentation
[`UX.md`](UX.md) (why the UI is shaped this way, with sources), [`docs/spec.md`](../../docs/spec.md) «Browser
WebSocket» and «REST API». A new view: a folder with its `index.ts`, built from `data` and `kit`, reached from
`app/App.tsx`'s routes, with an e2e test that drives it.
