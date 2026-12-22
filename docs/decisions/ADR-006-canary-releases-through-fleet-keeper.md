# ADR-006 · Fleet updates itself through fleet-keeper: canary releases of the hub and the nodes, rolled back on failure

- **Status:** Accepted (2026-12-12, by the owner: «implement a canary release of the servers so that Fleet can change
  itself and update itself without losing communciation»).
- **Date:** 2026-12-12
- **Decided by:** the owner (the request); the shape below by the agent that built it. Decision 5 gives the owner a
  switch that lets the supervisor start a release. It is off, so nothing changes for the supervisor until the owner
  turns it on.

## Context
- Fleet's sessions edit Fleet's own repository. Before this, the new code ran only when the owner restarted the hub and
  each node by hand (`npm run hub`, `npm run node`: `tsx` on the checkout). That restart closed every socket with 1001;
  nodes redialled with a 0.5 s backoff, and the page lost its live view meanwhile (docs/spec.md, «Node <-> hub»). A
  broken hub left the owner with no hub at all, and a broken node left that computer's sessions stopped.
- A node restart already keeps conversations: the daemon saves running sessions on SIGTERM and resumes them with
  `claude --resume` (RFC N-6). A hub restart already keeps the fleet: nodes reconnect and resend their inventories
  (`packages/e2e/tests/durability.spec.ts`).
- Node can hand an accepted socket to a child process over IPC (`child.send(msg, socket)`), and the child serves it with
  `server.emit('connection', socket)`. A prototype on 2026-12-12 served HTTP and WebSocket that way. Keep-alive
  connections were handed over only when the child also called `listen()` (on a private port): without it, the HTTP
  server does not track connections, so `closeIdleConnections()` does nothing.
- On the owner's machine, cloning `node_modules` (169 MB, 4563 files) with `fs.cpSync` and `COPYFILE_FICLONE` took
  about 1 s, and `npm run build:web` about 0.3 s, so a release builds in about 1.5 s when the lockfile is unchanged
  (logged as `built in … (dependencies cloned)`).

## Decision
1. **A release is a commit.** It is built immutably in `<FLEET_KEEPER_DATA>/releases/<sha>/`, holding the commit's
   files (`git archive`), its dependencies (cloned when the lockfile is unchanged, else `npm ci`) and the built web UI.
   It is built in a temp dir and renamed into place only when complete. Its workspace links (`node_modules/@fleet/*`)
   must be relative and inside it, or a release would run another tree's packages; npm makes absolute junctions on
   Windows, so the keeper refuses to start there (the hub and node themselves run, `docs/hosting.md`). The checkout is never what a release runs, so
   a session editing it cannot change running code.
   *Amended by [ADR-011](ADR-011-releases-share-their-dependencies.md):* a release shares its dependency files
   (read-only) with the built release it takes them from; never with the checkout.
2. **A new package, `@fleet/keeper` (level 1, a process).** It runs the hub or a node as a child and imports neither:
   it runs them by path and talks to them over Node's IPC channel (messages in `@fleet/protocol`'s `keeper.ts`).
   Running without it stays supported: a hub or node without a keeper behaves exactly as before.
3. **The hub's port belongs to the keeper,** which passes each accepted connection, unread, to the active hub.
   Switching hubs is a pointer change, and no connection is ever refused. The old hub hands its peers over (1012:
   nodes redial after 50 ms, the page after 100 ms). A node link first finishes the RPCs in flight on it, so a call
   made just before the switch is answered, not failed. The old hub stays as the fallback until the new hub has passed
   its watch, which means staying alive and having every node the old hub had.
   *Amended 2026-12-20:* the old hub never cuts a silent connection. It used to close the idle ones at the switch and
   every 500 ms, and Node calls a connection idle also while a request is on its way to it or the end of a response is
   still being sent: the caller got ECONNRESET or half an answer. Now each connection ends with its next response, one
   open at the switch included (`connection: close`), or at the keep-alive timeout the client was told (5 s; Node closes
   it a second later); one that never sent a request ends at Node's headers timeout (60 to 90 s), or with the hub. An
   API request that still comes on one is not answered by the old hub, whose nodes are gone, but sent on: a `307` to its
   own address, which a `fetch` asks again on a new connection, of the new hub; so is one whose body was still coming at
   the switch, for which nothing was done yet. A hub whose release is rolled back stands by 7 s before it is stopped, for
   the same reason; the keeper takes another release meanwhile.
