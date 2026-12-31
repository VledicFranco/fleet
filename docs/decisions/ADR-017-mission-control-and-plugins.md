# ADR-017 · The main page is one canvas, and an ability plugs into it as one package behind one contract

- **Status:** Accepted (2026-12-20, by the owner, «merge push to main asap too! so that others work on top of our ongoing refactor»); built at the owner's order of 2026-12-19, «refactor accordingly … dont stop until the full architectural vision you create is realized»
- **Date:** 2026-12-19
- **Decided by:** the owner; designed by an agent from the research below

## Context
- Exposing one health route from a new package changed 11 existing files (`git show --name-status 6071f57e`).
  `createServer` grew from 3 to 8 positional parameters in six days, and a page feature edits about ten closed lists
  (`Route`, `Dialog`, the top bar, the shortcuts, `viewCss`, `HubToBrowser`, the MCP server's calls, the charter).
- An uncaught exception stops the hub (`packages/hub/src/main.ts`), and during a canary two hubs run at once (ADR-006).
- Lysica's MCP server ships with her computer's release, not the hub's (`packages/node/src/daemon/extras.ts`).
- The provenance gate only records (`shadowGate`, `packages/hub/src/api/common.ts`), and her launch allows every
  `mcp__fleet` tool. Nothing yet stops text from outside from steering a write of hers.
- The map (2026-12-18) zoomed to one session after a live update, had no margin, and ignored a pinch that began on a
  card: React Flow 13 reads `padding: 0.08` as pixels and skips nodes without `measured`.
- No study we found shows a node canvas beating a list for supervising agents. Products that ship lead with what waits,
  grouped by state. A canvas item can be panned out of sight.

## Decision
1. **The canvas is the page.** React Flow fills the window and is never unmounted. Every other view is a panel over it
   with an address of its own. On a phone a panel is the whole screen. On a wide one what is small (a card, accounts,
   computers, connections) opens beside the canvas, and what is large (a session, Lysica, the list, the vault, the audit
   log) over it, on a shade.
2. **The canvas shows where; a fixed layer over it answers.** What waits for the owner, the fleet's status as icons with
   counts, the line to Lysica, and fit and zoom never move with the canvas. The tray steps aside while a panel is open,
   and its count stays. No decision exists only as a node. Cards keep their place: the zones are laid out by our own
   rules for a wide, a tall and a low screen (a phone on its side), and a hole is closed only when the zone has room.
3. **Six states, one look each** (`Tone` in `@fleet/protocol`): needs you, broken, working, done, quiet, not known. Each
   has its own shape, so it reads without colour. Filled means «act». Icons carry status; names stay words.
4. **A plugin is one package**, `packages/plugin-<id>`: `.` (its manifest, data only), `./hub` (what it does) and, when
   the common card is not enough, `./web` (its own card). The halves never import each other, as the hub and the node
   never do. `@fleet/plugin-kit` is the contract, and it grows by optional fields only. Adding one touches its package,
   one line in the hub's registry and one in its `package.json`, the same two in the page's when it has a `./web`, and a
   stand-in of its provider in `packages/fake-providers` for the tests. `G-PLUGIN` holds this.
5. **The hub drives; a plugin never acts by itself.** The host owns timers, back-off, deadlines, health, secrets, the
   connect form, routes, the audit and the cards' delivery. A plugin gives functions and is handed all it may reach:
   its settings, its own secrets, its own state, a clock, and a fetch limited to the hosts its manifest names. One that
   throws turns its own card red and nothing else. A library that holds a socket runs in a child process, with none of the
   hub's environment and under Node's permission model: it reads this release's code and cannot write a file or start
   another program. That holds a library's mistakes, not a hostile one: it still reaches every door open on this computer,
   the hub's own included, which takes whoever is inside for the owner (ADR-013). What guards against that is the version,
   pinned exactly and read before it changes.
6. **Cards are data** (`PluginCard`): a closed set of blocks the page draws at every size, so an old page, a new kind of
   card and a face that crashed all show something. Outside text is drawn as plain text, never as markup. Links are
   https, to the hosts the manifest names, or to any host when it says so (a meeting's link is the organiser's); then the
   host is written beside the button. A policy on the page lets no script run but its own.
7. **Plugins run only on the hub that holds the port**, and pause on standby: never two pollers or two sockets on one
   account. A connection that was starting each of the two times the hub went down by an error stays off, says so, and
   waits for the owner to try it again or for a new release.
8. **Lysica's tools come from the hub.** Her MCP server asks the hub for the list and passes calls on, so a new tool needs
   no node release. A tool returns `facts` the code computed (numbers, times, ids and states, never a sentence; the hub
   refuses one) and, apart from them, `words` other people wrote. Each connection has a level the owner sets: her words
   stay out, they go to the reader only, or Lysica may read them. The answer names every connection it does not speak
   for. Every call is audited by name. The level protects against accidents, not against a plugin that lies: its code is ours.
9. **No tool or action speaks for the owner**, and each plugin asks its provider for read access only. `ctx.fetch` can send
   whatever the credential allows, so the scope is the guard. Writing to people waits for decision cards and proof from
   the device (B-1, B-2).
10. **Summaries are written by a reader with no tools:** a hidden session of the official CLI on the owner's account
    (`--tools ""`, no MCP server), started by the owner's tap or by Lysica, for her at most 60 times a day. Nobody opens its
    terminal, and its text is in no event or log. It gets numbered messages and answers in one shape the hub checks; it may
    refer only to those numbers. Code decides who waits and since when, so a message can make a summary wrong but can never
    hide a person, forge a link or act.

**The first plugins:** Lysica's board (she puts cards on the canvas), Google Calendar (several accounts), Slack,
WhatsApp and GitHub.

## Alternatives rejected
- **Loading plugins at run time, or a marketplace:** every plugin is the owner's code in this repository. OpenClaw's 2026
  advisories show what open loading costs.
- **A folder per plugin in one package:** hub and page enter at different points, which breaks the door rule, and each
  plugin would inherit the others' dependencies.
- **One generic `plugin_call` tool:** it hides the real tool from the provenance gate and the audit log.
- **A process per plugin:** more than today's size needs; only what holds a socket gets one.
- **A layout library (elkjs, dagre):** the graph is a centre with zones. Stable places matter more than few crossings.
- **Slack's browser tokens, an agent driving WhatsApp Web, Baileys forks:** they carry the right to send, break often, or
  have been malicious.

## Consequences
- Levels move: plugins sit below the page, the page below the hub and the node (`docs/standards/architecture.md`).
- WhatsApp has no official way to read a personal account. Linking an unofficial client breaks its terms and can get the
  number banned: the owner accepts that on the connect form, or does not link.
- Chat text reaches the owner's Claude account only when a summary is asked for. Whether an employer's workspace allows
  that is the owner's call, per connection.
- A plugin that blocks the event loop still blocks the hub.
- *H-13 (2026-12-31):* the owner's objectives are a fifth zone, beyond the computers and not north of her. Measured over ten made-up fleets on windows of 1280 to 1920 px, beside her conversation: one column out there leaves the
  first look 89% of its zoom for one objective and for five; in two rows north of her one objective costs nothing, three or more leave 82%, and her board has to move. It is placed after all others and moves none of them. Wrong if:
  the owner looks for what the work is for above her, or a fleet they really have reads worse from the first look than it would with them north.

**Wrong if:** a new plugin changes a file outside what 4 names, the lockfile and the docs; or a message written by
someone else ever causes a write nobody asked for.
