# ADR-008 · Lysica is the fleet's only supervisor, and the hub keeps her awake

- **Status:** Accepted (2026-12-14, by the owner, «make the supervisor and lysica be the same, and Lysica to always be
  awake and ready»). Amended by [ADR-038](ADR-038-lysica-is-told-when-a-worker-stands-still.md): Fleet also tells her that a worker stands still.
- **Date:** 2026-12-14
- **Decided by:** the owner (the request); the shape below by the agent that built it. Amends ADR-005 decision 1 ("the
  owner wakes her") and its rejected "new role" alternative stands: she keeps the `supervisor` role.

## Context
- Before this change there were two ways to start the same kind of session: the fleet page's "Supervisor" panel
  (`POST /api/supervisor`, a session named `supervisor` with a plain charter) and Lysica's "Wake" button
  (`POST /api/lysica`, the same role with her charter, `autoRotate` on). Both held the one API token, so the hub could
  not tell them apart (ADR-005 decision 3 says so), and the drive switch had to warn about "any other supervisor".
- Lysica ran only after the owner clicked "Wake"; when her process exited (a crash, `/exit`, a kill) she stayed down,
  and waking her again started a new session with an empty conversation.
- The node already resumes a session with `--resume` after a node restart and after a handoff
  (`packages/node/src/daemon/daemon.ts`, `startSession`), so restarting her own session keeps her conversation.
- An idle Claude Code session spends no tokens; it only holds a process and a PTY on one node.

## Decision
1. **One supervisor, and it is Lysica.** `POST /api/supervisor` and the fleet page's Supervisor panel are removed; the
   UI calls the supervisor actor "Lysica" everywhere (audit, grants, suggestions). The role stays `supervisor`, so the
   protocol, arbitration and the MCP tools are unchanged.
2. **The hub keeps her awake** (`hub/src/fleet/keeper.ts`, decisions in `hub/src/lysica/keep.ts`, pure and unit-tested):
   on every change and every 5 s it revives her exited session on its own account (new RPC `session.revive`, carrying
   her charter, MCP server and model as they are now), hands it
   off to an account with headroom on her computer when hers has none (or waits there for headroom), and starts her
   where she lived last only when she has no session (or her computer has been offline for 2 minutes); a successful new start supersedes every earlier session of hers (retired: stopped, never revived, never deleted),
   and should two still run (a start that timed out but happened, or a superseded session the owner is typing into
   when its computer comes back) it keeps the one the owner is typing into, else her current one, else the one at work,
   else the most recently active, and retires the other; it waits while computers report in after a hub start and for 2 minutes when her computer drops off.
   Failures back off from 5 s to 5 minutes and are shown on her page and card with a "Try now". **The keeper never
   gives up her conversation by itself:** a session that keeps failing (a crash loop, a refused revive, a failed move)
   is retried after the back-off; when the owner judges the conversation itself is the trouble, "Start her afresh"
   retires it and starts a new one. The one exception is a computer that went offline with her: after 2 minutes she
   starts on another (a new conversation), because "always awake" needs a computer that is on. That new conversation supersedes the one left behind (it is
   retired once its computer reports it, unless the owner is typing into it then, so it never comes back in the new
   one's place on its own): only one conversation of hers continues.
3. **The owner's "Let her in" is remembered for her base camp** (node and folder): when the keeper starts her there on
   another account, the hub answers Claude Code's folder question again, audited as `lysica.trust`. Any other folder
   question, and every other gate, still waits for the owner.
4. **The owner keeps an off switch:** "Sleep" on her page (`POST /api/lysica/sleep`, owner only, audited) stops her and
   keeps her down until they wake her; killing her from her terminal restarts her instead (the button says so). The
   human still wins: "always awake" is the default, not a lock.
5. `FLEET_LYSICA_KEEP=off` turns the keeper off (the e2e harness does, except for Lysica's own spec);
   `FLEET_LYSICA_MODEL` picks her model, replacing the panel's model picker.

## Alternatives rejected
- **Keep both and rename the panel:** two doors to one role keeps the confusion and the "any other supervisor" warning.
- **Start a new session when she exits:** loses her conversation every time; revive keeps it.
- **Give up a failing session automatically:** each automatic rule tried (after two failed revives, after three crash
  loops, for a failed move) threw her conversation away in a case the owner would not have chosen; the owner decides.
- **A new `commander` role:** ADR-005 already rejected it; nothing here needs it.
- **Auto-trust any folder for her:** the owner's trust decision is per folder; only the one they answered is repeated.

## Consequences
- Every hub with the keeper on runs one Lysica process on one node at all times (one PTY, one MCP server process).
- Killing her from her terminal no longer stops her: she is back within seconds. To stop her, the owner uses Sleep.
- A Lysica that exits as soon as she starts is tried three times in a minute, then backs off (5 s doubling to 5 min),
  forever, on the same session, until she stays up or the owner starts her afresh. Retired sessions accumulate on disk
  (one per duplicate or fresh start); the owner removes them from the list like any exited session.
- Every rule here that discards something was tried the other way in review and lost a conversation: giving up after
  N crash loops, forgetting a retired duplicate, keeping the oldest duplicate.
- A node older than this change has no `session.revive`: the keeper then starts her afresh (her conversation is lost
  once, as before).

**Wrong if:** with the keeper on and a ready account on an online computer, `GET /api/lysica` shows `session: null`
for more than a minute without a `keeper.reason`; or two Lysica sessions stay running on online computers; or her
session id changes after `DELETE /api/sessions/<her id>` while her account is ready.
