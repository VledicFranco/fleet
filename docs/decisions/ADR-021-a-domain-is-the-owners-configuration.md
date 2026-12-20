# ADR-021 · A domain is described in one JSON file the hub reads when it starts, and a session belongs to the domain of its folder

- **Status:** Accepted (2026-12-20, by the agent the owner let drive this goal while they slept; the owner has not read it yet)
- **Date:** 2026-12-20
- **Decided by:** an agent, for roadmap task A-14 (#270)

## Context
- The owner lives several lives (jobs, side businesses, the home). The walls (A-15), the map (H-16), connections (E-5),
  contacts (A-19) and the knowledge base (A-18) each need to know which folder, account or secret belongs to which.
- A session's folder reaches the hub with its links already followed by its computer (`node/src/workdirs/cwd.ts`), and the
  tasks' one-writer rule already compares folders as text, ignoring case on Windows and macOS (`hub/src/rules/tasks.ts`,
  `sameFolder`).
- `JSON.parse` does not always say where a mistake is (`{"a": x}` and an empty file: no line, on Node 26), says nothing about a
  wrong value, and of a key written twice keeps the last one silently, which
  [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259#section-4) allows. A reader that gives every value its line and refuses a key
  written twice took 55 lines when tried for this ADR.
- Three failed starts of a hub within two minutes make its keeper give the release up for the one before it, then for the
  checkout (`keeper/src/rules.ts`, `crashLoop`). A hub that refuses a file would be taken for a broken release.
- A node keeps and reports the session record; one of an older release drops a field it does not know, and so does an
  older hub that rewrites what it remembers of a session (`hub/src/fleet/recall.ts`).

## Decision
**The file**
1. One JSON file, `FLEET_DOMAINS`, by default `<FLEET_HUB_DATA>/domains.json`: beside the hub's other data, so a container
   needs no new setting. The owner writes it; nothing in Fleet does, and no route changes it.
   ```json
   { "domains": [
     { "id": "bakery", "name": "The bakery",
       "folders": [{ "path": "/home/me/code/bakery" }, { "path": "D:\\work\\bakery", "node": "desktop" }],
       "accounts": ["team"], "secrets": ["bakery-shop"], "tools": ["github"], "channels": ["bakery-chat"] },
     { "id": "home", "name": "Home", "folders": [{ "path": "/home/me" }], "accounts": ["mine", "team"] }
   ] }
   ```
   The shape and every refusal are `DomainsFile` in `packages/protocol/src/domains.ts`.
2. **What is not listed is not had;** a list left out is an empty one. An account, secret, tool or channel may be listed by
   several domains, a folder by one.
3. **A mistake stops the start.** The hub prints `<file>:<line>: <what>` for every problem it finds (a syntax error hides
   the rest) and exits with `HUB_EXIT_REFUSED` before it opens a port or its database. Its keeper then tries the same release
   again, at most 30 s apart, until the file is right, and never goes back to an older one. A key Fleet does not know, a key
   written twice, a `\` of a path not written `\\` and a `FLEET_DOMAINS` that names no file are mistakes. No file at the
   default path is not.
4. **A name nobody has yet is a warning:** a computer, an account, a secret. So is a folder that its computer, asked when it
   is connected, does not have or resolves to another path. All of them, as of now, are in `GET /api/domains`; the log of a
   hub that starts to serve has the computers and accounts it has never seen (no computer is connected yet to be asked).
   Tools and channels have no registry yet: their names are kept and not checked.
5. **It is read once, when the hub starts.** A change takes effect at the next start, all of it at once.

**A domain and its folders**

6. `id` is what everything refers to and never changes; `name` is only shown. An id is not given to another life later.
7. A folder is a full path, with everything inside it. `node` is the name of the one computer it is on (`FLEET_NODE_NAME`);
   without it, the folder is the domain's on every computer that has that path. No `~`, `..` or `*`.
8. **The deepest folder wins** when one domain's folder is inside another's. **The same folder in two domains is refused**
   (AC-4), also when one names a computer and the other does not.
9. Paths are compared as text (`folderKey`): `\` is `/` on Windows only, a `/` at the end or twice does not count, accents
   are compared in one form, and case is ignored on Windows and macOS (by the system the computer reports). In the file
   itself case never tells two folders apart, so that whether it is right does not depend on which computers were seen.
10. Links are not followed in the file: it holds the real path, and a link gets the warning of point 4 with the path to write.

**A session**

11. `SessionInfo.domain` is the id, optional. The hub works it out from the folder the computer resolved and writes it over
    whatever the node reports; a request cannot name one. The node is not told.
12. **No domain's folder: `default`**, the built-in domain that has what no domain lists. Without a file that is
    everything, as today (AC-2). `default` is not in the file, nor in the lists of domains.
13. Only workers have one. Lysica works for all domains, and login and probe sessions for none: theirs is absent.
14. **The domain follows the conversation.** Once a session is in a domain of the file the hub records it
    (`db.state('domains.sessions')`: session id → `{domain, nodeId, at}`, with one `session.domain` event) and it stays,
    whatever the file says later, through a handoff, a revive and a resume; a fork, when Fleet has one, takes its parent's. A new conversation
    (a task's next worker too) follows the file as it is. A session in `default` is not recorded: it joins a domain when the file first lists its folder.
    The record goes when the session is removed. A hub on standby records nothing.

**What is shown**

15. `GET /api/fleet` and `/ws` carry each session's `domain` and `domains: {id, name}[]`; `fleet_list_sessions` and
    `fleet_status` show both to Lysica. `GET /api/domains` (owner only: it names secrets she may not know of) has the whole
    of it with the file's path and the warnings.

## What the next tasks take from it
| Task | It reads | It adds, as optional keys or fields |
|---|---|---|
| A-15, the walls | the session's domain and that domain's lists; the role first, since Lysica has none; a worker without one is in `default`, and an id the file no longer has has nothing | the code host's identity and the browser profiles of a domain; on `SpawnParams`, the folders a node holds a session to |
| H-16, the map | `domains` and `domain` from the fleet; a domain's accounts from `GET /api/domains`; an empty list is today's map; an unknown id is shown as it is | nothing |
| E-5, connections | the id, checked against the list when one is added | the id on the connection's own record, its one home; `tools` and `channels` in the file are for what has no record in Fleet |
| A-18, knowledge; A-19, contacts; A-21, workstreams | the id, copied from the session when a note is written: the session's own record goes with the session | the id on their records; «general» is a mark of its own, never a domain |

A-15 must refuse more than a foreign folder: a session started in a folder that has another domain's folder inside it
(a parent nobody lists, such as the home folder, included) can read that one. The deepest-wins rule neither causes nor cures this.

## Alternatives rejected
- **YAML, TOML or JSON with comments:** kinder to write, but a dependency or a dialect for one file. `jsonc-parser` gives
  positions; the 55 lines do too, and refuse the key written twice.
- **The hub's database and a page to edit it:** no file to place, but the walls would be one request away from whoever holds
  a credential. The file can still become what an owner-only route writes.
- **Refusing a folder inside another domain's:** simpler to explain, and walls that never overlap. But one life's
  repositories are often kept in a folder inside another's; refused, the owner would list every repository beside it, and
  each new one would fall to `default` unnoticed. Longest match is what
  [nginx](https://nginx.org/en/docs/http/ngx_http_core_module.html#location) does with prefixes. AC-4 is read as the same folder listed twice.
- **Following links when comparing,** as [git's `gitdir:`](https://git-scm.com/docs/git-config#_conditional_includes) does on the computer itself: the hub would have to ask each
  computer, so a session's domain would depend on which were connected.
- **Reading the file again when it changes,** or on request, keeping the old one if the new one is wrong, as
  [Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/configuration/) does: the right next step if restarting proves a nuisance; it changes no shape.
- **Warning about an unknown key** instead of refusing: friendlier to an older hub, but `"secrts"` would be an empty list that
  nobody sees until A-15 needs it.
- **The session's domain kept by the node,** as its browser and spawn id are: an older node would lose it, and a wall's word
  should not come from the side it walls in.
- **Worked out from the folder each time:** nothing to store, but an edit of the file would move a running conversation, with
  all it has read, to the other side of a wall. A Kubernetes object never changes namespace either.

## Consequences
- Nothing is enforced yet: until A-15 a domain is a label, and the file is as safe as `secrets.json` beside it. A worker running as
  the same user on the hub's computer can edit it.
- A mistake in the file keeps the hub down at its next start, which may be hours after the edit. AC-1 asks for that; nothing
  checks a file before then.
- The keeper is not released with the hub: until it is updated too, a refused file still sends the hub back to an older
  release, and one from before this ADR starts without domains.
- An older hub refuses a file with a key of a newer release. Going back past such a release means taking the key out.
- A new computer name (a host name that changes with the network) loses its `node` folders, with a warning: set
  `FLEET_NODE_NAME` on a computer the file names.

**Wrong if:** a session's domain differs from what the file said when its conversation started (or first had its folder);
whether a file is refused depends on which computers are connected; a file with a mistake ends, with a keeper of this
release, in an older hub running; or A-15, H-16, E-5 or A-18 has to change, not add to, `Domain`, `DomainsFile` or
`SessionInfo.domain`.
