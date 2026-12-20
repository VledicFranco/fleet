# ADR-016 · Any feature keeps its state through one door on the hub's SQLite file, and a redeploy loses none of it

- **Status:** Accepted (2026-12-19, by the owner, choosing «Merge and release» when asked whether to merge it, accept this ADR and release it)
- **Date:** 2026-12-18
- **Decided by:** the owner, whose goal it serves («add persistence to fleet available for any feature, so that redeploys do not lose state», 2026-12-18); designed by an agent

## Context
- A hub restart loaded only the nodes (`hub/src/fleet/hub.ts`, the constructor): the sessions and accounts of a computer
  that was away disappeared until it reported again.
- A node queues events while the hub is down (`node/src/link/outbox.ts`), in memory only: `prod deploy` restarts the hub
  and the cluster's node together, so those events were lost.
- The page kept recent folders, the new-session choices and the last reply seen in one browser's `localStorage`, and a
  prompt being written only in the component: «Reload» after a release dropped it.
- Every other store was already durable: `fleet.db`, `memory.db`, the vault, `state.json`, the keeper's files.
- During a canary two releases of the hub use `fleet.db` at once, and a rollback reads what the newer one wrote (ADR-006).

## Decision
1. **One door:** `db.state(feature, parse)` (`hub/src/store/state.ts`): JSON values by key in one table, per feature. A new
   feature needs no table. One that queries its rows, as tasks do, still makes its own.
2. **Shapes grow by optional fields only.** A value a release cannot read is absent to it and stays in the file. A
   different shape takes a new collection name.
3. **The registry is recalled** (`hub/src/fleet/recall.ts`): after a restart an away computer is listed offline with its
   sessions and accounts as last reported, for 30 days after it was last seen (recorded hourly), then they are deleted. `reported` still says what the hub knows for certain: the
   keeper of Lysica, the vault and the tasks go on waiting for it.
4. **The page** keeps what every device shares on the hub (`/api/state`, the owner's only; `web/src/data/saved.ts`), and
   what belongs to one device, drafts included, in that browser (`useLocal`, `useDraft`).
5. **The node** writes the events it could not send to `outbox.json` whenever it saves its state, and when it stops.

## Alternatives rejected
- **MongoDB or Postgres (ADR-012):** optional, only on the master; the hub must keep its state when they are down or absent.
- **A table and a class per feature:** what there was; it is why small state stayed in memory.
- **Sharing drafts between devices:** the owner's unsent words would leave the browser they were typed in.

## Consequences
- `fleet.db` now holds each session's last screen lines and message, and the accounts' names, emails and usage; the
  node's `state.json` holds the same but for the screen lines. Never a credential (P-3).
- A session that only refreshed its preview is written at most a second later: a killed hub loses that second, and the
  node's next report brings it back.
- A node killed outright while the hub is down loses the events queued since it last saved its state.
- Still in memory on purpose, because a restart makes them meaningless: typing windows, long polls, calls in flight, back-offs.
- A value both hubs of a release change (A-17's `prompts.sent`) is changed with `update`, one transaction, so neither
  writes back what it read before the other's change.

**Wrong if:** after `prod deploy` something the owner could see on the page before it is missing, and it is not a call in
flight or a computer away for over 30 days.
