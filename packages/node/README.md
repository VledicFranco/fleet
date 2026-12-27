# @fleet/node

`fleet-node`: the daemon on each of the owner's computers. It holds that computer's Claude Code accounts (each its own
`CLAUDE_CONFIG_DIR`, logged in by the owner with Claude Code's own `/login`), runs every session as the official
`claude` binary in a PTY, follows each one's state through hooks and the screen, dials out to the hub and does what
the hub asks. For the hub's plugins it answers one text from a hidden session that can do nothing else (the reader,
ADR-017). Under `fleet-keeper` it updates itself when the hub asks, between its sessions' turns (ADR-006). Level 4
([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol`, `@fleet/terminal`,
`@fleet/claude` and `@fleet/mcp` (whose `main` it starts for a supervisor), never `@fleet/hub`.

## Interface
- The process: `bin/fleet-node.mjs` → `src/main.ts`, configured by `FLEET_HUB_URL`, `FLEET_NODE_TOKEN`,
  `FLEET_NODE_NAME`, `FLEET_NODE_DATA`, `FLEET_ROOTS` and the rest of [`docs/spec.md`](../../docs/spec.md)
  «Configuration». Its surface is the hub link: the RPCs of `RpcMethods`, terminal frames up, events and inventory up
  (its `hello` says whether it makes a session its own git worktree, N-7, and why not when its git is missing or older than
  2.31, and that it gives every session a browser, shows it and lets the owner hold it, `views`, ADR-040; its inventory lists the spawns whose worktree git still makes),
  and while the hub watches a session's browser, picture frames and `view.state` up, the owner's hand (`view.input`) down.
  Under `fleet-keeper` (`FLEET_KEEPER=1`, with an IPC channel) it also speaks the keeper channel (`@fleet/protocol`'s
  `keeper.ts`): `up` once the hub welcomes it, `prepare` and `switch` for an update, answers to `health?`.
- `@fleet/node` (`src/index.ts`), for tests and tooling: `Daemon` and its `DaemonConfig`.

## Boundary
P-3 and P-4 hold here: every worker is the real `claude` in a PTY, its environment stripped of
`ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (by `@fleet/claude`); login state comes from `claude auth status`,
usage from the statusline and `/usage`; no credential is read. Sessions run only inside `FLEET_ROOTS`, but for
Fleet's own (a login, a probe, a reader), each in a folder under `scratch/`. A session's own git worktree (N-7) is inside its
repository, and is removed with its session only when clean and merged, otherwise kept and said (ADR-025): git runs without
a shell, the repository's hooks, `GIT_*` or Claude variables, and never with `--force` on a worktree a session ran in, nor
`-D` on a branch; nothing is deleted through a link, and of what git ignores only the folders one command rebuilds
(`node_modules`, `.venv`, `__pycache__`, `dist`, `build`, `target`: the owner's rule) go. A worktree refused is told twice:
its `rpc.result` `error` holds Fleet's words and, of folders, only the one the hub gave; git's own line (a repository can
make it say anything) and the folders git named go in `ownerError`, for the owner alone (`WorktreeRefusal`). Its own data lives in its data dir
(`state.json`, `outbox.json`, `node.lock`, `procs.json`, `removing.json`, `accounts/`, `sessions/`, `scratch/`, `browser-profiles/`). A
session's vault grant (ADR-010) goes into that session's environment alone and into `state.json` (mode 0600) for resumes,
never into its `SessionInfo`, an event, a log or its command line; a browser profile outlives its sessions.
Of a session's browser (ADR-040) a `SessionInfo` says the site in front, never an address or a title; those, and pictures, go up only while the hub watches, and the page as text only when the hub asks.
The node attaches only to a pipe or socket of this computer that the session's own folder (`sessions/<id>/browser`, 0700) names, obeys a hand in the page only while the owner holds that browser, and gives a browser to nothing but a session's start.
A reader is given other people's words: neither they nor its answer are in an event, its `SessionInfo` or its preview, its terminal is streamed to nobody, every
`session.*` call on it but the one that ends it is refused (`daemon/rpc.ts`), and its transcript is deleted. On Windows, which
is not a supported computer yet, there is none: `account.read` is refused before anything starts and the hub asks the next computer.
A stop that left `claude` running is an error, for whoever asked for it: `ManagedSession.stop` rejects, `session.kill` and a handoff answer it,
and no second `claude` of that session is started.
Of a tool call an event holds the file, the command or the address; of a tool Fleet does not know, the names of its arguments alone
(a value can be a password typed into a page). Only the question itself, `pendingPermission.summary`, says all that a yes allows;
its `brief` is what the audit log may keep. `state.json` keeps no question and no preview of the screen, which shows such values too.

## Ports
`PtySpawner` (`@fleet/terminal`, a fake in tests), the `claude` binary (`FLEET_CLAUDE_BIN`, fake-claude in tests),
`git` 2.31 or newer on the `PATH` (a session's own worktree; `workdirs/git.ts` runs it, a stand-in in tests), `@playwright/mcp`'s CLI (a session browser's MCP server, run by `claude`, with `FLEET_BROWSER`), a running browser's tabs (`browser/port.ts`: Playwright's client as `@playwright/mcp` brings it, a stand-in in tests), the hub link (`link/`), the loopback hook receiver (`hooks/`) and the data dir (`store/`).
`ResourceReader` (`resources/port.ts`) asks the operating system what every process takes, one adapter per system, a fake in tests.

## Domain
The session state machine (`session/signals.ts`: hooks and screens to states, since when it is in one (`IdleSince`: a restart of this node is no work), `sealOutcome`: what a reader's hooks may say,
and `restartBlocker`: whether a session may be stopped for an update now). What the node's end cuts of a session's work (`session/cut.ts`, ADR-035: its turn, a question that waits, or nothing where somebody had
stopped it) is saved with it and said once as the next start resumes it, so that the hub has it go on. Which of Claude Code's conversations it is in (`session/conversations.ts`), by the transcripts Claude Code's hooks name, is saved too: every start again and
every handoff goes on in that one, where its transcript is, and never in one that another session here is in (`daemon/conversation.ts`). Whom its claude was last started as is saved as well: started again under another login, it says so on its page. A revive asks whom the account is logged in as just before (`AccountBook.asked`, 5 s at most); a handoff asks as it begins, and waits for it only once the old claude has ended. What a session asks has one home (`session/questions.ts`): every question
whose hook came, what was answered to it, and the dialog it was seen with; the card and what may be typed are read from there. No words go into a session while a question is open, by its
state or by any menu on its screen, read again at that moment; an Enter held for one is pressed once the prompt box is back, into the same
process or not at all. A question ends with the very call it was about, done or failed, or by the screen: the prompt box has been back for a moment, or
after an answer another dialog stands there. A dialog that is not recognised is still a dialog. Another call's end, the turn's, or a queued prompt
takes nothing from a question whose menu stands there; keys typed as a dialog appears, before the node read it, count as typed at it; where no menu does, the turn's end is enough, or a few seconds after an answer that Fleet
typed, so that a prompt box Fleet does not know holds nothing for good. A note of Fleet's (`session.note`, `session/note.ts`) goes only into the empty prompt box of an idle session where no other prompt of Fleet's is on its way: the box is read off the screen as drawn (`@fleet/claude`'s `boxRefusal`: as 2.1.353 draws it, the cursor hidden and the caret an inverse cell), after keys typed into it had 2 s to show, twice, the second time in the same step as the paste. Prompts sent through Fleet (`session.submit`) go in one at a time: none is pasted while another is being typed (from its paste until it is taken, or, typed while it works, in Claude Code's queue, its box, waited for until it shows its words (2 s at most), drawn without them after its Enter; an Enter held for a question or for the box included), nor while a note of Fleet's is on its way: from its paste until a prompt that holds its words is taken, its claude ends, or, its typing over, its idle session's box is drawn empty (nothing there, nothing queued; read whenever its screen is read or a typing ends); it waits 10 s for its turn (none with `wait: false`, the hub's for the supervisor and a task's retry: refused at once; a question that opens meanwhile, read off the screen as it is then, refuses it at once), then is refused with nothing typed, saying whether what is ahead of it goes in by itself or waits for a key at its terminal (a note's words in the box, an Enter held for a box its screen never shows), and while it waits no note goes in; keys typed into its terminal since it was sent (not what xterm sends by itself: the mouse, focus) refuse it as its turn comes, as its Enter would send them. The owner's keys (`session.input`) are never held: each goes into the terminal as it comes, where the screen stands then (a key typed at a dialog answers that dialog, never a screen drawn later). Keys typed into the box between a prompt's paste and its Enter go in with it (never with the supervisor's, nor with Fleet's own for the worker of a task the owner filed, `alone`: those two go in with nobody else's); with a note, the prompt then holds `[Fleet]` (at its start, or behind keys typed in front of it), and a prompt that holds it anywhere counts as Fleet's (untrusted), never the owner's. What is the supervisor's (`by`) goes in only where the screen, looked at in that very step, takes it (`session/hers.ts`, by `@fleet/protocol`'s table; ADR-029): her words into a prompt box with no words in it that are not hers, their Enter once that box shows them (2 s at most) and never once somebody typed a key there (then the answer says what their keys did with both: sent, queued while it works, or not known to be in), one known answer to a question she read or to a setup screen, one call at a time, and nothing but Esc at a question whether to trust a folder. The one yes Fleet may type there (`session/trust.ts`) belongs to one start and is given once. An answered question is never asked again, unless its key was lost; where its dialog is drawn again after the prompt box stood, or still stands 5 s after keys that could answer it, it is asked anew, and an answer given before is none to it (ADR-029 names where that does not hold); one whose
dialog never came is remembered for 10 minutes, so that a late dialog still asks all that its hook said, and no other question is answered
on a dialog that can be its; nor any after a hook was lost, for as long. Agents ask side
by side: the card is the question whose own words the dialog on the screen draws, judged anew at every look, and an answer is typed only into the dialog
of the question it was given to, as the key of the option that says it (a no where the menu has it, else Esc; a yes only where there is one). That a
question is the only one known is no proof: where the dialog speaks against it (another tool's, other values, the sandbox's own question about a
connection), or does not tell which of several it is, none is typed. That question of the sandbox's comes with no hook: its website is read off its dialog, or
the card says that it cannot be read, and while it stands it is the card. A plan is asked about as its text. Any other
question that no hook tells of (`session/stands.ts`: whether to trust another folder, a menu) is told as a gate once it stood there 5 s with nobody typing, over the state that goes on under it. Then an account's status
(`accounts/rules.ts`: logged in, depleted until its reset, recovered), and process hygiene: a stopped session takes
everything it started with it, a crash strands nothing, one daemon per data dir (RFC O-7). What a session takes, and who the
owner's memory limit refuses (`resources/rules.ts`, `resources/watch.ts`; O-12). A folder has one spelling
(`workdirs/real-path.ts`): the disk's own, also in a container that has it mounted from Windows or macOS; on a mapped
drive it keeps the drive, since `cmd.exe` runs in no `\\server` path. What becomes of a removed session's worktree
(`workdirs/worktree-rules.ts`): it goes only when it is where Fleet makes them, nobody runs in it, nothing in it is changed,
new or ignored but the folders one command rebuilds, no file in it is one git is told not to check, no link is where a
delete could pass through, every setting its repository itself defines is on Fleet's list of harmless ones (`workdirs/repo-settings.ts`), it is on its branch and its work is in the main checkout's branch;
its branch goes only by ancestry into a branch the main checkout is on, through `git branch -d`.

## Inside
Components behind their `index.ts`, in one direction: `util.ts` ← `hooks/`, `link/`,
`session/` (`managed-session.ts` one claude in a PTY; `typing.ts` how keys, prompts and answers go into its terminal; `signals.ts` its state rules; `conversations.ts` the conversations it was in; `cut.ts` what the node's end would cut of its work now; `questions.ts` what it asks; `stands.ts` a question no hook tells of; `trust.ts` a yes to its folder; `hers.ts` what of the supervisor's goes in; `note.ts` whether a note of Fleet's may go in now, every prompt of Fleet's in its turn, and when one was taken; `marks.ts` the marks of the owner's messages, each typed once (`session.marked`), and what became of it, in `sessions/<id>/marks.json`; `first-prompt.ts` a spawn's first prompt, once its session is idle, the time at a question not counted, followed until it is in or known to be lost, and why it is given up; `launch.ts` what a start is given, which `daemon/launch.ts` resolves), `resources/` (`watch.ts` a reading every 10 s
and the limit, `rules.ts`, and `linux.ts`, `macos.ts`, `windows.ts`), `accounts/` (`rules.ts`,
`dirs.ts`) ← `workdirs/`, on `resources/` (`workdirs.ts` the picker's list; `cwd.ts` the
roots check; `real-path.ts` a folder's one spelling; `worktree.ts` a session's own git worktree, made, judged and removed;
`worktree-rules.ts` the verdict; `repo-settings.ts` the settings a repository may bring for Fleet's git to work in it, any other keeps it away; `git.ts` the git it runs, which on Windows learns what git started from `resources/`' reading of every process), `store/`, on `session/` ← `browser/` (`server.ts` the browser a start has, the `playwright` server and its profile folder; `registry.ts` the folder a running browser is found in and the one its socket file lies in; `join.ts` the folder of a session that works in another's browser, which the node alone writes; `port.ts` what the node needs of a browser, `playwright.ts` the real one; `browsers.ts` the node beside each session's browser: the site in front, pictures while the hub watches, the owner's hold and the wait of the session's own tools, the page as text, a session that works in another's; `input.ts` the owner's hand, and the keys it has down; `held.ts` which tab their hold is in) ← `daemon/` (`config.ts` its settings; `daemon.ts` the wiring and sessions; `conversation.ts` the conversation a start goes on in; `restart.ts` a session started again, a revive or a
handoff to another account, with what the hub sends now (the supervisor's `fleet` server and API token among it), a handoff of one that just started once its screen shows whether it got past the question to trust its folder (5 s at most), and no prompt typed meanwhile; `account-book.ts` the accounts, their logins and their
hidden sessions, the probe and the reader; `probe.ts` the `/usage` reading; `reader.ts` one answer to one text
(`account.read`); `reaper.ts` leftover processes; `launch.ts` a session's MCP servers, charter, vault grant and browser resolved for
each start, its first record, and the guards of a spawn and a revive; `check.ts` a
task's read-only done-check under a session's folder (RFC 002 A-4); `rpc.ts` the hub's calls; `saved.ts` which sessions
`state.json` keeps, and as what; `update.ts` updating to a release; `digest.ts` asks the hub what Lysica is told as her conversation starts, for 1.5 s at most (A-17); `watched.ts` the
terminals the hub shows somebody; `worktrees.ts` sessions' own worktrees: spawns under way, each repository's removals one at
a time, a removed session's worktree settled, and `removing.json`; `extras.ts` the supervisor's MCP server, pointed at the release that runs) ← `keeper/` (`channel.ts` the node's
end of the keeper channel) ← `main.ts`.

## Verification
`npm --workspace @fleet/node test`: the state machine, what an event may say of a tool call, when a restart may happen and the canary's
verdict (`session/signals.test.ts`); that a limit is told once at every width of its terminal, read before and after Claude Code draws for it, by screen and hook together, and over a restart of the node, also one the session had gone on after before it, and on the account it is handed to, that it is never called at rest before it, and the next one told (`session/limit.test.ts`; through a node that starts again on its own `state.json`, or on one of an older release, `daemon/limits.test.ts`); when a question is asked, answered and over, on a clock the test moves
(`session/questions.test.ts`); what is typed, held or refused around one, against a stub PTY (`session/managed-session.test.ts`), and around
several, with a dialog that quotes another's words or is nobody's that is known (`session/side-by-side.test.ts`); a note of Fleet's into an empty box alone, read through the mirror and the classifier off screens drawn as Claude Code draws them (the box's rows of a run of 2.1.353 byte for byte, and every scene of the two recorded runs replayed whole, among them), with keys that show late, when a note is on its way, and the guard's two looks on a screen of their own (`session/note.test.ts`); a prompt sent beside a note going in alone after it or refused, never one prompt with it (between its paste and its Enter, two at once, in Claude Code's queue, behind its Enter held for a question, and sent as its last look comes), prompts of Fleet's going in one at a time (two at once, one behind another's Enter held for a question), four sent at once while it works each going into its queue once the one before is in it (its screen drawn 300 and 600 ms late), words its box did not show by their Enter holding their turn, an idle session's Enter waiting for no echo, one sent once the one before went in from its queue going in at once, no Enter pressed again for words in its queue, refused at once with `wait: false`, refused at once by a question opened meanwhile, refused only after its 10 s, with the way out where an Enter ahead waits for a box its screen never shows, refused as keys came into its terminal while it waited but not for what xterm sends by itself, and going in at once once the note went with its claude or, not seen taken, stands nowhere by her screen, and the owner's keys never held (one typed during the paste joins the note; one typed at a dialog over it answers that dialog) (`session/beside-note.test.ts`), both on a terminal read in chunks as a PTY hands them over (`session/box.testkit.ts`), and with the supervisor's own keys and prompts (`session/hers.test.ts`) on a clock of the test's own, which passes a millisecond each time everything ready has run (`session/clock.testkit.ts`): their 2, 4 and 10 s are the same on a busy computer; an update waiting for the turns, the typing, a spawn whose worktree git still makes and the keeper's yes (`daemon/update.test.ts`);
a message with a mark typed once, its answer told again after the node started anew, `unknown` where it ended in between or its file of marks cannot be read, and refused behind keys typed since it was first sent (`session/marks.test.ts`);
what a stop of the node cuts, by the rule and off screens and keys (`session/cut.test.ts`), and through a node that starts again on its own `state.json` (`daemon/cut.test.ts`); what state.json keeps, the limits a session went on after among it, never a question nor a preview, and a session that died on a release's trial as the trial found it (`daemon/saved.test.ts`), and a stop while starting leaves the saved sessions (`daemon/startup.test.ts`);
a vault grant and a browser through the daemon with a stub PTY: that session's environment alone, never SessionInfo or
an event, a revive and a restart keep them, one live session per profile, forget keeps the profile
(`daemon/vault-browser.test.ts`); the browser every session has, the switch that turns it off, the server's command line with no vision tools, a profile's folder and the folder a running browser is found in, read without trusting it (`browser/server.test.ts`, `browser/registry.test.ts`); against a stand-in browser the site a session says, what a watcher is sent and when a picture is dropped, the hold, its three ends and the tools that wait, the page as text, and a session in another's browser (`browser/browsers.test.ts`); the tab the owner holds, their keys let go of and typed where the browser has no name for them, and the pace of pictures (`browser/held.test.ts`); that nothing a host session planted reaches a joiner (`browser/join.test.ts`); the same through the daemon with a stub PTY (`daemon/session-browser.test.ts`); and the real `@playwright/mcp` with a real browser without a window, found, pictured, held, moved, read and joined (`browser/real.test.ts`: it needs the browser `FLEET_BROWSER` names, else Playwright's Chromium, and fails without it); a revive and a handoff start the supervisor with the `fleet` server and token the hub sends now, keep its own
when it sends none, and renew a session's record on trial with its new account (`daemon/restart.test.ts`); which conversation each way of starting again goes on in, after a copy, a `/clear`, a hook that names what is none, with another session in it, a copy in the background, a `/clear` or a `/resume` in that or in the terminal beside it, where Claude Code would not go on in it, and also of one an older node saved (`daemon/conversation.test.ts`, `daemon/conversation-refused.test.ts`); which session's trust in its folder a handoff carries, and that a prompt sent meanwhile is refused, one it cut is said to be cut, and a worker's first one is typed on the new account (`daemon/handoff.test.ts`); a stop that failed answered as such, tried again, its late end shown,
and no session moved to another account past it, on every system a real process that ignores the hang-up ended and shown so, a stop that comes between the two claudes of a handoff, or as what a stopped one started is still being ended, a session started again after such a stop, and a first prompt given up with the run it was for (`daemon/stop.test.ts`); how long one waits, what becomes of it behind a second question, in a queue, with nothing to say that it was taken or as another hand sent it, and what it says once it is given up (`session/first-prompt.test.ts`), also over a restart of the node (`daemon/first-prompt.test.ts`); a task's brief typed later as a note is, refused at once while keys may still show, and Lysica's with no Enter where the box shows a shell command (`session/note.test.ts`), and with a retry, for a task the owner filed, never in with words somebody left in the box or typed behind them, cut where a handoff takes both away, nor on a screen Fleet does not know held as hers are (`session/fleet-words.test.ts`); who the hub is asked for as a conversation starts, and that no hub, an old or a slow one never holds her up, through the hook's own command
(`daemon/digest.test.ts`); the reader: launched with no tool, MCP server or grant, its words in no event, opened by
nobody, its transcript deleted and no other, one at a time on a computer, none started on Windows (`daemon/reader.test.ts`);
the memory limit and the session cap, one written wrong too, who they refuse and who they never do (`daemon/memory-limit.test.ts`); that the process says so (`main.test.ts`); what a
session takes, the systems' own texts, a real busy process on this computer and (on Windows) a paged-out one, a slow or failing question and a limit that cannot be measured (`resources/*.test.ts`); the hub link's redial rule, a message of the hub's or its keeper's it cannot read, and the events kept for the next start, or for a hub that takes this node in (`link/*.test.ts`, `daemon/welcome.test.ts`, `keeper/channel.test.ts`); the data dir's lock, a holder
whose keeper is gone included
(`store/lock.test.ts`); account rules and folders
(`accounts/accounts.test.ts`), workdir listing (`workdirs/workdirs.test.ts`), a folder's one spelling (`workdirs/real-path.test.ts`), inside the roots, and one on a server that is off holding up nothing else (`daemon/folders.test.ts`);
a session's own worktree against real temporary repositories: where it lands, what is refused, which git can make one
(`workdirs/worktree.test.ts`), what a removal keeps and what it takes, a removal git gives up partway, a link that would lead
a delete outside, an ignored file that turns up while Fleet deletes, a file that turns up once it began (no `--force`), a
branch `-d` refuses (no `-D`), a locked one git refuses after Fleet's deletes, an edit git is told not to see, also one
hidden after the decision, and a tracked folder swapped for a link while Fleet deletes
(`workdirs/worktree-removal.test.ts`), the repository a worktree from a folder is made in (`workdirs/worktree.test.ts`),
hooks nowhere to plant, a failed git never waited on for ever, whether an error's words are git's own line, and on Windows
only what git started ended, never a process older than git or than the parent pid it names, nor one that ended before
the signal, the wait for it to end counted from when it was told (`workdirs/git.test.ts`), words planted on a stand-in
git's stderr in no refusal anyone but the owner reads (`workdirs/worktree.test.ts`), the verdict's every reason in its order and the owner's rule of six folders, no more
(`workdirs/worktree-rules.test.ts`), commands planted in a repository's own git settings (a filter, one behind an include that only the new worktree finds, a fetch of a missing
object, a submodule's) that run for no worktree made, taken back or removed, a setting nobody knows refused, the owner's words for it, never with a command that takes it out, the look before any other git,
ordinary repositories (https and ssh remotes, upstreams, husky's hooks, a sparse checkout) and the user's own filter that still work (`workdirs/repo-settings.test.ts`), the spawn's guard before and after git (`daemon/launch.test.ts`), an update that waits
for a spawn's worktree and a removal (`daemon/update.test.ts`), spawns under way and never behind a removal, a stop during a removal, a removal cut short before or after its deleting began, a session whose claude still runs, and two in one
repository (`daemon/worktrees.test.ts`), and through the daemon a
forget, an account's removal, a spawn into a worktree being removed, and a real git's refusal that quotes a `.git` file's
gitdir or a file a filter fails on, apart in `ownerError` (`daemon/worktree-session.test.ts`). The e2e suite runs real nodes against
fake-claude: sessions, rotation, durability across node, hub and crash restarts, hygiene (`hygiene.spec.ts`) and
updates under `fleet-keeper`, the rolled-back one included (`release.spec.ts`), and what sessions take with the limit on it
(`resources.spec.ts`).

## Observability
Everything that happens is an event sent to the hub (queued while the link is down, or the hub has not welcomed this node on it): session states, hooks, a prompt whose held Enter
could never be pressed, or which was not pressed behind the owner's words (`session.submit.undelivered`), a screen Fleet knows nothing of, or a box in shell mode, which held back what was the supervisor's (`session.screen.unknown`, once a start),
handoffs, account depletion and recovery, leftovers reaped (`session.orphan.reaped`), what became of a removed session's
worktree (`session.worktree`, once for each, however it went), an update's steps (`node.update.*`). What each session and the computer take goes up every 10 s as `resources`, with how long the reading took. The process logs to stderr with
a `[fleet-node]` prefix; what the hub or fleet-keeper sends that it cannot read, once, by its kind and field.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Node data dir», «Node <-> hub», «Session lifecycle» (with «A session's own worktree»)
«Vault» («Every session has one») and «Releases»; [ADR-040](../../docs/decisions/ADR-040-every-session-has-a-browser-the-owner-can-watch-hold-and-share.md); [ADR-025](../../docs/decisions/ADR-025-removing-a-session-removes-its-worktree-only-when-nothing-would-be-lost.md).
A new RPC: its schema in `@fleet/protocol`, its line in the spec, its case in `daemon/rpc.ts`, and a test. A new
state rule goes in `session/signals.ts`, one about a question in `session/questions.ts`, with a unit test; a new Claude Code screen starts in `@fleet/claude`.
