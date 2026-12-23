# ADR-024 · Lysica's status tools answer states only; among the session tools, a worker's words come only through two fenced reads

- **Status:** Accepted for what the owner said yes to (2026-12-20, by the owner, «yes», to the plan of A-3 (#260) and its owner questions as it recommended: the commit lines leave `fleet_status`, and this decision with (a) and (b) of decision 5).
- **What the owner's yes covers:** the plan as the owner read it. What agents added after it is under «Added after the owner's
  yes: awaiting the owner's reading», below: it stands in the code, and binds nothing (Law 5) until the owner has read it.
- **Date:** 2026-12-20
- **Decided by:** the owner, for task A-3 (#260); the shape by the agents that planned and built it. Amends ADR-022, decision 4.
- **Amended by:** [ADR-031](ADR-031-the-owners-accounts-are-one-list-over-whoever-keeps-each.md), point 3 (accepted 2026-12-23 by Lysica): the name of
  an account of the owner's outside Fleet, and what it is for, pass the guard of decision 4 too (`fleet_connections`);
  and [ADR-029](ADR-029-what-the-supervisor-types-goes-only-where-the-screen-takes-it.md): what of hers goes in where decision 7 does not say.

## Added after the owner's yes: awaiting the owner's reading
Agents chose these in review after the owner's yes; the owner has not read them. The yes that takes A-3 to `main` covers them
only if its question names each. Points 2 and 3 widen what she sees past the plan as read; points 1, 4 and 7 narrow what she is
trusted with, may answer or reads as Fleet's own words. The numbers are the decision card's: its item 6, where N-7 met A-3, is in
ADR-025 «Consequences» (a worker's branch in her states-only answers, only in the form its node makes it; it widens).

**No point is undone by a line of its own.** They share code: 4 needs 1's header (without it her own MCP counts as one from
before A-3, whose every fetch shows her every question, so 4 would refuse nothing). An owner who does not want one names it, and an agent rebuilds A-3 without it and has it reviewed again
before it goes to `main`. This whole decision is undone by reverting the commit that brought it.
1. **The `x-fleet-mcp: states-only` header** her MCP sends on every call to the hub (the plan promised no new wire element), and
   what the hub does without it: the fleet's state it serves her then counts as outside text (`fleet.read.unfiltered`,
   decision 1), once a conversation. So while her computer runs an MCP from before A-3, a conversation of hers counts as `untrusted`
   from its first status or first tool that names a session, a node or an account.
2. **The read of her held suggestions to a session the fleet no longer lists** (decision 3): fenced and counted, as every such read.
3. **The guard's width:** the owner's question called what is left of names and folders «slug-shaped»; what passes the guard is
   wider, sentences with spaces included (decision 4), and A-2 closes or accepts that gap as ADR-007 words it, not as the
   question put it.
4. **A yes only to a question she was shown** (decision 7), by an answer or by keys, checked by the hub alone. Without it, A-3 would
   be worse than what it replaced: her status showed a pending question whole, and no longer does. It costs her one read before
   each yes, and that read counts as outside text: after it her conversation is untrusted until a fresh start, so once A-2 enforces
   the gate such a yes comes to the owner.

(Point 5, which kept every key, prompt and handoff of hers away from the screens a session starts at, was taken out before this
reached `main`, and built later as A-23: ADR-029.)

7. **Where H-9 met A-3** (decision cards came on 2026-12-21, after the yes): `fleet_card` gives a card's question, its options' labels
   and an asking session's name the guard withholds only inside the fence, no longer among Fleet's own words, and tells the option
   chosen by its id alone (decision 3); and what a release changed she takes from a note only as quoted news that fits the status
   (decision 6). It costs her matching the chosen id to its label inside the fence.

## Context
- Until A-3, `fleet_status`, `fleet_list_sessions` and `fleet_wait` told each session's last prompt, its last answer (500
  characters), the question it asks (what the call would do, and the tool's name, which a repository's `.mcp.json` chooses for an
  MCP tool) and its limit line; `fleet_status` also told the live release's commit subjects, what a node printed when its update
  failed (`rollout.nodes[].detail`) and the words of each suggestion that waits; `fleet_probe_usage` the `/usage` panel's reset
  times as it words them (`git show 7e12814d:packages/mcp/src/tools.ts`, `brief()`).
- So the provenance gate counted the three status tools as reading outside text (`packages/hub/src/rules/supervisor-gate.ts`), and
  one overview left her conversation `untrusted` until its next fresh start (ADR-007, «Expect a high hold rate»). The hold rate
  measured polling, not exposure.
- A session's name and folder can be words too. A task's folder is among the words she files it with (`TaskInfo.integrity`,
  `packages/protocol/src/model.ts`), a session is named after its folder unless given a name (`packages/node/src/daemon/daemon.ts`),
  a folder is resolved through its links (`packages/node/src/workdirs/cwd.ts`), and the hub took any name she gave at a spawn.
- E-1 already fenced outside words in `fleet_events`: a label, then one JSON line each between two marks made for that answer (ADR-020).

## Decision
1. **One list, in the contract.** `STATES_ONLY_TOOLS` (`packages/protocol/src/supervisor.ts`) names the fleet tools whose answer
   holds states, counts and identifiers only: the three status tools and the tools that act. The hub's gate counts exactly those,
   and the board's two (whose answers are that plugin's), as steering nothing. It counts them by their names, so a server that
   does not say it answers states only (`x-fleet-mcp`, below) is read as one from before A-3: the fleet's state the hub serves it
   counts as outside text (added after the owner's yes, point 1). `packages/mcp/src/states-only.test.ts` feeds each of
   them planted words in every string field of the schemas it walks (the protocol's records; the hub's info, a TypeScript type, by
   hand) and fails when one answers with them, or when a name of the list is neither fed there nor named with why its hub answers
   for it. It plants twice: markup the guard (4) withholds, then a slug that names its field, which the guard lets through and
   which may come out only at a session's name and folder. A string field a schema gains later is planted until it is named
   there with a reason; a field added to a type set by hand is not.
2. **States only.** A session is told by its ids, states and counts; the tool its question asks for only by Claude Code's own name,
   as `an MCP tool`, as `the network` where the sandbox asks (Fleet's own words, never which website) or as `a tool` (`askedTool`: a
   closed list, so a tool Claude Code adds later fails safe); its limit by its time.
   A release's rollout is each node's state, its changes `total` and `dropped`; a suggestion its id, session and time;
   `fleet_probe_usage`'s usage its figures and times.
3. **Two fenced reads.** Among the session tools, a worker's words come only through `fleet_last_message` (its last prompt and
   answer, the whole question, her suggestions to it, a withheld name or folder; her suggestions to a session the fleet no longer
   lists too, by its id) and `fleet_read_screen` (a row a line): Fleet's own JSON first, then, under a label that says they are
   data, one JSON line each between two marks made for that answer (`packages/mcp/src/fence.ts`, which `fleet_events` shares).
   Both are still counted as reading outside text. A decision card's question and labels (`fleet_card`, H-9), which whoever made
   the card wrote, stand in the same fence, and so does an asking session's name the guard (4) withholds (added after the owner's yes,
   point 7); the hub's record of how it ended comes first, in Fleet's own words. No answer on a card
   counts as a read of a worker's question: decision 7 asks for that read whatever the owner chose.
