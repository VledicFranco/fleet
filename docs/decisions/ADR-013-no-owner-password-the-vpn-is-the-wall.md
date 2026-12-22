# ADR-013 · The page needs no password: the owner's VPN is the wall, and the cookie still decides who is the owner

- **Status:** Accepted (2026-12-18, by the owner, «Remove the need for a password, since this always runs within a VPN we dont need it»)
- **Date:** 2026-12-18
- **Decided by:** the owner
- **Amended by:** [ADR-020](ADR-020-one-door-for-what-happens-outside.md) §7, which the owner accepted on 2026-12-22: a signature is a
  credential too, on `POST /api/webhooks/:origin` alone (Decision 3 and «Wrong if»)

## Context
- Fleet runs only inside the owner's tailnet: the hub listens on `127.0.0.1` (`packages/hub/src/main.ts`,
  `FLEET_HUB_HOST`'s default) and is reached through `tailscale serve` (`docs/hosting.md` §1) or, in Docker, a port
  published on `127.0.0.1` (`FLEET_BIND`, `deploy/docker/compose.master.yml`).
- Until now `POST /api/login {password}` traded the owner password (`secrets.json` or `FLEET_HUB_PASSWORD`) for the
  `fleet_session` cookie, and a vault reveal asked for the password again (ADR-010 §Decision 3). On every new device or
  installed app the owner typed a password that the VPN already made redundant.
- The cookie does two jobs: it says who the caller is, and, being `SameSite=Strict`, it stops another site the owner
  visits from acting through the hub (cross-site request forgery). Only the first job needed the password.

## Decision
1. No owner password. `POST /api/login` (a JSON body, any or empty) sets the owner's `fleet_session` cookie; the page asks
   for it on its own whenever it has none or the hub answers 401, so there is no login screen and no logout
   (`POST /api/logout` is gone). `secrets.json` loses its `password` field on the first start; `FLEET_HUB_PASSWORD` is
   no longer read (children still have it stripped, in case an old `.env` sets it).
2. Since the cookie is free, a browser's request must be the hub's own page (`packages/hub/src/auth/browser.ts`). A
   request to `/api/login`, any with the cookie and any without a bearer token gets 403 unless its `Host` is one the
   hub answers to (an IP address, `localhost`, `*.ts.net`, the public URL's host, `FLEET_HUB_ALLOWED_HOSTS`), its
   `Origin`, when sent, matches `Host`, and a POST is JSON. Without the first, DNS rebinding hands any site the owner
   visits on the hub's computer the cookie (a page at `evil.example` whose name is switched to `127.0.0.1`). Without
   the other two, a page on another port of the same computer (the same site to a `SameSite` cookie, a dev server a
   session started) could act with the cookie through a form or a fetch.
3. The credential still decides the actor (Law 3): the cookie or the owner token is the owner, the API token is the
   supervisor, a session's vault token reads only its grant, a node token is a node. A request with none of these
   gets 401, as before; the browser socket still requires the cookie, and an Origin, when sent (browsers always send one), matching Host.
4. A vault reveal is one deliberate click in its dialog (owner only, one value, `no-store`, audited), without a password.

## Alternatives rejected
- **Treat any request without a credential as the owner:** drops the cookie, and with it the CSRF protection: any page
  the owner opens could POST to the hub at its tailnet address.
- **Keep an optional password (`FLEET_HUB_PASSWORD` turns it back on):** two auth modes to test and document for a
  case the owner said does not exist (P-1, Law 3). Git keeps the old code.
- **Keep the password for vault reveals only:** the owner asked to remove the need for a password; a reveal's guard
  against "someone at the unlocked computer" is not one the owner wanted kept.

## Consequences
- **Anyone who can reach the hub's port is the owner.** On the tailnet that is the owner's devices, and also every
  process on them, Fleet's own sessions included: a supervisor or worker that runs `curl -X POST <hub>/api/login -H 'content-type: application/json' -d '{}'` gets
  the owner's cookie and can call owner-only routes (grants, vault reveal, account removal). Before, it needed the
  password from `secrets.json`, which a session on the hub's computer could read anyway; on another computer it could
  not. The supervisor's owner-only 403 is now a guard against mistakes, not against a session that sets out to get round it.
- Never expose the hub beyond the VPN: `FLEET_HUB_HOST=0.0.0.0`, `FLEET_BIND=0.0.0.0`, a router port forward or
  `tailscale funnel` hand the whole fleet, the vault included, to whoever reaches it.
- The login rate limit is gone with the password it limited.
- A browser reaching the hub by a name that is not an address, `localhost` or `*.ts.net` (a LAN DNS name, a hosts-file
  alias) is refused until that name is in `FLEET_HUB_ALLOWED_HOSTS`; the page says why.

**Wrong if:** a request without the cookie, the owner token, the API token, a vault token or a node token gets
anything but 401 or 403 from `/api/*`; or a request with `Host: evil.example`, or an `Origin` other than its `Host`,
gets a cookie, an answer or a socket (`packages/hub/src/api/login.test.ts`); or the page shows a password field
(`packages/e2e/tests/platform.spec.ts`).