4. **Nodes follow the hub, one at a time,** each when its sessions are between turns and none is switching accounts. A node stops as on SIGTERM, so
   its sessions resume in the new release. The new release must reach the hub, stay up and have every resumed session
   running; otherwise the release before it starts again and resumes the same sessions (a new release on trial keeps
   a resumed session that dies saved as it was, so the rollback resumes it). A node stops only once its keeper says
   yes, and the keeper says "not yet" while it still watches the release the node runs. The rollout goes in order of
   least to lose (no supervisor, fewest live sessions) and stops at the first failure.
5. **The supervisor may release only while the owner's switch is on (off by default), and then only the current tip
   of `FLEET_RELEASE_BRANCH`** (default `origin/main`). The switch is an owner-only route, like "Lysica drives every
   worker". The keeper reads the tip from the remote itself (`ls-remote`, keeping only the ref with that exact name),
   not the local ref, at the URL the remote had when the keeper started and from outside the repository, whose
   config anything running as the owner can change. The owner's global git config still applies: like the keeper's
   own code, it is the owner's disk, which the consequences below leave uncovered. Not any commit on the branch: an older one could take back a fix, or go to a version from before
   the switch existed. Every request and every flip of the switch is audited. What reaches `main`
   already passed the owner's gates (Law 7, the owner's push grant or ADR-003's lane), so the supervisor can deploy
   what the owner let in, not what a session just wrote. The owner may release any ref, also while the nodes are still
   moving to the last one (the supervisor then gets 409).
6. **A release that keeps crashing goes back once** (3 exits in 2 minutes): to the release before it if it is built
   here, else the checkout, never to the broken one again. At start the keeper tries the committed release, then the
   one before it, then the checkout it runs from.
7. **Code from a commit never sees a credential it does not need.** The build (`npm ci` with its install scripts, the
   web build) runs with an allowlisted environment, in its own process group, and ends when the keeper stops (a
   keeper killed hard leaves it to run to its own end); git ignores
   replace refs and grafts, so a release is what its commit says. The hub and node it runs need their own settings
   (node token, Gemini key), so they get the keeper's environment minus the Claude credentials (P-3).

## Alternatives rejected
- **SO_REUSEPORT, two hubs on one port:** Node does not offer it on macOS, and the kernel, not Fleet, would choose
  which hub serves each connection. That gives no switch and no fallback.
- **A reverse proxy in front of the hub** (the keeper reads and forwards each request): every byte of every terminal
  stream would pass through one more process. Passing the socket costs nothing after the handoff.