4. **Names and folders are identifiers, through one guard.** A states-only answer shows a session's name and folder through
   `asIdentifier`: as they are, or null (withheld) when empty, past 64 characters (a name) or 260 (a folder), or holding a control,
   format, invisible (default-ignorable, such as a variation selector), private-use, unassigned or line character, `<` or `>`, or
   one that looks like them (a fullwidth or small one, one Unicode's confusables data maps to them, an angle bracket). The rule is
   about form, never meaning: any name or folder with no control, markup or invisible character passes, sentences with spaces
   included (a folder, or the name a node gives after it). The hub refuses a name the supervisor gives a session
   unless it is a slug (`NAME_BY_SUPERVISOR`: a letter, then letters, digits, `_`, `.` or `-`, at most 64); the owner's names stay free.
   A session she starts without a name is named by its node after its folder's last part, so that name says what the folder says
   (ADR-007, «Names and folders that pass the guard»).
5. **Amends ADR-022, decision 4**, in two places: (a) a suggestion's held-back words are read with `fleet_last_message`, of its
   session, no longer with `fleet_status`; (b) a session's name and folder show in the trusted status as identifiers through (4), so
   a task's folder shows as its worker's folder. A task's objective and output stay `fleet_task_brief`'s alone.
6. **What the live release changed is counted, never quoted.** «What changed?» starts from `fleet_status`: which release is live
   and how many changes it brought. What they were comes from a note of Fleet's that fits that (the same release, as many
   changes), in her conversation or found with `memory_search`; else from a worker that reads `git log <previous>..<release>`, and
   its reply. The note is quoted news, never proof: anyone can type one (H-9).
