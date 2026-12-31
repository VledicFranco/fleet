# ADR-021 · A domain is described in one JSON file the hub reads when it starts, and a session belongs to the domain of its folder

- **Status:** Accepted (2026-12-22, by the owner, «yes to all», to a list that asked «Accept design decisions ADR-020 to 023 and 025, but connect no outside webhook until A-2 is enforced»)
- **Before that:** accepted on 2026-12-20 by the agent the owner let drive this goal while they slept («you are authorized to
  run full autonomous […] merges, pushes, deploys, and drive EVERYTHING»). The yes does not say that the owner read this text.
- **Date:** 2026-12-20
- **Decided by:** an agent, for task A-14 (#270)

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
   written twice, a `\` of a path not written `\\`, a folder that starts with `//` and a `FLEET_DOMAINS` that names no file
   are mistakes. No file at the default path is not.
4. **A name nobody has yet is a warning:** a computer, an account, a secret. So is a secret whose name
   is kept for a plugin (`isPluginSecret`), which no session is ever given; and a folder that its computer, asked when it
   is connected, does not have or resolves to another path, one written as no computer Fleet knows writes paths (`/c/code`
   when all run Windows; nobody is asked), and a session on record in another domain than the file gives its folder now.
   A folder around a root of its computer (`/home/me`, with `FLEET_ROOTS=~/code`) is right and not asked about: asked, the
   computer would only say that no session runs in the folder itself.
   A computer is asked about one folder at a time, those on a server last, and about no other until it answers: a server that
   is off takes it 20 s or more. Past 5 s over one folder the warning is the one it is still looking for; one that answers, but
   so slowly that 30 s do not do for all of them, is said to be slow, and no server is blamed. Without a computer's name, a
   folder is on none only when every one asked said so.
   All of them, as of now, are in `GET /api/domains`; the log of a hub that starts to serve has the computers and accounts
   it has never seen (no computer is connected yet to be asked).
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
   A container that has a folder mounted from Windows or macOS reports Linux: case counts there, and point 10 makes it safe.
10. Links are not followed in the file: it holds the real path, and a link gets the warning of point 4 with the path to write.
    So does a Windows short name (`BAKERY~1`), and on Linux a wrong capital: the computer gives every folder in the one
    spelling the disk has (`node/src/workdirs/real-path.ts`). On Windows that is what `fs.realpathSync.native` says (the
    plain one leaves short names). In a container, that call repeats what it was asked of a folder mounted from Windows,
    capitals and short name alike: a name its own folder does not list is replaced by the one listed for the same file.
    A folder on a server is `\\server\share`, never `//server/share`. One on a mapped drive keeps its drive (`Z:\work`)
    where the native call says the drive's path on its server: `cmd.exe` cannot run there, and `npm run` in such a session
    would run in `C:\Windows` and report success.

**A session**

11. `SessionInfo.domain` is the id, optional. The hub works it out from the folder the computer resolved and writes it over
    whatever the node reports; a request cannot name one. The node is not told.
12. **No domain's folder: `default`**, the built-in domain that has what no domain lists. Without a file that is
    everything, as today (AC-2). `default` is not in the file, nor in the lists of domains.
13. Only workers have one. Lysica works for all domains, and login and probe sessions for none: theirs is absent.
14. **The domain follows the conversation.** Once its computer has reported a session in a domain of the file the hub records
    it (`db.state('domains.sessions')`: session id → `{domain, nodeId, at}`, with a `session.domain` event) and it stays,
    whatever the file says later, through a handoff, a revive and a resume; a fork, when Fleet has one, takes its parent's. A new conversation
    (a task's next worker too) follows the file as it is. A session in `default` is not recorded: it joins a domain when the
    file first lists its folder; while its computer is away that is shown and not recorded, since the computer may come back
    under another name.
    The record goes when the session is removed. A hub on standby records nothing.
15. **Only the owner undoes a record,** one a mistake in the file made: `DELETE /api/sessions/:id/domain` (owner only, audited
    `domain {from, to}`, the two written together or not at all) drops it, and the file decides as for a new session. It names no
    domain: which one a session has always comes from the file and its folder, or A-15 would hold a session to folders its own is not among.

**What is shown**

16. `GET /api/fleet` and `/ws` carry each session's `domain` and `domains: {id, name}[]`; `fleet_list_sessions` and
    `fleet_status` show both to Lysica. `GET /api/domains` (owner only: it names secrets she may not know of) has the whole
    of it with the file's path and the warnings. The page, once there are domains, says a worker's domain by its name on its
    card, row and panel («No domain» for `default`, and the id itself for one `domains` does not have); not yet the warnings and the way back of point 15 (Consequences).

## What the next tasks take from it
| Task | It reads | It adds, as optional keys or fields |
|---|---|---|
| A-15, the walls | the session's domain and that domain's lists; the role first, since Lysica has none; a worker without one is in `default`, and an id the file no longer has has nothing; a domain in doubt is `default` (below) | the code host's identity and the browser profiles of a domain; on `SpawnParams`, the folders a node holds a session to |
| H-16, the map | `domains` and `domain` from the fleet; a domain's accounts from `GET /api/domains`; an empty list is today's map; an unknown id is shown as it is | nothing for sessions and accounts. Workstreams can be grouped only once their `domain` is an id of the file, which it is not (the last row): H-13, H-16 and V-13 need that change first (*made by H-13, 2026-12-31*). *Also since H-13:* a task has its session's domain, else its folder's, as the hub answers for one; an objective's card, a task's and an objective's page name theirs once there are domains |
| E-5, connections | the id, checked against the list when one is added | the id on the connection's own record, its one home; `tools` and `channels` in the file are for what has no record in Fleet |
| A-18, knowledge; A-19, contacts; A-21, workstreams | the id, copied from the session when a note is written: the session's own record goes with the session | the id on their records; «general» is a mark of its own, never a domain. A workstream has a `domain` already, which is a label in free words (up to 40 characters, checked against nothing): one that should be an id of the file is a change of its own. *Since H-13 (2026-12-31)* it is one: the hub refuses any other word, the owner and Lysica set it, and a label from before stays until an id takes its place. As Lysica may change it, also after she has read outside text, it groups and shows, and nothing is ever decided by it: no wall of A-15's, no permission, secret or folder |

A-15 must refuse more than a foreign folder: a session started in a folder that has another domain's folder inside it
(a parent nobody lists, such as the home folder, included) can read that one. The deepest-wins rule neither causes nor cures this.

**A domain in doubt is A-15's to settle before it opens anything.** This ADR has no rule for one: when an inner folder is
misspelt in the file, or is a link, its sessions get the domain around it (the bakery's become home's) with nothing but the
warning of point 4, and behind walls that would open home's accounts and secrets to them. So A-15 adds:
- When a computer connects, the hub asks it for the real path of each folder the file lists (`workdirs.resolve`, as for the
  warnings), and matches its sessions against the answers.
- An inner folder without an answer leaves the domain around it in doubt on that computer: its sessions there count as `default`.
- A folder that does not exist there raises no doubt: no session runs in it. One misspelt into a name no folder has looks the
  same, so for that mistake the warning stays the only sign.
- A domain recorded before this check is checked again.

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
- **A record nobody can undo:** simpler, but the natural way to write the file, one domain at a time and the broad folder
  first, would leave every session of that moment in the wrong domain until it is removed, its conversation with it.
- **Worked out from the folder each time:** nothing to store, but an edit of the file would move a running conversation, with
  all it has read, to the other side of a wall. A Kubernetes object never changes namespace either.

## Consequences
- Nothing is enforced yet: until A-15 a domain is a label, and the file is as safe as `secrets.json` beside it. A worker running as
  the same user on the hub's computer can edit it.
- A session that ran in the wrong domain has read what that domain may read. Taking the record back moves the conversation as
  it is; when that matters (A-15), the cure is a new session.
- Putting the file right moves no session by itself: each is a call of its own, for the owner to make knowing what it has read.
- **A-14 is not finished by the hub alone.** AC-3 asks for a session's domain on the page too. The page (mission control,
  ADR-017) now says a session's domain by its name on its card, its row and its panel once there are domains (AC-3, the
  page's half). Still to build there, with a test: the warnings with the way back of point 15.
- On Windows a folder on a mapped drive has two names, `Z:\work` and `\\server\share\work`, and nothing joins them: the file
  writes the one `FLEET_ROOTS` has, since a session runs only inside those. A session in the second one, on a computer whose
  roots have it, starts where `cmd.exe` cannot run, as before this ADR. One folder mounted twice in a container has two names
  in the same way, each real there: a session started through the one the file does not write is in another domain, and no
  warning says so.
- A mistake in the file keeps the hub down at its next start, which may be hours after the edit. AC-1 asks for that; nothing
  checks a file before then.
- The keeper is not released with the hub: until it is updated too, a refused file still sends the hub back to an older
  release, and one from before this ADR starts without domains.
- An older hub refuses a file with a key of a newer release. Going back past such a release means taking the key out.
- A session started before this release keeps the spelling it was started with: its transcript is found by it. When that is
  another than the disk's, the file's folder does not match it: other capitals on a computer that reports Linux, and on
  Windows a short name, which the call used until now leaves as it is (`BAKERY~1`).
- A new computer name (a host name that changes with the network) loses its `node` folders, with a warning: set
  `FLEET_NODE_NAME` on a computer the file names.

**Wrong if:** a session's domain differs from what the file said when its computer first reported it in a listed folder, or
when the owner last took its record back; one folder has two spellings in what a computer reports (a mapped drive and its
server's path, and a folder mounted twice, aside); a folder on a server that is off holds up anything else on its computer;
whether a file is refused depends on which computers are connected; a file with a mistake ends, with a keeper of this
release, in an older hub running; or A-15, H-16, E-5 or A-18 has to change, not add to, `Domain`, `DomainsFile` or
`SessionInfo.domain`.
