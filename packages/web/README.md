# @fleet/web

The page the owner drives everything from: the fleet at a glance (decision cards for what needs them, then a live map
of Lysica, the computers, the account each session runs on and the tasks), live terminals of every
session, the dialogs to start sessions and add accounts, and Lysica's page: the commander the owner talks to by text or
voice, with her living avatar, her studio and her stickers (ADR-005). React and xterm.js, bundled with esbuild into
`dist/`, which the hub serves. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)): it imports only
`@fleet/protocol` (the browser bundle takes `@fleet/protocol/browser` at run time and types with `import type`).

## Interface
- `@fleet/web` (`src/index.ts`, Node only): `webDistDir`, the built UI's folder, so the hub can serve it.
- The built bundle (`npm run build:web` → `dist/index.html`, `dist/app.js`, `dist/app.css` with each view's own
  stylesheet appended, and `dist/lysica/`: her art from `assets/lysica/`, built by `scripts/lysica/`), entered at
  `src/main.tsx`. It talks to the hub only through `/api/*` and `/ws` (`docs/spec.md`).
- The app install surface: `dist/manifest.webmanifest` (from `src/manifest.webmanifest`), `dist/icons/` (from
  `assets/icons/`: the `Logo` planet and moons drawn in `icon.svg`, rendered to 192, 512 and 180 px PNGs by
  `npm --workspace @fleet/web run icons`, which records the SVG's hash in `rendered-from.sha256`) and `dist/sw.js`
  (from `src/sw.js`, stamped with a hash of `app.js` so each build installs a fresh worker), registered by `main.tsx`.
  `dist/index.html` names its bundle by content (`/app.js?v=<hash>`, `/app.css?v=<hash>`). The build's id, its code
  by content, is written into `app.js` itself (the page knows it as `PAGE_BUILD`, `data/build.ts`, and shows it as
  `<html data-build>`) and into `dist/build.json` for the hub.
- `webBuildId(dir?)` (Node, `src/index.ts`): the id in `dist/build.json`, or null; the hub sends it to pages as `hub.web`.

## Boundary
Runs in the browser with the owner's cookie and nothing else: no token, no node, no PTY. Everything it shows comes from
the hub's `FleetState` and terminal frames; everything it does is a REST call the hub audits.

## Ports
`data/` is the port to the hub: `api.ts` (REST, cookie auth, 401 handling), `ws.ts` (the one WebSocket: fleet state,
terminal streams, reconnect and re-attach; at once when a new release of the hub takes over, 1012), `lysica.ts` (her routes, her speech as audio bytes, the art manifest) and
`vault.ts` (the vault and browser profiles: names and notes, one value at a time, on a deliberate Reveal; ADR-010),
`measure.ts` (the measure's weeks, and how long this page was looked at), `store.ts` (UI-only state) and `build.ts` (which build this page is, whether the hub serves another, and Reload). Views never
call `fetch` or open a socket. The browser's microphone and Web Audio are
Lysica's own ports (`lysica/voice.ts`).

## Domain
What needs the owner now (`kit/attention.ts`), events in plain words (`kit/events.ts`, releases and updates included),
what waits for the owner as decision cards (`decisions/decide.ts`), what becomes a node of the live map and where it stands
(`map/tree.ts`, `map/graph.ts`), what Fleet runs and the «Release» button with its rollout (`dashboard/Computers.tsx`, ADR-006), Lysica's conversation built from
her session's hook events and her code-picked mood and stickers (`lysica/chat.ts`, `lysica/mood.ts`), the still twin
each moving picture shows under reduced motion (`lysica/still.ts`), when a page counts as looked at (`measure/looked.ts`), and the design rules in [`UX.md`](UX.md): sessions
are the page, forms are dialogs with working defaults, trust, approve and switch-account are one click.

## Inside
Each folder is a component behind its `index.ts`, and they depend in one direction: `data` ← `kit` ← views (`dashboard`,
`session`, `new-session`, `accounts`, `audit`, `lysica`, `vault`, `decisions`, `map`, `measure`) ← `app` ← `main.tsx`. `decisions`
builds the decision cards (`decide.ts`, pure) and sends their answers; `map` is the live map, in one direction: `layout.ts` (its words:
nodes, edges, how an edge reads) ← `tree.ts` (computers, their accounts, the sessions and tasks on each, and what folds into
a count) ← `graph.ts` (where each stands for the width it has), all pure, drawn by `spots.tsx` (each kind of node) and
`FleetMap.tsx` with React Flow (`@xyflow/react`); it knows nothing of Lysica: the dashboard puts her face at its centre. `measure` is the line above the map and the watch that reports how long any page is looked at (`app` starts it). `kit` holds the shared pieces (format,
events, attention, routing hooks, icons, widgets, particles, the vault's name and spawn rules); `session` owns the xterm.js terminal (`Terminal.tsx`). The
dashboard composes them: the accounts panel comes through `accounts`' door, its own `Computers.tsx` holds the computers
and the «Release» button, `SessionCard.tsx` the list view, and `Tasks.tsx` the running tasks' details (one whose check is the
owner is a decision card; RFC 002 A-4).

## Verification
`npm --workspace @fleet/web test`: the pure rules (`kit/kit.test.ts`, `accounts/accounts.test.ts`,
`lysica/lysica.test.ts`, `kit/vault.test.ts`, `decisions/decide.test.ts`, `map/layout.test.ts`, `map/tree.test.ts`, `measure/looked.test.ts`, `data/data.test.ts`: reconnect delays, when a page is stale, a reveal without a password, a 401 asking for a new cookie), the install surface against
Chrome's criteria and the build id the hub reads (`pwa.test.ts`), and the real `sw.js` run in a fake worker scope
(`sw.test.ts`: the cached shell on a hung or 502 response, also for the content-named bundle, no timeout outside the shell, the API untouched). The views are verified in a real browser by the e2e suite
(`packages/e2e/tests/sessions.spec.ts`, `ux.spec.ts`, `lysica.spec.ts`, `vault.spec.ts`, …), which also takes screenshots for review.

## Observability
`window.__fleetTerm` exposes the attached terminal's screen for tests; hub errors arrive as toasts and are logged to the
console.

## Documentation
[`UX.md`](UX.md) (why the UI is shaped this way, with sources), [`docs/spec.md`](../../docs/spec.md) «Browser WebSocket»
and «REST API». A new view: a folder with its `index.ts`, built from `data` and `kit`, reached from `app/App.tsx`'s
routes, with an e2e test that drives it.
