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
  «Configuration». Its surface is the hub link: the RPCs of `RpcMethods`, terminal frames up, events and inventory up.
  Under `fleet-keeper` (`FLEET_KEEPER=1`, with an IPC channel) it also speaks the keeper channel (`@fleet/protocol`'s
  `keeper.ts`): `up` once the hub welcomes it, `prepare` and `switch` for an update, answers to `health?`.
- `@fleet/node` (`src/index.ts`), for tests and tooling: `Daemon`, `ManagedSession`, the session state machine
  (`hookOutcome`, `screenOutcome`), the account rules (`statusAfterAuth`, `afterUsage`, `afterLimit`, `resetPassed`)
  and the workdir listing (`listWorkdirItems`, `listWorkdirs`, `resolveCwd`).

## Boundary
P-3 and P-4 hold here: every worker is the real `claude` in a PTY, its environment stripped of
`ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (by `@fleet/claude`); login state comes from `claude auth status`,
usage from the statusline and `/usage`; no credential is read. Sessions run only inside `FLEET_ROOTS`, but for
Fleet's own (a login, a probe, a reader), each in a folder under `scratch/`. Its own data lives in its data dir
(`state.json`, `outbox.json`, `node.lock`, `procs.json`, `accounts/`, `sessions/`, `scratch/`, `browser-profiles/`). A
session's vault grant (ADR-010) goes into that session's environment alone and into `state.json` (mode 0600) for resumes,
never into its `SessionInfo`, an event, a log or its command line; a browser profile outlives its sessions.
A reader is given other people's words: neither they nor its answer are in an event, its `SessionInfo` or its preview, its terminal is streamed to nobody, every
`session.*` call on it but the one that ends it is refused (`daemon/rpc.ts`), and its transcript is deleted. On Windows there is
none: a stop does not end `claude` there yet, so `account.read` is refused before anything starts and the hub asks the next computer.
Of a tool call an event holds the file, the command or the address; of a tool Fleet does not know, the names of its arguments alone
(a value can be a password typed into a page). Only the question itself, `pendingPermission.summary`, says all that a yes allows;
its `brief` is what the audit log may keep. `state.json` keeps no question and no preview of the screen, which shows such values too.

## Ports
`PtySpawner` (`@fleet/terminal`, a fake in tests), the `claude` binary (`FLEET_CLAUDE_BIN`, fake-claude in tests),
`@playwright/mcp`'s CLI (a session browser's MCP server, run by `claude`, with `FLEET_BROWSER`), the hub link (`link/`), the loopback hook receiver (`hooks/`) and the data dir (`store/`).

## Domain
The session state machine (`session/signals.ts`: hooks and screens to states, `sealOutcome`: what a reader's hooks may say,
and `restartBlocker`: whether a session may be stopped for an update now). What a session asks has one home (`session/questions.ts`): every question
whose hook came, what was answered to it, and the dialog it was seen with; the card and what may be typed are read from there. No words go into a session while a question is open, by its
state or by any menu on its screen, read again at that moment; an Enter held for one is pressed once the prompt box is back, into the same
process or not at all. A question ends with the very call it was about, done or failed, or by the screen: the prompt box has been back for a moment, or
after an answer another dialog stands there. A dialog that is not recognised is still a dialog. Another call's end, the turn's, or a queued prompt
takes nothing from a question whose menu stands there; where no menu does, the turn's end is enough, or a few seconds after an answer that Fleet
typed, so that a prompt box Fleet does not know holds nothing for good. A note of Fleet's (`session.note`, `session/note.ts`) goes only into the empty prompt box of an idle session where no other prompt of Fleet's is on its way: the box is read off the screen as drawn (`@fleet/claude`'s `boxRefusal`: as 2.1.353 draws it, the cursor hidden and the caret an inverse cell), after keys typed into it had 2 s to show, twice, the second time in the same step as the paste. The owner's keys (`session.input`) that come while a prompt of Fleet's is on its way in (from its first look; a note's from its paste), or while any wait, go into the prompt box once that prompt is gone, as they came, one a look that shows the box with nothing asked: never with it, nor in the read of its Enter, nor an Enter or an Esc read with other keys, nor into a dialog drawn since (`session/keys.ts`). A look counts only where it read all the terminal printed, with no key typed since, and what the last key did had the time to show (something printed after it, or 2 s). A dialog takes a key at once only where such a look shows it; else one key a look, while the next such look still shows that same dialog. What can no longer go where it was typed, or waited a minute for the box, is dropped, and an event says so. An answered question is never asked again, unless its key was lost; one whose
dialog never came is remembered for a while, so that a late dialog still asks all that its hook said, and is in no other question's way. Agents ask side
by side: the card is the question whose own words the dialog on the screen draws, judged anew at every look, and an answer is typed only into the dialog
of the question it was given to, as the key of the option that says it (a no where the menu has it, else Esc; a yes only where there is one). That a
question is the only one known is no proof: where the dialog speaks against it (another tool's, other values, the sandbox's own question about a
connection), or does not tell which of several it is, none is typed. Then an account's status
(`accounts/rules.ts`: logged in, depleted until its reset, recovered), and process hygiene: a stopped session takes
everything it started with it, a crash strands nothing, one daemon per data dir (RFC O-7).

## Inside
Components behind their `index.ts`, in one direction: `util.ts` ← `workdirs/`, `store/`, `hooks/`, `link/`,
`session/` (`managed-session.ts` one claude in a PTY; `signals.ts` its state rules; `questions.ts` what it asks; `note.ts` whether a note of Fleet's may go in now; `keys.ts` where the owner's keys go while one is on its way), `accounts/` (`rules.ts`,
`dirs.ts`) ← `daemon/` (`daemon.ts` the wiring and sessions; `account-book.ts` the accounts, their logins and their
hidden sessions, the probe and the reader; `probe.ts` the `/usage` reading; `reader.ts` one answer to one text
(`account.read`); `reaper.ts` leftover processes; `launch.ts` a session's MCP servers, charter, vault grant and browser resolved for
each start, its first record, and the revive guards; `browser.ts` the `playwright` server and its profile folder; `check.ts` a
task's read-only done-check under a session's folder (RFC 002 A-4); `rpc.ts` the hub's calls; `saved.ts` which sessions
`state.json` keeps, and as what; `update.ts` updating to a release; `extras.ts` the supervisor's MCP server, pointed at the release that runs) ← `keeper/` (`channel.ts` the node's
end of the keeper channel) ← `main.ts`.

## Verification
`npm --workspace @fleet/node test`: the state machine, what an event may say of a tool call, when a restart may happen and the canary's
verdict (`session/signals.test.ts`); when a question is asked, answered and over, on a clock the test moves
(`session/questions.test.ts`); what is typed, held or refused around one, and the owner's keys held around a prompt of Fleet's, or dropped where they can no longer go, against a stub PTY (`session/managed-session.test.ts`), and around
several, with a dialog that quotes another's words or is nobody's that is known (`session/side-by-side.test.ts`); a note of Fleet's into an empty box alone, read through the mirror and the classifier off screens drawn as Claude Code draws them (the box's rows of a run of 2.1.353 byte for byte, and every scene of the two recorded runs replayed whole, among them), with keys that show late or come during the paste, on a terminal read in chunks as a PTY hands them over, and the guard's two looks on a screen of their own (`session/note.test.ts`); an update waiting for the turns, the typing and the keeper's yes (`daemon/update.test.ts`);
what state.json keeps, never a question nor a preview, and a session that died on a release's trial as the trial found it (`daemon/saved.test.ts`), and a stop while starting leaves the saved sessions (`daemon/startup.test.ts`);
a vault grant and a browser through the daemon with a stub PTY: that session's environment alone, never SessionInfo or
an event, a revive and a restart keep them, one live session per profile, forget keeps the profile
(`daemon/vault-browser.test.ts`); the reader: launched with no tool, MCP server or grant, its words in no event, opened by
nobody, its transcript deleted and no other, none started on Windows (`daemon/reader.test.ts`);
the hub link's redial rule and the events kept for the next start (`link/link.test.ts`); the data dir's lock, a holder
whose keeper is gone included
(`store/lock.test.ts`); account rules and folders
(`accounts/accounts.test.ts`), workdir listing (`workdirs/workdirs.test.ts`). The e2e suite runs real nodes against
fake-claude: sessions, rotation, durability across node, hub and crash restarts, hygiene (`hygiene.spec.ts`) and
updates under `fleet-keeper`, the rolled-back one included (`release.spec.ts`).

## Observability
Everything that happens is an event sent to the hub (queued while the link is down): session states, hooks, a prompt whose held Enter
could never be pressed (`session.submit.undelivered`), keys of the owner's that were never typed (`session.input.dropped`, how many, never which),
handoffs, account depletion and recovery, leftovers reaped (`session.orphan.reaped`), an update's steps
(`node.update.*`). The process logs to stderr with
a `[fleet-node]` prefix.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Node data dir», «Node <-> hub», «Session lifecycle» and «Releases».
A new RPC: its schema in `@fleet/protocol`, its line in the spec, its case in `daemon/rpc.ts`, and a test. A new
state rule goes in `session/signals.ts`, one about a question in `session/questions.ts`, with a unit test; a new Claude Code screen starts in `@fleet/claude`.