7. **A yes only to a question she was shown** (added after the owner's yes, point 4 above). *(2026-12-22: what of hers goes at any
   other screen, and at a permission the hub holds no words of, is ADR-029's.)* Her status tells that a question waits
   and for which tool, never what it would run. So while a session asks for a permission the hub holds the words of, the hub takes
   her answer of 1 or 2, and any keys of hers but Esc alone, only when the question is the one (same tool, words and `at`) that a
   read that counts last served her (`packages/hub/src/rules/asked.ts`, `blindRefusal`): `GET /api/sessions/:id/asks`, the route
   `fleet_last_message` alone calls for the question it fences; or, for an MCP from before A-3, the fleet's state served without
   `x-fleet-mcp` (`GET /api/fleet`, `POST /api/sessions/:id/wait`), which its every tool that names a session fetches, so with such
   an MCP no yes is refused as unread, as before A-3, until her computer updates. Refused (409), nothing is typed and the
   provenance gate counts no write. Her yes goes to the node with the question it was judged by, and the node's check that this is
   still what the session asks, which was there before, refuses it otherwise. What was served is kept in the hub's memory for her
   current conversation only (`packages/hub/src/api/shown.ts`); when it is forgotten, so that she reads it again, is listed in
   [`docs/spec.md`](../spec.md) (`POST /api/sessions/:id/answer`). Her no is always taken, and nothing of the owner's is held
   to it. It is a record that her MCP fetched the words, not proof that the model read them. Everywhere else her keys, prompts and
   handoffs went as before A-3, until ADR-029 said where they go (superseded by it, 2026-12-22).

## Alternatives rejected
- **Folders out of the status, names kept:** a name is its folder's unless given one, so that hides nothing; and a folder is what she
  needs to place work, which a counted read would make her pay for with her trust.
- **Keep how far her conversation was trusted when she named a session, and withhold names written while untrusted:** about four
  hours more and a field on every session, for the shadow weeks only: once A-2 holds a spawn or a task from an untrusted
  conversation for the owner's card, each name she gives then is witnessed. Its pattern exists (`WrittenWith` on tasks).
- **A folder as its root and the rest:** the root is already in `nodes[].roots`, and the rest is exactly the words in question.
- **No `at` in the status:** `at` is optional when she answers, so the status's `at` stops no yes without a read, and a yes without
  `at` loses the check that the question did not change (409). Decision 7 stops such a yes.
- **Any yes from a request without `x-fleet-mcp`** (an MCP from before A-3, whose reads count as outside text anyway): a client
  that only answers would then say yes with no read of the question counted; the fleet's state served to it is such a read, so
  it decides, as `/asks` does. That tells such a client from an older MCP, not a question read from one unread: the older MCP fetches
  that state in the call that says yes (decision 7).
  **Refusing every such yes** sent the owner each worker's question for as long as her computer
  ran an older MCP, and told her to read with a tool that, there, never calls `/asks`.
- **Her MCP remembering what it showed her, and refusing a yes itself:** no hub change, but a check inside her own client, which any
  other client with her API token skips; who may do what is the hub's to decide (D-3).
- **The words with a mark instead of left out:** a mark is one more sentence the same model must obey (ADR-022, «Alternatives
  rejected»). Left out of the status, they need no obedience; the reads that keep them are counted.
- **The hub answering the supervisor states only, now:** every route that answers her a session or an account, and a new route for
  the words: a hub change of its own size, beyond A-3. It is the fix named for the first gap below.

## Consequences
- An overview, a list or a wait through A-3's MCP no longer leaves her conversation untrusted; a worker's words still do, through
  the two reads (or `memory_search`, whose hits hold its replies), so the gate's hold rate measures real exposure. She calls more:
  «wait, then `fleet_last_message`» is her loop.
- Three gaps go to ADR-007 «The gate's known gaps», for A-2 to close or accept by name: **her MCP may be older than the hub** (it
  runs the code on her computer's disk, `packages/node/src/daemon/launch.ts`, until that computer updates; on one that runs from a
  checkout, until the owner updates it; the hub fails closed: the fleet's state it serves a call without the `x-fleet-mcp` header
  counts as outside text, `fleet.read.unfiltered`, once a conversation, and each `gate.shadow` audit says whether the MCP that wrote
  sent it; what remains is that the header is a record, not proof), **a yes without reading the question** (closed by decision 7 for
  a question the hub was told of, once her computer runs A-3's MCP: with an older one it stops none;
  what remains is named in ADR-007), and
  **names and folders that pass the guard** (any with no control, markup or invisible character, sentences with spaces included:
  a folder, or the name a node gives after it; `states-only.test.ts` pins that such a sentence passes).
- A name or folder the guard withholds shows as null in her status: one of the owner's names with `<`, `>`, a control, a format
  or an invisible character (an emoji written with a variation selector among them), or a letter Unicode lists as looking like `<` or
  `>` (ᐸ and ᐳ in Canadian syllabics); a name past 64 characters, such as the one a node gives an unnamed session whose folder's last part is past 59 (it adds
  `-` and four characters of the id); a folder past 260. She uses the id, and learns the name or folder with `fleet_last_message`, a
  counted read.
- The digest says `an MCP tool` where it printed such a tool's name (A-17).
- Out of scope: `fleet_workstream`'s outside entries are marked, not fenced; `memory_search`'s hits, a worker's replies among them
  word for word (its `hook.Stop` episodes, `packages/hub/src/memory/episodes.ts`), are labelled with their integrity, not fenced;
  a plugin's words are labelled, not fenced. The gate counts all three as reading outside text.

**Wrong if:** `npm test -w @fleet/mcp` passes while a tool of `STATES_ONLY_TOOLS` answers with a word of a planted worker record
(`packages/mcp/src/states-only.test.ts`), or `fleet_status` names a commit subject of the live release, or a fact Lysica keeps
after a `GET /api/fleet` without `x-fleet-mcp: states-only` is stored more trusted than `untrusted` (`packages/hub/src/api/gate.test.ts`),
or the hub asks a node to type a yes of the supervisor's (an answer of 1 or 2, or keys other than Esc alone) to a question it holds the
words of and no read that counts served her since her conversation last started fresh (`packages/hub/src/api/asks.test.ts`).
