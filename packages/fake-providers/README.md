# @fleet/fake-providers

One server that stands in for every service a plugin reads (Google, Slack, GitHub, WhatsApp), with a made-up week in it that
is always this one, so a test fleet shows a canvas with something on it. No real account, no network. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports no other Fleet package and has no dependencies at run
time but `tsx`, which its program loads.

## Interface
- The program `bin/fake-providers.mjs` (also the `fake-providers` bin): `fake-providers [port]`, 7390 unless given another. A
  hub uses it with `FLEET_PLUGIN_UPSTREAM=http://127.0.0.1:7390`.
- `@fleet/fake-providers` (`src/index.ts`): `FakeProviders.start({ providers, children, port? })` (any free port unless given
  one), then its `url`, `seen`, `mode(provider, mode)` and `close()`; `everyProvider(world?)`, every stand-in in one world;
  `world(now?, { news }?)`, where `news: false` lets nothing new come in by itself; and the types a stand-in is written against (`Provider`, `ChildProvider`, `Seed`, `Asked`, `Answer`,
  `World`, `Mode`).
- Over HTTP, by the header `x-fleet-upstream`, which the hub sets on all a plugin sends:
  - an origin (`https://slack.com`): the stand-in that has this host answers the request's method, path, query and body. 502
    when none has it.
  - `child:plugin-<id>/src/adapter/<file>.ts`: a plugin's own process, in two halves that share the query's `id`. `GET /child`
    is one long answer, a line of JSON for each thing the process says, until either side closes it; each `POST /child/said`
    is one thing the plugin tells it.
  - without the header: `POST /mode {"provider":"slack","mode":"auth"}` breaks a service or mends it; anything else answers
    with the services, the mode of each, how many requests were seen, and the connections a test environment begins with
    (`seeds`, written with each stand-in), which `env up --seed` makes.

## Boundary
- It listens on 127.0.0.1 alone and opens no connection itself.
- The people, the messages and the work in it are invented. What a plugin sends arrives whole, its keys included, and a
  request's address and body stay in `seen` until the process ends: a hub that holds a real key must not be pointed at it.

## Ports
Its port, and the clock: a `World` gives each stand-in the time, so a test can hold it still.

## Domain
| Stand-in | Answers for | What is in it |
|---|---|---|
| `google` | `oauth2.googleapis.com`, `calendarmcp.googleapis.com`, `calendar.google.com` | the login, the calendar tools and the secret address: a job and a household that share one meeting and have one clash |
| `slack` | `slack.com` | two workspaces, with the calls of the Web API a reader makes |
| `github` | `api.github.com` | the GraphQL API: reviews, pull requests and issues |
| `whatsapp` | the child `plugin-whatsapp/src/adapter/link.ts` | a household that links itself after four seconds and says something every 45, unless its world has no news |

A code, a token or a secret address with «other» in it is the second account; for WhatsApp, a login by code with a phone
number that ends in 2.

A service is in one of four **modes**: `ok`, `auth` (its login is over), `slow` (it asks to slow down), `down`. Each says a
failure the way the real one does (Slack's ended login is a 200 with `ok: false`); one with no way of its own answers 401,
429 with `retry-after: 30`, or 500. WhatsApp, once linked, is logged out by `auth` and out of reach in `slow` and `down`
until it is mended.

## Inside
`provider.ts` (what a stand-in is, the modes, the week) ← `google.ts`, `slack.ts`, `github.ts`, `whatsapp.ts` (one service
each) and `server.ts` (which request is whose, the modes, a child's two halves) ← `index.ts`. A new one is its file,
with its `seeds`, and its place in `everyProvider`.

## Verification
`npm --workspace @fleet/fake-providers test`: a file for each stand-in, asked as its plugin asks: the accounts, the pages,
what is refused, and each failure. `server.test.ts` asks the server as the hub does: whose request it is, the modes, a child's
two halves, this computer alone, closing. `packages/e2e/tests/plugins.spec.ts` puts all of it behind a real hub and the real
plugins. Nothing compares a stand-in with the real service.

## Observability
`seen` holds every request to a host that has a stand-in, with the service it was for; what a child says and is told is not
in it. A GET without the header says the modes and the count.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Plugins» and
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md). `npm run k8s -- env up` runs it beside the hub of each
test environment ([`kubernetes.md`](../../docs/standards/kubernetes.md)).