- **A blue/green pair of ports with the page told to move:** every client (nodes, pages, supervisors' MCP servers)
  would have to learn the new port. The public port is what they already know.
- **Closing the old hub's silent connections sooner** (at the switch, or after a second): a client may send on one until
  the time it was told, and the hub cannot see a request on its way, so any earlier moment only moves the loss.
- **Handing them back to the keeper for the new hub, or forwarding their requests to it:** either would spare the caller
  a second request, but a keeper not yet restarted would drop the sockets, and forwarding is the proxy refused above.
- **Letting the old hub answer them:** it calls every node it handed over offline. A prompt would fail (503), a wait hang
  until the hub is stopped, and a read say, with a 200, that a computer is offline when it is not.
- **Updating all nodes at once:** one bad release would stop every computer's sessions together; one at a time, a bad
  release stops at the first.
- **Letting the supervisor release any ref:** a session could then write code and run it as the hub without the
  owner's review. Restricting it to the release branch keeps the owner's gates in front of every release.
- **The supervisor releasing with no switch:** whether an agent may restart the owner's computers into new code is
  the owner's call, as drive on every worker is. The switch makes it one, revocable at any time; turning it off refuses
  the supervisor's next request; one already handed to the keeper goes on (the canary still guards it).
- **Never cloning dependencies from the checkout** (always `npm ci` when no release has them): every computer's first
  release would need the network and take minutes. It would close one same-user write path among several: the
  keeper itself runs from that checkout, and `releases/` is writable by the same user.

## Consequences
- The owner runs `npm run hub:keeper` and `npm run node:keeper` instead of `npm run hub` and `npm run node`; data dirs
  are unchanged. A release is one button on the dashboard, or `fleet_release` for the supervisor.
- Two hubs share the SQLite database during a canary (`busy_timeout` 5 s). Both write events; the old hub stops writing
  once it is stopped.
- For up to 5 s after a switch, the first API request on a connection kept open from before gets a `307`; on one that
  never sent a request (a browser's spare one), until the old hub is stopped at the commit: the watch, and up to 150 s
  more while nodes reconnect. A client that follows no redirect must ask again itself. Fleet's own all follow, but for
  a session reading its secret with `curl`, which the old hub therefore answers itself (the value, or a 503). It answers
  a webhook (`POST /api/webhooks/:origin`) itself too, with a 503 and nothing kept, since senders follow no redirect on a
  POST: one that retries (Standard Webhooks, Stripe) reaches the new hub, one that does not, such as GitHub, loses the
  event as it would to a 307 (ADR-020 §7).
- The page's files on such a connection still come from the old hub, since a service worker cannot use a redirected one. A
  page reloaded in those seconds may be the old build once more, or the new page with the old build's code; either says
  again that Fleet was updated, and the next reload brings the new build whole, since the old hub's files are then
  `no-store` (in a browser's cache, its `app.js` would be kept five minutes under the name of the new one).
- A request is still cut if it is on its way just as the old hub is stopped, on a connection that had never sent one, or
  whose last answer had begun before the switch (a long download) and has just ended; and so is an upload begun before
  the switch whose body is still coming when the old hub is stopped (it is sent on only once read whole).
- With `FLEET_KEEPER_WATCH_MS` under 7 s (tests), a committed release stops the old hub with silent connections still open.
- An update never stops a node in the middle of a turn, but it can wait up to an hour for one to end. A prompt that
  arrives in the instant between the last check and the stop is interrupted, and the conversation resumes without it.
  A rollback does cut turns: a turn started in a new release during its watch is stopped with that release, and the
  release before resumes the conversation without its end.
- The keeper itself is not released: changing `packages/keeper` takes a manual restart of the keeper, as before.
- A page left open through a release (an installed app on a phone is never reloaded by anyone) runs the release
  before's code against the new hub. Each web build carries an id, its code by content, which the hub also sends;
  a page whose id differs says «Fleet was updated» with Reload, and never reloads on its own (a half-typed prompt
  lives only in the page). A release that leaves the UI as it was asks nothing.
- Not covered: a new release that is healthy by these checks but wrong in what it does. The canary catches a hub or
  node that does not start, dies, or loses its peers or sessions, not a logic bug.
- Not covered: anything running as the owner's user (a worker session included) can write to `releases/`, to the
  checkout or to the keeper. The branch check guards the API, not the disk; Fleet has no sandbox between the owner's
  sessions and the owner's files (the risk is left open here: [the threat model](../standards/threat-model.md), O-1, weighs it in
  T-4 (b) and T-29 (b), and [ADR-026](ADR-026-the-owner-accepts-eleven-known-risks.md) accepts it until N-10).
- A new release that changes what it saves meets the release before it on a rollback: the hub's database, and a
  node's `state.json` and `procs.json`. Such a change must stay readable by the release before it (add, never rename
  or drop), or the rollback lands on a hub or node that cannot read it.
- Right after a hub takes the port, supervisor writes are refused as if the owner were typing, for
  `FLEET_HUMAN_ACTIVE_MS`: the new hub cannot know whether the owner was.

**Wrong if:** `packages/e2e/tests/release.spec.ts` fails, or during a release `GET /api/me` on the public port, asked
every 100 ms on a fresh connection, gets anything but a 401 (that spec's first test counts every miss).
