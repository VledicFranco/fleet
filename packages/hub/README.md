# @fleet/hub

`fleet-hub`: the one server everything meets at. It serves the web UI, holds the registry of nodes, accounts and
sessions that nodes report, relays terminals to browsers, answers the REST API the browser and the supervisor use,
keeps the event and audit log, and moves a session to another account when its own runs out. Level 2
([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol` and `@fleet/web` (to find
the built UI), never `@fleet/node`.

## Interface
- The process: `bin/fleet-hub.mjs` → `src/main.ts`, configured by `FLEET_HUB_*` and the other variables in
  [`docs/spec.md`](../../docs/spec.md) «Configuration». Its surface is HTTP: the web UI, `/api/*`, `/ws` (browsers),
  `/ws/node` (nodes).
- `@fleet/hub` (`src/index.ts`), for tests and tooling: `Hub`, `createServer`, `Auth`, `loadSecrets`, `Db`,
  `HttpError`, `SUPERVISOR_CHARTER` and the rules (`pickAccount`, `arbitrate`, `waitPredicate`, `waitTimeout`).

## Boundary
The hub never runs `claude` and never sees a Claude credential (P-3): it holds only its own secrets
(`<data>/secrets.json`: owner password, cookie key, node, API and owner tokens). It reaches nodes only through the
messages of `@fleet/protocol`, over the links nodes dial in.

## Ports
SQLite through `node:sqlite` (`store/`), the WebSocket links (`ws`), the filesystem for the web UI's `dist/`, and the
clock. Configuration comes in as `HubConfig`, built from the environment in `main.ts` only.

## Domain
Who may do what (`rules/arbitration.ts`: the owner always; the supervisor never on login or probe sessions, never
while the owner types, only with the drive grant), which account takes over a depleted session
(`rules/rotation.ts`), what a wait waits for (`rules/wait.ts`). The credential decides the actor
(`auth/`): the cookie and owner token are the owner, the API token is always the supervisor.

## Inside
Components behind their `index.ts`, in one direction: `errors.ts` and `rules/` ← `store/`, `auth/` ← `fleet/`
(`hub.ts` the registry, events, audit, RPC and rotation; `nodes.ts` the node links; `relay.ts` browsers and the
terminal splice; `sockets.ts` heartbeats) ← `api/` (`server.ts` plumbing and upgrades; `fleet.ts`, `sessions.ts`,
`accounts.ts`, `supervisor.ts` the routes; `router.ts`, `common.ts`, `http.ts`) ← `main.ts`.

## Verification
`npm --workspace @fleet/hub test`: credentials and actors (`auth/auth.test.ts`), the rules and node-error mapping
(`rules/rules.test.ts`). The e2e suite runs the real hub: auth boundaries (`platform.spec.ts`), arbitration and audit
(`supervisor.spec.ts`), rotation (`rotation.spec.ts`), restarts (`durability.spec.ts`) and clean shutdown
(`hygiene.spec.ts`).

## Observability
Every event nodes report and every audited write is in SQLite (`/api/audit`, `/api/sessions/:id/events`) and streamed
to browsers. The process logs to stderr with a `[fleet-hub]` prefix: socket errors, dropped peers, failed requests
(a 500 is a hub bug and is logged with its stack).

## Documentation
[`docs/spec.md`](../../docs/spec.md) (routes, auth, arbitration, close codes) and RFC 001 §4.3. A new route goes in the
route file of its area with its line in the spec's REST block (`G-DOCS-SYNC` checks both ways) and an e2e test; a new
decision about who may act goes in `rules/` with a unit test, then into the route through `guard`.
