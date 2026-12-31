# @fleet/hub

`fleet-hub`: the one server everything meets at. It serves the web UI, holds the registry of nodes, accounts and
sessions that nodes report, relays terminals to browsers, answers the REST API the browser and the supervisor use, keeps
the event and audit log, moves a session to another account when its own runs out, and keeps Lysica, the commander and
the fleet's only supervisor, awake, with her studio and voice on the owner's Gemini key (ADR-005, ADR-008). Under
`fleet-keeper` it serves the connections the keeper hands it, takes part in canary releases and rolls them out to the
nodes (ADR-006). It keeps the owner's vault of non-Claude secrets and the grants that let a session read some of them
(ADR-010), knows the owner's domains and which of them each worker is in (ADR-021), and reports the health of the master's MongoDB and Postgres with pgvector when configured (ADR-012). It runs the
plugins: what they read in the owner's accounts elsewhere becomes cards on the page and tools for Lysica (ADR-017). What happens
outside Fleet comes in through one door and waits for Lysica to decide (ADR-020). What is asked of the owner is one decision card,
answered in one tap, and whoever asked hears the answer (H-9); what they make a rule of is then done within its limit and not asked (H-10). Level 4
([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol`, `@fleet/gemini`, `@fleet/vault`,
`@fleet/memory`, `@fleet/embed`, `@fleet/harness`, `@fleet/datastores`, `@fleet/plugin-kit`, the `./hub` half of every plugin
(in `plugins/registry.ts` alone) and `@fleet/web` (to find the built UI), never `@fleet/node`.

## Interface
- The process: `bin/fleet-hub.mjs` → `src/main.ts`, configured by `FLEET_HUB_*` and the other variables in
  [`docs/spec.md`](../../docs/spec.md) «Configuration». Its surface is HTTP: the web UI, `/api/*`, `/ws` (browsers),
  `/ws/node` (nodes). Under `fleet-keeper` (`FLEET_KEEPER=1`, with an IPC channel) it does not listen on the public port:
  it serves the sockets the keeper passes it, listens on a private `127.0.0.1` port for the keeper's probe, and speaks
  the keeper channel (`@fleet/protocol`'s `keeper.ts`).
- `@fleet/hub` (`src/index.ts`), for tests and tooling: `Hub`, `createServer`, `Auth`, `loadSecrets`, `Db` and
  `TaskRunner`.

## Boundary
The hub never runs `claude` and never sees a Claude credential (P-3): it holds only its own secrets
(`<data>/secrets.json`: cookie key, node, API and owner tokens; no owner password, ADR-013) and, when set, `GEMINI_API_KEY`, which
it sends only to Gemini and never to a node, a session, an MCP config, a log or a response. Vault values leave it only
in the answer to a reveal or a read by a credential allowed it, and a session's vault token only in that session's
spawn; neither is ever in an event, an audit, a log or an error (ADR-010). It reaches nodes only
through the messages of `@fleet/protocol`, over the links nodes dial in. A plugin's code runs in this process, so one that
blocks the event loop blocks the hub; what it throws, hangs on or answers late stays in its own connection. It is handed all
it may reach (`plugins/connection.ts`), its secrets are in the vault closed to agents, and what it read and keeps is sealed
(its settings are not).

## Ports
SQLite through `node:sqlite` (`store/`), the WebSocket links (`ws`), the filesystem for the web UI's `dist/` and
Lysica's pictures (`<data>/lysica/media/`) and her persona file (`FLEET_LYSICA_PERSONA`, default `<data>/persona.json`), the vault through `@fleet/vault` (`<data>/vault.db`, its key in the OS keychain
or `<data>/vault.key`; unopenable: its routes answer 503 with why), MongoDB and Postgres through `@fleet/datastores` (`FLEET_MONGO_URL`, `FLEET_PG_URL`; opened lazily, a store down only makes `GET /api/datastores` say so), Gemini through `@fleet/gemini` (null without a key: those routes answer
503), the owner's domains file (`FLEET_DOMAINS`, default `<data>/domains.json`; read once, before anything is opened), their schedules and weather (`<data>/time-place.json`, read again as it changes), Open-Meteo's forecast (`time-place/open-meteo.ts`, behind the port `Forecast`; asked only with a place in that file, which it is sent), a plugin's provider through the `fetch` of `plugins/reach.ts` or, for a library that holds a socket, a child process
(`plugins/child.ts`), both led to one stand-in by `FLEET_PLUGIN_UPSTREAM` (tests), and the clock. The environment is read as
the hub starts: its own settings in `config.ts` (the `Hub` gets them as `HubConfig`), the abilities' in `parts.ts`, its
tokens and the names it answers to in `auth/`.

A feature that must remember something takes `db.state('<feature>', parse)` (`store/state.ts`, ADR-016): JSON by key, kept
across restarts and releases. Its shape grows by optional fields only, since two releases share the file; a value both
hubs of a release change is changed with `update`, in one transaction, never read on one and written back from what it read.
What must be written together, such as a change and its audit, goes in `db.atomic` (`update` is not called inside it).

`EventSource` (`events/port.ts`, ADR-020 §3) is the port of whatever brings outside events: a new source is its own folder that
implements it and one element of the list in `parts.ts`, never a change in `events/`. It runs only while this hub has the port
(`serve` and `standby` of `api/feature.ts`), as the plugins do.

## Domain
Who may do what (`rules/arbitration.ts`: the owner always; the supervisor never on login or probe sessions, never while
the owner types, only with the drive grant or, for workers, the owner's "Lysica drives every worker" switch), which
account takes over a depleted session (`rules/rotation.ts`: the most headroom, one that may still be empty last, also where it is Lysica's or a task's own; never one refused for its plan, `api/plan-ended.test.ts`), which accounts are at the owner's per-account session cap
(`rules/caps.ts`: running workers and supervisors plus starts not answered yet; `Hub.rpc` refuses a spawn, revive or
handoff onto a full account with a 409, every pick skips it, and a rotation it blocked runs once a place frees up),
what the supervisor may still spend (`rules/budget.ts`, V-4: its workers at once, its starts an hour and its studio
calls a day, from its own records in `store/budget.ts`; past one, a 429 that says when, or by what, a place frees),
whether an account has only enough left for what cannot wait (`rules/low.ts`: from 80 % of its five hours or 90 % of its week),
what a wait waits for (`rules/wait.ts`), and in which order
a release moves the nodes (`rules/rollout.ts`: least to lose first, the supervisor's node last), how far the supervisor's
conversation can be trusted when it writes (`rules/supervisor-gate.ts`: what it would hold is audited, with whether the MCP
server that wrote said it answers states only, and the write goes ahead; the fleet tools it counts as steering nothing are `@fleet/protocol`'s `STATES_ONLY_TOOLS`, the status tools among
them, and the board's two: A-3, ADR-024; by their names alone, so `api/common.ts` `countUnfilteredRead` counts the fleet's
state served to an MCP server that does not say so as outside text, `fleet.read.unfiltered`, once a conversation), what a failed read means for a plugin's connection and when it is tried again, which values a connection's form may
hold and whose words Lysica may read (`plugins/rules.ts`), what of a session's question may be written down
(`rules/asked.ts`: its `brief`, in the audit log and in the registry kept for a restart) and which yes of the supervisor's
the hub takes, by an answer or by keys (`blindRefusal`: only one to the question a read that counts, `GET /api/sessions/:id/asks` or an older MCP's unfiltered read, last served her, which `api/shown.ts` keeps: A-3), which of her keys, prompts and handoffs it sends on, by what the session's node last told it shows (`keysRefusal`, `promptOfHersRefusal`, `handoffRefusal`: A-23, ADR-029; the node looks again as it types), and what a spawn may
ask of the vault and a browser (`rules/vault.ts`: secrets that exist, the supervisor only those open to agents; one
live session per browser profile per node; a name the supervisor gives it is a slug, `@fleet/protocol`'s
`NAME_BY_SUPERVISOR`, checked in `api/sessions.ts`: A-3). The credential decides the actor (`auth/`): the cookie and owner token are
the owner, the API token is always the supervisor; a session's vault token (`vault/`) opens `GET /api/vault/session/:name`
and nothing else, and a sender's signature (`webhook/`) `POST /api/webhooks/:origin` and nothing else. What an outside event may
hold, how many wait and who may change a decision is in `events/rules.ts`. Which of the owner's domains a folder is in
(`domains/match.ts`: the deepest one around it) and that a session stays in it whatever the file says later, unless the owner
lets the file decide again (`domains/sessions.ts`; `ofFolder`, the domain a folder is in now, for a new session and for a task that has none, H-13). Whether a session whose work a restart of its computer cut goes on by itself, the
owner is asked, or it is left (`cuts/rules.ts`, ADR-035: once for each cut; a second within the hour, or one after a cut they had not said yes to, is the owner's).

## Inside
Components behind their `index.ts`, in one direction: `errors.ts`, `given.ts` (a text and an id a request gave, or its 400; also on `@fleet/memory`'s secret filter), `capped.ts` (an answer from outside read up to a size) and `rules/` ← `store/` (with `grants.ts`, sessions' vault
grants, `profiles.ts`, the browser profiles on record, `budget.ts`, what the supervisor spent, and `outside.ts`, the outside events), `auth/`, `domains/` (the owner's
domains, ADR-021: `file.ts` the file read or refused, `match.ts`
a folder's domain, `sessions.ts` each session's, recorded once its computer reports it, `warnings.ts` what the file names that Fleet does not
have, `ask.ts` a computer asked about one folder at a time) ← `lysica/` (her
charter, the owner's persona file, finding her session, what keeps her awake, the words she is told a release in, the picture store) ← `fleet/` (`hub.ts` the registry, events,
audit and RPC, `config.ts` what it is configured with; `rotation.ts` moves a session whose account ran out and sends its resume prompt, and keeps the one of a session whose work a restart cut (`cuts/`) until it may go in, which it only moves; `caps.ts` the
per-account session cap's starts in flight and its 409; `budget.ts` the supervisor's budget: what it spent, its workers by spawn id (where each runs, and starts a node did not answer, for nodes whose sessions the hub cannot see now), its holds in flight;
`recall.ts` sessions and accounts as last reported, listed after a restart while their computer is away; `words.ts` what Claude writes in running turns, in memory, for the pages alone (ADR-043); `keeper.ts` keeps Lysica awake, and names the sessions of hers it replaced, which the gate leaves out while their computer is away; `outcome.ts` whether an act that is audited before it runs went through, for who counts acts (`measure/`); `news.ts` what became of Fleet's releases and she has not heard, `teller.ts` tells her with a note of Fleet's own (`note.ts`: `noteRefusal`, `typeNote`, which `cards/` uses too), typed by `session.note` only into an empty prompt box, which her node reads off the screen, and sent as the hub's (`system`) through `prompts.ts`; while one goes in (`Hub.telling`) every other prompt for that session waits for it, and `rpc` refuses one sent meanwhile; after its computer answered, the computer types none beside it while it is on its way, nor two prompts at once (node `session/note.ts`), and refuses one (`errors.ts`: 409, by words the hub of the release before knows too) whose wait ran out, the supervisor's and a task's retry at once (`wait: false`: whether they may was judged as they were sent); `older-hub.ts` writes `terminal.drafts` for the hub of the release before, which a rollback can bring back and which holds its notes by it: any key of the owner's counts as words left in the box, what xterm sends by itself (focus, the mouse, its answers) as none; `prompts.ts` who sent each prompt Lysica takes (A-17): only what a route or the hub itself sent has a sender, every word of it, a long one's too, matched as words by the rule the page also reads her prompts by (`promptMadeOf` of `@fleet/protocol`; by its `promptWords` `cards/` also knows a session heard a note); nothing typed in her terminal is kept, and words sent once are somebody's once on either hub of a release; `nodes.ts` the node links, `intake.ts` what it takes of what a computer sends; `unread.ts` the sessions a computer lists that this hub can neither read nor knows, which are not gone (`Hub.gone`);
`relay.ts` browsers and the
terminal splice, which asks again for a snapshot that failed, who hears of keys that did not arrive, and how long a key took on its two ways (`KeyWay`, told on the bus as `key.took`: O-19) (a session's browser is `views/`'s, below `fleet/`: `relay.ts` there tells a computer who watches, passes its pictures on untouched and only the latest to a viewer who is behind, gives a page's words to the pages alone, passes the owner's hand on only while they hold the browser, and hands nothing back by itself (the owner's page ends a hold, or the node after three minutes); who may hold, read and join one is `rules/views.ts`, the routes `api/views.ts`; `hosts.ts` hands those rules what the hub knows of a session whose browser another works in, at a start that joins it and when one that joined is started again, and a hold counts as the owner at work in every session in that browser (`Hub.humanIsActive`); ADR-040); `resources.ts` what sessions take, as each node last said; `waits.ts` the long polls; `sockets.ts` heartbeats; `releases.ts` the release desk and the rollout) ← `memory/` (what of the
events becomes memory, the feed that records it, files it by its session's domain (A-18), embeds and prunes; RFC 002 §3), `tasks/` (the task runner: briefs
to workers, leases, outcomes by done-check; one writer per folder, `folders.ts`, which the session and account routes ask too, and no task where git still removes a worktree; `workers.ts` stops a task's worker once the task ended, unless the owner wrote in it, and writes on the timeline whether that stop ended it, A-24, and has the one way a session is stopped for somebody (`stopSession`: by hand, or under a standing rule); `told.ts` tells Lysica that tasks she started ended (A-25, [ADR-041](../../docs/decisions/ADR-041-lysica-is-told-when-work-she-started-ended.md)), one note for all in `words.ts`' words, through `notes/`, by what each record says is owed (`told_in`), and gives what she said of them that the owner has not seen (`endedWork`); `prompts.ts` is how Fleet prompts one, never while the owner types there, nor in with words that stand in its prompt box, whoever filed the task, and tells it the task where it never was, into an empty box alone; RFC 002 A-4), `vault/` (sessions' vault tokens: minted, hashed, checked,
dropped with their session; ADR-010), `datastores/` (MongoDB and Postgres opened lazily, their health with a timeout, errors
redacted; ADR-012), `connections/` (below), `plugins/`, `workstreams/`, `events/`, `webhook/`, `time-place/`, `presence/` and `reminders/` (below), `cards/` (the decision cards, H-9: `desk.ts` asks, takes the answer once and
tells whoever asked through `fleet/note.ts`, `rules.ts` what a card must be, `words.ts` the note; [README](src/cards/README.md)), `standing-rules/` (what is done without asking; `cards/`, `cuts/` and `tasks/` are bound to its ports in `rule-ports.ts`: `desk.ts` grants, acts and takes back, `rules.ts` what covers what, `words.ts` a rule in words; [README](src/standing-rules/README.md)) and `keeper/` (`channel.ts` the hub's end of the keeper
channel) ← `api/` (`server.ts` plumbing and upgrades; `fleet.ts`, `sessions.ts`, `accounts.ts`, `suggestions.ts`,
`lysica.ts`, `persona.ts`, `memory.ts`, `digest.ts`, `workstreams.ts`, `tasks.ts`, `cards.ts`, `release.ts`, `vault.ts`, `domains.ts`, `datastores.ts`, `state.ts`, `measure.ts`, `observe.ts`, `resources.ts`, `events.ts`, `webhooks.ts`, `plugins.ts` the routes;
`shown.ts` the question of each session a read that counts last served the supervisor, for the session routes' check of her yes;
`once.ts` the first request with an id its sender gave it, written down before anything is done for it; so `starts.ts` does a start once however often it is sent, on either hub of a release, and
`marks.ts` the owner's messages by their marks, each typed once however often it is sent (`prompts.marks`, `fleet/messages.ts`, by which no standing rule ends a worker that one is on its way to or may wait in untaken, and its computer asked where this hub does not know, also before it refuses one itself that may have been typed), and refused where a Stop or keys came since it was first sent, and the record of any prompt that went or was refused, and
`pictures.ts` the owner's images for a session: read by their bytes, named by them, and handed to its computer in pieces (ADR-044), or not yet where that still redials a hub that just started (`mustBeBack`, as for a message), `answers.ts` the owner's answers (a permission, a folder's trust, another account, a task's check, a rule granted, declined or taken back, a worker started again, a suggestion, a button of a plugin's card and its undo), each given once by its mark and told again what became of it (`answers.marks`);
`feature.ts` the one shape of an ability: its routes, and what it does when the hub starts, serves, stands by, stops and
closes; `features.ts` every ability, in the order they start; `router.ts`, `common.ts`, `http.ts`) ← `rule-ports.ts`, `parts.ts` (what the
abilities are made of, opened from the configuration `config.ts` read) ← `main.ts`.

`digest/` (A-17), above `workstreams/` and below `api/`: what Lysica is told as her conversation starts. `records.ts` is what
goes in, in which order and whose words may, pure, with the port the decision cards (H-9) fill (`CardSource`, from `cards/` in `parts.ts`); `tray.ts` what the owner's tray shows of the decision cards (`waitingCards`) and the plugins' state
(the board's lines that ask the owner, the other plugins' that wait, the connections to mend), ids and counts only, pure; `text.ts` fits it into
`DIGEST_MAX` and says what was left out, pure; `digest.ts` reads the records, decides whether a start gets one and counts it for the provenance gate. Her
computer's question arrives in `fleet/hub.ts` (`digestFor`, set in `parts.ts`); her tool's route is `api/digest.ts`, one line in `api/features.ts`.

`workstreams/` (A-21), beside `tasks/`: the owner's objectives, each with its timeline, its next step and its end. `rules.ts` is
what one accepts (whose words, which parent, when it may end, how long; of a to-do, A-13, who does it and that its day is not over; of a wait, that a source it names is written as one, V-17), pure; `store.ts` the records, on `db.state`, which open ones wait for which source (`awaited`), and an attached event on a timeline, once (`attach`);
`follow.ts` writes the end of a linked task on them, when it happens and again after every pass of the task runner, for one that ended
on a hub already replaced. Its routes are `api/workstreams.ts`, which hold its domain to the owner's file by `placeAsked` of `connections/` (H-13): it groups and shows, and nothing is decided by it.

`cuts/` (ADR-035), above `cards/` and below `api/`: a session whose work a restart cut goes on by itself. `rules.ts` reads what its computer says was cut and decides, pure; `words.ts` is
the note it is told and the card the owner is asked, pure; `cuts.ts` finds each cut on the log, also one a hub before it wrote down (read once and bounded, however long that log is), has the note typed by the rotation's path (`Rotation.sendCut`) and `fleet/note.ts`,
and reads off the session's log what became of it. While that is open the task runner leaves the session alone (`holds`, wired in `parts.ts`), and a rotation moves it and types nothing (`Rotation.cutHeld`, which it sets). It has no routes.

`measure/` (H-12), above `fleet/` and below `api/`: the owner's week, from their pages' reports, the hub's events and what sessions ask
([README](src/measure/README.md)). Its routes are `api/measure.ts`.

`observe/` (O-4, O-19), beside `measure/`: what the API answered with an error, what failed and which tools the supervisor used, how often each computer dropped out and how long typed keys took, counted by day
([README](src/observe/README.md)). `api/server.ts` tells every feature of each such answer (`Feature.answered`; of what has a mark once, as it ends: `Ctx.countOnce`), by its route and the feature the router keeps with it; its route is `api/observe.ts`.
Both keep by the owner's day (`days.ts`), which `reminders/` goes by too.

Where the owner is, for whatever goes by their day, `ownerZone` in `parts.ts` says: the zone of their `time-place.json`, else the one their page last said with what it was
looked at (`pageZone` of `measure/`), else null, which the reminders take for UTC. `measure/` itself goes by `pageZone` alone. The plugins keep
a second answer, the zone the page tells them as it opens (`PluginHost.zone`), for what they draw and read; `observe/` still counts its days by that one (`api/features.ts`), to be moved to `ownerZone`.

`events/` (ADR-020), on `workstreams/`, since an event goes only to a workstream that is there and open: `port.ts` what a source implements,
`rules.ts` what may be kept and who may decide, pure, `desk.ts` keeps what the sources bring, once and bounded, and records what is
decided, an event carded to a decision card only to one `cards/` keeps and that waits for the owner (`cardState`, wired in `parts.ts`), names on each that waits the workstreams that wait for its source, and has one that is attached written on the timeline in the same step (V-17, ADR-053); its records are `store/outside.ts`.
`telling.ts` tells Lysica that some wait (E-12, ADR-032), through `notes/` (`HerNotes`: what is typed between her turns, whether she had it (`turn.ts`: whether her turn on it ended or broke off, and what she said of it), and the limit by the hour and the day that it shares with [`idle/`](src/idle/README.md), which tells her that a worker stands still: ADR-038; `tasks/told.ts` is the third that uses it, outside that limit): one note, between her turns and after what the owner is writing to her (a page says so,
`POST /api/lysica/writing`), and whether she had it is read off her session's log (`Db.turnsSince`); `words.ts` is the note, pure, made of sources and counts and never handed an event. `webhook/`, on `events/`: the signed webhook, the first source (`signature.ts`,
pure, and `source.ts`). Their routes are `api/events.ts` and `api/webhooks.ts`. `time-place/` (E-3), on `events/` too: the owner's file (`file.ts`), when a schedule is due
through the changes of a zone's clock (`when.ts`, pure) and the source `clock` (`clock.ts`); whether a forecast is past a threshold (`crossing.ts`, pure), who is asked for it
(`open-meteo.ts`) and the source `weather` (`weather.ts`). It has no routes. `presence/` (E-11), on `events/` too: the source `presence`, what each computer is used for, from
its node's `presence` message (`fleet/hub.ts` puts it on the bus). `rules.ts` says what of a message was not told yet and in which words, pure; `source.ts` keeps what was told of each computer
(`db.state('presence.computers')`) and tries again what the door had no room for. It has no routes either. `reminders/` (V-13), on `events/` and `workstreams/`: the source `workstream`, by
which a workstream comes back to Lysica, and a to-do on its day, one of the owner's for nothing else (A-13). `rules.ts` says when, by the days on the owner's clock, pure; `source.ts` looks at the open ones twice a minute, takes how long a silence may last from the owner's domains file (`quietDays`, V-17, through a port wired in `parts.ts`), and keeps nothing of its own; `cards.ts` takes back a card of hers that said the day of a to-do once that is closed or has another day, at once (it hears the hub's log) and at each look, through the port `AskedCards` (`cards/`, wired in `parts.ts`). No routes either.

`connections/` (E-5, ADR-031): the owner's accounts outside Fleet as one list over whoever keeps each (`registry.ts`, with the port
`AccountKeeper`: what it has, and removing one). `rules.ts` says what the owner may write of an account (nothing shaped like a secret, as `@fleet/memory` tells) and how one in a browser
stands; `browser.ts` keeps those. The plugin host is the other keeper; this folder never imports it, and `api/features.ts` joins them.

`plugins/`, in one direction: `rules.ts` and `store.ts` (the connections: their settings in the clear, what they read and
keep sealed) ← `reach.ts` (a plugin's `fetch`), `child.ts` (its child process), `logins.ts` (a login on a provider's page),
`lease.ts` (which of two hubs runs the connections), `starts.ts` (those that take the hub down as they start), `reader.ts` and `desk.ts` (a summary: what is asked of which node,
and what of the answer is believed) ← `connection.ts` (the life of one, and the context its plugin gets) ← `drawn.ts`
(its cards, checked and with their age, and an account as the list over all of them has it) and `form.ts` (a form the owner sent) ← `host.ts` (all of them: buttons, tools, logins). `registry.ts` names every plugin.

## Verification
`npm --workspace @fleet/hub test`: the terminal relay on stand-in sockets (`fleet/relay.test.ts`), a session's browser (`views/relay.test.ts` the relay on stand-in sockets, `rules/views.test.ts` who may watch, hold, read and join, `api/views.test.ts` the routes and the page socket against a stand-in node, `api/views-moved.test.ts` a session in another's browser moved to another account or started again, both on `api/views.testkit.ts`), credentials and actors (`auth/auth.test.ts`), the rules and node-error mapping
(`rules/rules.test.ts`), what is taken of a text and an id a request gave, and each refusal's words (`given.test.ts`), handing node links over without dropping a call in flight and the release desk's owner switch
(`fleet/fleet.test.ts`), what the open pages are told in the step it happens and a peer that stops answering dropped at the second heartbeat (`fleet/sockets.test.ts`), decision cards (`cards/cards.test.ts` what a card must be and how it ends, `cards/hers.test.ts` Lysica's own, `cards/telling.test.ts` who hears it and when, through `fleet/note.ts`; on a real server `api/cards.test.ts`; in the digest `parts.test.ts`), standing rules (`standing-rules/desk.test.ts`, which acts one covers `standing-rules/covers.test.ts`; with each credential on a real server `api/rules.test.ts`, starting an ended worker again too), outside events (`events/rules.test.ts`, `events/desk.test.ts`; who tells Lysica that some wait, `events/telling.test.ts` on `events/telling.testkit.ts`; the signature and its refusals `webhook/webhook.test.ts`; on a real
server `api/events.test.ts`; the clock and the weather, on a clock the test moves and a stand-in forecast, never the network: `time-place/*.test.ts`, on `time-place/bench.testkit.ts`; what a computer is used for, each difference once and in words that fit its figures (`presence/rules.test.ts`), and over a real link through a new one, a hub and a node that start again, a full queue, a mistake and a file that is gone (`api/presence.test.ts`); the workstreams that come back, on such a clock, through summer time, an owner who travels, days without a hub and two hubs at once, and an owner's to-do said once in 300 days: `reminders/reminders.test.ts`, and the card that says it, ended with it: `reminders/cards.test.ts`, by the hub's own parts and routes `parts.test.ts`; with a webhook that reaches a hub replaced by a release: 503, never a 307), Lysica's charter and picture store (`lysica/lysica.test.ts`), what keeps her awake
(`lysica/keep.test.ts`, `fleet/keeper.test.ts`; across a release, `fleet/keeper-release.test.ts`; told of a release once, `fleet/keeper-news.test.ts`, in `lysica/news.test.ts`'s words; its stand-in hub
`fleet/keeper.testkit.ts`) and routes (`api/lysica.test.ts`),
her persona: the built-in ones (Lysica byte for byte without a file, Aurora), the safety layers out of its reach, a rename that keeps her session, and her name in force in what the hub answers, logs and records (`hub.commander`; `lysica/persona.test.ts`, `fleet/keeper-persona.test.ts`, `api/persona.test.ts`, `rules/vault.test.ts`, `digest/digest.test.ts`, `cards/hers.test.ts`, `parts.test.ts`);
the owner's choice among them and their own personas, chosen, saved, saved again and removed, each audited with what it replaced; a broken file, or one on a drive that is not connected (across a
restart too), that keeps who commands and every saved persona, and is copied before a change replaces it (one that is away is not replaced); an edit by hand audited; a newer release's keys, personas and choice left for it (`lysica/persona-file.test.ts`, `lysica/persona-releases.test.ts`, `api/persona.test.ts`),
the owner-only routes, forget's arbitration and audit, and what the audit of an answer holds (`api/routes.test.ts`), an older MCP's read counted once a conversation (`api/gate.test.ts`), a yes of the supervisor's, by an answer or by keys, taken only to the question a read that counts showed her in that conversation and that its session still asks, and refused with no `gate.shadow` (`api/asks.test.ts`), the web UI's files and their caching, and a stop that lets a download being sent finish (`api/http.test.ts`);
handing over to a new release and being rolled back to: late links sent on with 1012, the typing window after a hub
takes the port, resume prompts and rotations across hubs, a rollout resumed, typing holding a supervisor release
back, a silent node left out of the nodes the hub reports to its keeper's health check (`api/handover.test.ts`); a keeper's connection served on standby, no request on its way nor answer being sent cut by a standby, a request on a connection from before the switch, or whose body was still coming at it, or that this hub would refuse before reading its body, answered by the new hub (`api/handover-connections.test.ts`); long polls ended at once by a stop, a hand-over, a hang-up or a removed session,
what they answer then, and a wait asked wrongly refused with a 400 (`api/waits.test.ts`); the per-account session cap
on spawns, picks, handoffs, revives, starts in flight, inventories and rotation retries (`api/caps.test.ts`; its state
alone, `fleet/caps.test.ts`); the supervisor's budget on spawns, task filings, handoffs that restart and studio calls, in
flight, a spawn answered late, a canceled task's worker until it has stopped, across a restart, a node not reported yet (503), Gemini failures billed or not, never the owner's (`api/budget.test.ts`; its state alone, `fleet/budget.test.ts`; a filed task's worker
waiting for a place, `tasks/tasks.test.ts`, or for room on its computer, `tasks/room.test.ts`); which account it starts on, `tasks/account.test.ts`; a task's worker once its task ended (A-24): stopped, asked again, left to the owner, by which hub, from an older release, and what the timeline says of its end (`tasks/stops.test.ts`; within 30 s by the hub's own timer, `tasks/timer.test.ts`; through the routes, `api/tasks.test.ts`; what the record keeps, `store/tasks.test.ts`); Lysica told that a task of hers ended (A-25): when, in one note, by which words, how often again where it did not go in and that it then says so, once over a restart, a release and a session that takes her place, and of which never (`tasks/told.test.ts` on `tasks/told.testkit.ts`; what became of her turn on a note, `notes/turn.test.ts`), of its worker only where that still stands there ten minutes later (`api/idle-desk.test.ts`), and what she said of it until the owner saw it on any device (`api/lysica.test.ts`, `api/state.test.ts`); a worker that was stopped or ended before it was told its task, and runs again, told it then, once, never for a task that ended, not while the owner types there or left words in its prompt box, again where somebody typed behind it, and not where they gave it the task by hand and its file is there, and judged for nothing while its computer has yet to type it in, however long a question of its start stands (`tasks/brief.test.ts`); a session's own git worktree (N-7): asked
only of a node that can (409 otherwise, with the node's reason when its git cannot), never the shared folder instead, refused beside a task as any spawn is and also where its folder or its repository lies in a task's folder or holds it, in its repository's domain, its
forget's answer, wait and audit (a failed one too, which leaves memory as it was; one whose answer was lost after the node removed the session, as done), a start a lost link left under way, a node's refusal that quotes git (its `ownerError` to the owner alone, the supervisor's on the owner's timeline), the refused start's reason hidden from the supervisor in the audit and the fleet's state, and a worktree's removal, or its account's, held beside an active task (`api/worktree.test.ts`); a start with an id sent again while it is under way, however long, after it, after a refusal, after its computer was lost and to the hub that takes over, and an id a session has already (`api/starts.test.ts`); no task filed (`api/worktree.test.ts`) or started (`tasks/tasks.test.ts`) while a worktree is being removed in its folder's repository; the vault's routes, grants at
spawn, the session token on its one route (dead while its session is exited; a supervisor's grant only while the secret
stays open to agents), a browser profile refused while held, and no value or token in an event, a
log or a data file (`api/vault.test.ts`, with its rules in `rules/vault.test.ts`); the datastores unconfigured, up, down, slow and recovering, with no URL, user or password in the answer or the log, and against real servers when `FLEET_TEST_PG_URL` and `FLEET_TEST_MONGO_URL` are set (`datastores/datastores.test.ts`). The suites under `api/` share a real hub, server and stand-in node (`api/world.testkit.ts`).
Workstreams: what is refused, loops, the timeline that only grows, a linked task's end and a rollback, and a to-do: its doer, its day kept or refused, handed over (`workstreams/workstreams.test.ts`); the source from the credential, the audit without words, outside words out of the list and refused on the record, a close undone, a restart and a release, with a task that ends during it, and its domain: an id of the owner's file, a label without one, put back from its timeline (`api/workstreams.test.ts`).
What she keeps (A-18): whose words a note may quote, the domain it is filed in and moves to, who marks one as general, which of the nearest notes she is told, counted or by id alone, what of a workstream is outside text in one, and what a forget answers (`api/knowledge.test.ts`); what no event moved, filed as a hub serves (`api/memory.test.ts`).
Her digest: its size at the edge, what gives way, words held back, the to-dos apart from the workstreams, each state in which a session waits for the owner, for which session and when (`digest/*.test.ts`); over a real link, after a `/clear`, before and after she read a worker, a tool that failed, tools looked up (`api/digest.test.ts`), and with prompts nobody sent through Fleet, a note of Fleet's (the hub's own, never the owner's words), hers under the API token, what is typed in her terminal, a long message with a report behind it, a login code typed in her terminal or sent from the page at a login screen found in no file, event nor memory, and a prompt her computer refused written down with why (`api/prompt-senders.test.ts`; a message sent again typed once and told the same, whatever the line, the hub, a release or its computer did, an older computer too: `api/marks.test.ts`, both on `api/digest.testkit.ts`; how a prompt is matched to its sender, a note's too, and for how long one waits, `fleet/prompts.test.ts`).
Work a restart cut: the decision, the note and the card (`cuts/cuts.test.ts`); on a real hub with a computer that says so, told once, held for the owner's keys and a full box, asked instead, taken back, moved to another account, across a release, and its task left alone (`api/cuts.test.ts`); what must not start it again or take its card away: a rotation, Fleet's own news, a third cut hours later, a wrong clock, a full tray, and that it waits as long as a login or an account takes (`api/cuts-bounds.test.ts`); the old log read once by the first hub that looks for cuts, a cut told again, and a hub replaced while the note is being typed (`api/cuts-release.test.ts`); Lysica asleep, replaced, or restarted by her real keeper (`api/cuts-hers.test.ts`; all on `api/cuts.testkit.ts`).
The owner's week: a moment counted once, weeks where they are, questions and acts, two hubs on one file (`measure/measure.test.ts`), theirs alone and there after a restart (`api/measure.test.ts`).
What fails, in numbers: what counts and as what, ten of a sort told once, days, two hubs on one file, a killed hub (`observe/observe.test.ts`); every kind of refusal over HTTP, one hung up on, what is sent again with its mark, and nothing kept of a request but its route (`api/observe.test.ts`).
How the computers hold up: what is a drop and for how long, keys in steps (`observe/health.test.ts`); a computer that leaves, falls silent or dials again over real links, a release and the hub's own stop, which are no drop (`api/health.test.ts`).
What a restart and a release keep (`api/state.test.ts`; the door alone, `store/state.test.ts`).
What a computer, a page or fleet-keeper sends that cannot be read, and a computer of another protocol version (`api/link.test.ts`, `keeper/channel.test.ts`);
a session its computer lists that a hub gone back to an older release can neither read nor knows, for its secrets, its task, its folder, its card, Lysica and her budget, and what of it an ended one still holds (`api/unread.test.ts`);
a database that takes no writes, which ends a computer's link and never the hub, whose own faults, wrong SQL included, do end it (`api/link.test.ts`, `fleet/nodes.test.ts`); a computer that forges an audit, a card's end or the owner's name (`api/link.test.ts`).
Each reason a node gives not to type is a 409 (`errors.test.ts`, on the sentences in the node's source).
What sessions take, each node's last reading in memory only, and how long it holds, and an outside event's task that waits for room and then runs in the domain of its folder (`api/resources.test.ts`, `fleet/resources.test.ts`).
The domains file taken, refused with its lines, and the example, `domains.example.json` (`domains/file.test.ts`), and refused before the hub writes or opens anything (`config.test.ts`, which also has the hub's numbers, a mistyped one giving way to its default); the address a real hub listens on, bare and under a keeper (`main.test.ts`); a folder's domain and the
warnings (`domains/match.test.ts`), also while a computer looks for a folder on a server that is off, or is slow over many (`domains/ask.test.ts`); a session's domain through handoffs, restarts, an edited file, a computer's new name and a
release, taken back by the owner, what is warned of, and who may read the file's contents (`api/domains.test.ts`); a task's domain, its session's first (`api/tasks.test.ts`).
The order the abilities start and stop in, and one that fails holding up no other (`api/feature.test.ts`); that `parts.ts` puts the event desk in with the webhook, the clock, the weather, what a computer is used for and the workstreams that come back, by the owner's own zone: their file's, else their page's, else UTC (`parts.test.ts`).
The plugins: what one that fails, hangs or lies does to its own card and to nothing else, two hubs on one database, a login
used once, whose words reach Lysica, what is left of a connection that was removed (`plugins/host.test.ts`), which run and where
(`plugins/running.test.ts`), a disk that takes no writes and a lease that is lost (`plugins/trouble.test.ts`), what a plugin
and its child process can reach (`plugins/reach.test.ts`), who reads for it (`plugins/desk.test.ts`), the decisions
(`plugins/rules.test.ts`), a connection's domain and purpose on its own row, through an edit and a hub of another release (`plugins/place.test.ts`), and the routes' audit and login address (`api/plugins.test.ts`).
The owner's accounts: one in a browser, its states, its one domain and what removing it ends (`connections/browser.test.ts`), and the
list's routes, over plugins, a vault and a computer (`api/connections.test.ts`; on real servers `connections.spec.ts`).
The page's door without a password, against DNS rebinding, other origins and forms (`api/login.test.ts`, its rules in `auth/browser.test.ts`). The e2e suite runs the real hub: auth boundaries (`platform.spec.ts`), arbitration and audit (`supervisor.spec.ts`),
Lysica with a fake Gemini (`lysica.spec.ts`), her conversation reset (`digest.spec.ts`), her persona (`persona.spec.ts`), workstreams (`workstreams.spec.ts`), the domains (`domains.spec.ts`), rotation (`rotation.spec.ts`), restarts (`durability.spec.ts`), clean
shutdown (`hygiene.spec.ts`), canary releases under `fleet-keeper` (`release.spec.ts`) and the plugins against
`@fleet/fake-providers` (`plugins.spec.ts`).

## Observability
Every event nodes report and every audited write is in SQLite (`/api/audit`, `/api/sessions/:id/events`) and streamed to
browsers; the vault's are `audit.vault.*` by name; a session joining a domain is one `session.domain`, and the owner taking that back `audit.domain`; the plugins' are `audit.plugin.*` by name, never with a setting's value or
a word that was read, and `plugin.health` says when a connection needs the owner, fails or works again; a release's steps are
`release.*` events and the owner's or supervisor's request is `audit.release`; a decision card's are `audit.card.*` (create, answer, withdraw, told,
lost) and the events `card.expired` and `card.untold`, never with what somebody outside wrote; a standing rule's are `audit.rule.*` (grant, decline, act, take-back), each with the rule and the credential, and the events `rule.refused`, `rule.failed` and, on Lysica's session, `rule.used`; `lysica.events.failed` when Lysica could not be told that outside events wait; `task.told` which of her tasks she was told ended, and `task.telling.failed` when she could not be; `cut.resumed`, `cut.asked` and `cut.left` what became of work a restart cut, and why; `observe.errors` that a feature's calls, or one kind of failure, failed ten times in a day. The process logs with a `[fleet-hub]` prefix:
where the vault key lives (never the key), what is wrong with the persona file (once; also the event `lysica.persona.failed`), a datastore going up or down (never its URL), socket errors, dropped peers, failed
requests (a 500 is a hub bug and is logged with its stack), and a plugin's connection by its id, with counts and an error's
name, never its message. What a computer, a page or fleet-keeper sends that this version cannot read is logged once, by its kind and
field (`@fleet/protocol`'s `DropLog`), and so is a computer of another protocol version; what the database could not keep of a computer, once until its next hello that was kept, with how many events were lost behind it; an event a computer may not write.

## Documentation
[`docs/spec.md`](../../docs/spec.md) (routes, auth, arbitration, close codes, «Plugins», «Releases»),
[ADR-006](../../docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md),
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md) and
[ADR-020](../../docs/decisions/ADR-020-one-door-for-what-happens-outside.md). A new route goes in the
route file of its area with its line in the spec's REST block (`G-DOCS-SYNC` checks both ways) and an e2e test; a new
ability of the hub is its route file and one line in `api/features.ts`; what reads an account of the owner's elsewhere is a
plugin ([`packages/plugin-kit`](../plugin-kit/README.md) says how) and one line in `plugins/registry.ts`; what is sent to the hub
or happens by the clock is a source of events (ADR-020 §3); a new
decision about who may act goes in `rules/` with a unit test, then into the route through `guard`.
