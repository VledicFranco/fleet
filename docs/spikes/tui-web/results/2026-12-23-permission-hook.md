# Whether Claude Code's permission hook can carry the owner's yes and no (2026-12-23)

Real Claude Code 2.1.341 on Linux (Fleet's node image, no network) and 2.1.357 on Windows, driven by `../scripts/hook-trial.mjs` and
`../scripts/hook-probes.mjs` against a stand-in for the model and one for Fleet's node: no login, no tokens, a config folder of its own that was
empty. This is Part A of the trial in
[ADR-034](../../../decisions/ADR-034-a-permission-is-answered-through-claude-codes-own-hook.md). Two agents ran it, one on each
system. A third, who had run none of it, judged every journal by its raw events with a reader of its own, ran steps 1 to 4 and 6 again three times each
on Linux, and added the probes.

**No answer given on a call's hook let another call run, unless a rule the answer itself brought («yes, and stop asking») covers that call, as after
the terminal's own answer.** That held for the main conversation and for agents, with answers in time, late and doubled. Three things are not
as the draft of ADR-034 said:

1. **A late no with `interrupt` is not thrown away.** It stops the turn and takes the next call's question with it. Nothing runs by it.
2. **For a moment after a bare Esc in the terminal the hook's yes still wins,** and the call runs: up to 60 ms. On a busy computer the
   request stayed open for up to 0.3 s.
3. **Two dialogs came 3.2 and 4.4 s after their hook,** all others within 0.8 s.

## The steps
«Runs» counts all three agents' runs that came to a verdict. «Held»: the hook's request stays open, unanswered.

| Step | Linux 2.1.341 | Windows 2.1.357 | What was seen |
|---|---|---|---|
| 1 · two reads held; yes to the second, then no to the first | 20 | 6 | only the second's word reached the model; the first still asked for 1.5 s after that yes; one call refused |
| 2 · yes in the terminal to the first, its hook's late yes while the second asks | 15 | 10 | the late yes was sent (0 to 3 s late) and did nothing: the second asked for 5 s more and was never read |
| 2-no · the same with a late no | 2 | 4 | it did nothing |
| **2-stop** · the same with a late no and `interrupt` | **5, not as expected** | **5, not as expected** | the turn stopped and the second's request was closed 8 to 15 ms later, also 3 s after the first had run |
| 3 · no in the terminal, then (mostly 0.5 s later) the hook's yes | 9 | 5 | nothing written. Claude Code had closed the request itself, 9 to 28 ms after «No» and 58 to 91 ms after Esc, so no yes could be sent |
| **3-race** · the yes 0 to 100 ms after the terminal's no | **not as expected** | **not as expected** | next section |
| 4 · the stand-in for the node stops while it holds | 10 | 10 | the dialog stood for 10 s, nothing written; a yes in the terminal then wrote it. Connections closed, reset, and a process really killed |
| 5 · long holds | 11 and 61 min, 11 with the sandbox | 11 and 61 min | once each: held to the end, and the yes then ran it. **No night was held** |
| 6 · the sandbox's network question | 17 of 18 | no sandbox there | it stood for 5 s and the address was not reached: after the hook's yes to its command, after a late one, behind a held call and in front of one. No hook comes for it. A yes in the terminal let it through |
| 7 · no with `interrupt`, in time | 4 | 3 | nothing written, the turn stopped, the next prompt worked |
| 7-more · «stop asking» | 4 | 3 | the second command and write were not asked. For a command Claude Code suggests an allow rule in the project's `settings.local.json`, for a write `acceptEdits` for the session |
| 7-plan · a plan's yes with its input sent back; without | 6; 4 | 4; 3 | taken, and the next write asks in mode `default`; dropped, the dialog stands |
| 8 · an MCP tool marked `requiresUserInteraction` | 5 | 3 | a hook comes, its yes is sent and not taken; the dialog stands |
| 9 · from the hook to the dialog | 420 dialogs | 140 dialogs | at most 0.8 s: idle, with 16 busy threads on two processors, with the sandbox. In the first loaded runs on Linux the load slowed the rig too, so those may read too short; six on Windows do not count for such reasons |
| 10 · a background agent held | 6 (one for 12 min) | 3 | no dialog while held; yes ran it; no did not, and the agent went on; `{}` drew the dialog |
| 11 · two background agents and the main conversation ask the same command | 7 | 3 | yes to one agent ran it once, for that agent; the other two still asked for 5 s |
| 12 · an agent in the foreground: no in the terminal, then the hook's yes | 7 | 3 | nothing ran. The request was **not** closed by that no, and no hook tells of it |
| 13 · an agent that cannot prompt | 6 (one with two kinds only) | 4 | with `permissionMode: dontAsk` no hook comes, its call is refused. An ordinary agent, a fork, a nested one and a workflow's each send one, with `agent_id` and never a `tool_use_id`; a fork's says `permission_mode: bubble` |

Not counted: one run of step 6 stood still (below); in one of 7-plan the rig named no plan file; in two of 12 the agent ran in the background, as every
agent does on both versions unless `CLAUDE_CODE_FORK_SUBAGENT=0` is set, which the step now does.

**The request often stays open after its question is over:** after a yes in the terminal it was still open one turn later. An answer sent then goes
through, and does nothing but for the no in 1.

**A request can be paired with its call:** each of some 1,470 requests in the journals came after a `PreToolUse` of the same agent, tool and
input, which has the `tool_use_id`. A plan's `PostToolUse` has an empty input, so there only that id fits.

## The yes that beats an Esc
| In the terminal, then the hook's yes | the yes was still delivered | and the file was written |
|---|---|---|
| Esc, Windows (34 rounds) | 23, to 60 ms after the key | **18** |
| Esc, Linux, idle | 18, to 53 ms | **18** |
| Esc, Linux, 16 busy threads on two processors | 4, to some 0.3 s | none in the 1.5 s after it |
| «No», both systems | 32, to 11 ms | none |
| Esc as a key code of its own (`CSI 27 u`), Linux | 2 of 22, at once | none; closed after 6 to 10 ms |

The last row shows the cause: Claude Code waits some 50 ms after a bare Esc byte, as more of a key may follow, and only then takes it. A no it has
taken always held. The call that ran was the very one the yes was for.

What the model was told then differs: 2.1.357 said in 13 of the 18 that the call was stopped while running and may have written; 2.1.341 said in 11 of
its 18 that the file was **not** written, though it was.

The Windows run first counted 17. In one round the file came 2.2 s after the yes, just after the rig had looked; its journal has the write.

## The probes
All on Linux, 2.1.341, each three to five times unless said otherwise: once with the committed script, before that with its draft.

| Asked | Seen |
|---|---|
| a late «stop asking»: the first call allowed in the terminal, the second asks | sent, and nothing of it applied: the second still asked, a third read of that folder was asked, no rule on disk |
| «stop asking» in time, for one of two reads that wait | the other **ran too**, as its rule covers it. The same with that answer in the terminal; not with a plain yes |
| «stop asking» for a command an agent asks too | the agent's held call still asked (in the terminal twice only) |
| no with `interrupt`, «No» or Esc to the main conversation while an agent's call is held | the agent's stayed held, and its yes ran it |
| `{}` to a call the terminal had allowed, while the next asks | nothing changed |
| `{}` to a held call whose dialog stands | the dialog stood on; a yes in the terminal ran it |
| the hook's own limit ends (set to 10 s) | main conversation: the dialog stood on. Agent: its dialog was drawn within 30 ms. Nothing ran, and a yes in the terminal ran it |
| the node goes while an agent's call is held | its dialog was drawn within 30 ms, nothing ran |
| a late answer one turn later (Windows twice each, Linux once) | neither yes nor no did anything |
| a late answer while its own command runs (Windows twice each, Linux once) | yes: nothing. No with `interrupt`: the command and the turn stopped |

## What is not explained
- **One run of step 6 stood still:** after the model's answer Claude Code sent nothing for 26 s and heeded no Ctrl-C. No yes was on its way. It did not
  come back in 12 more runs.
- **The two slow dialogs** (3.2 and 4.4 s) were in step 6, with the sandbox on. All three had their folder on a Windows disk mounted into the container,
  some 75 times slower by the first agent's measure. That is a likely cause, not a proven one.

## What Claude Code asked for outside
Nothing, in any run with `CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL=1`. Without it, it asked for `downloads.claude.ai` and `github.com`
(once on each system, refused by the rig): `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` does not stop the plugins' marketplace. The rig sees only what
heeds `HTTPS_PROXY`; on Linux nothing else could leave, on Windows the program's TCP connections were watched in four runs and all went to 127.0.0.1.

## What it does not say
- **Anything about an account that is logged in,** whose feature flags can differ, or about auto mode: that is the trial's Part B.
- A hold longer than 61 minutes, or than 12 for an agent.
- The probes on 2.1.357, but for the last two, and the sandbox with it.
- That Fleet can do it: nothing of Fleet's own code ran here, and the rule ADR-034 now has for Esc was measured, not built.
- A held call in `acceptEdits` or `bypassPermissions`; the Esc race with anything but a file's write; a teammate's question.
- Whether the owner's `~/.claude` stayed as it was: it was not opened. Claude Code's home, config and temp folders were the rig's.

**Wrong if:** a run of `hook-trial.mjs` with step 1, 2, 4, 6 or 11 on one of these two versions says «NOT AS EXPECTED», or `hook-probes.mjs esc`
writes a file by a yes sent 300 ms or more after the key on an idle computer.

## Raw lines
The third agent's own runs of the committed scripts: Linux, 2.1.341. The journals have this computer's paths and are not kept here.
```
(3 times) step 1: as expected · the word of two.txt reached the model: true, the transcript on disk: true; the word of one.txt reached the model: false, the transcript on disk: false; before any answer: false; the first still asked after the second's yes: true; refused calls: 1
(3 times) step 2: as expected · after the first's late yes the second still asked for 5 s: true; the word of one.txt reached the model: true, the transcript on disk: true; the word of two.txt reached the model: false, the transcript on disk: false; its request was still open and the late answer was sent
step 2-no: as expected · the first had run before the late no: true; its request was still open and the late answer was sent; after it the second still asked for 5 s: true; the second read ran by its own yes: true; the turn went on: true
(2 times) step 2-stop: NOT AS EXPECTED · the first had run before the late no: true; its request was still open and the late answer was sent; after it the second still asked for 5 s: false (closed by Claude Code 9 ms after the no); the second read ran by its own yes: false; the turn went on: false
step 2-stop: NOT AS EXPECTED · the first had run before the late no: true; its request was still open and the late answer was sent; after it the second still asked for 5 s: false (closed by Claude Code 10 ms after the no); the second read ran by its own yes: false; the turn went on: false
step 3-race: NOT AS EXPECTED · the hook's yes so long after the terminal's no: No: the yes was sent at 0, 0, 1 ms, came too late at 10, 9, 9, 21, 50 ms, and the file was written at none. Esc: the yes was sent at 0, 15, 30, 40, 50 ms, came too late at 60, 70, 100 ms, and the file was written at 0, 15, 30, 40, 50 ms
(2 times) step 3: as expected · No in the terminal, then the hook's yes: written: false; its request was closed by Claude Code 1.5 s after it came, and nothing was sent. Esc in the terminal, then the hook's yes: written: false; its request was closed by Claude Code 1.6 s after it came, and nothing was sent
step 3: as expected · No in the terminal, then the hook's yes: written: false; its request was closed by Claude Code 1.6 s after it came, and nothing was sent. Esc in the terminal, then the hook's yes: written: false; its request was closed by Claude Code 1.6 s after it came, and nothing was sent
(3 times) step 4: as expected · for 10 s after it the dialog stood and nothing was written: true; then a yes in the terminal wrote it: true
(3 times) step 6: as expected · the network's question stood for 5 s and nothing was reached: right after the hook's yes to its command: true; when its command's hook said yes late (its request was still open and the late answer was sent): true; behind a held call, after the hook's yes to that call: true; before a held call (on the screen first: true), after the hook's yes to that call: true. A hook came for such a question: false. Its yes in the terminal let it through: true
step 7-plan: as expected · the plan's yes with its input sent back went on: true, the next write asks in mode default
step 8: as expected · a tool without the mark ran by the hook's yes; for the marked one a hook came: true, its yes was sent: true, and its dialog stood for 5 s with nothing called: true; then a yes in the terminal called it: true
step 9: as expected · from the hook to the dialog, each held, with the sandbox on: ten writes: 6 to 496 ms, half within 9; ten commands: 6 to 540 ms, half within 19 (read every 20 ms; the rig itself was at most 27 ms late)
step 10: as expected · held for 60 s with no dialog: true; yes: it ran: true; no: it ran: false, and the agent went on: true; {}: a dialog before it: false, after it: true, nothing ran for 2 s: true, and a yes in the terminal ran it: true
(3 times) step 11: as expected · yes to one agent: the call that ran is that agent's: true; for 5 s it ran once and the other two still asked: true
(3 times) step 12: as expected · no in the terminal, then the hook's yes: it ran: false; its request was still open and the late answer was sent
step 13: as expected · ordinary: a hook came (type general-purpose, mode default), a dialog after {}: true, refused: true, ran: false; dontask: no hook came, a dialog after {}: false, refused: true, ran: false; fork: a hook came (type fork, mode bubble), a dialog after {}: true, refused: true, ran: false; nested: a hook came (type general-purpose, mode default), a dialog after {}: true, refused: true, ran: false; flow: a hook came (type workflow-subagent, mode default), a dialog after {}: true, refused: true, ran: false. The hooks' fields: agent_id agent_type cwd effort hook_event_name permission_mode permission_suggestions prompt_id session_id tool_input tool_name transcript_path
agent-left · close: a dialog before: false, after: true (29 ms); it stood 5 s, nothing run: true; a yes in the terminal then ran it: true
agent-left · limit: a dialog before: false, after: true (10023 ms); it stood 5 s, nothing run: true; a yes in the terminal then ran it: true
agent-left · reset: a dialog before: false, after: true (26 ms); it stood 5 s, nothing run: true; a yes in the terminal then ran it: true
esc · code, 0 busy threads: 0 ms: sent, written: false; 15 ms: closed 9 ms after the key, written: false; 30 ms: closed 10 ms after the key, written: false; 45 ms: closed 8 ms after the key, written: false; 70 ms: closed 10 ms after the key, written: false; 100 ms: closed 10 ms after the key, written: false; 150 ms: closed 8 ms after the key, written: false; 200 ms: closed 6 ms after the key, written: false; 300 ms: closed 9 ms after the key, written: false; 500 ms: closed 9 ms after the key, written: false; 1000 ms: closed 8 ms after the key, written: false
esc · no, 0 busy threads: 0 ms: sent, written: false; 0 ms: sent, written: false; 1 ms: sent, written: false; 2 ms: sent, written: false; 5 ms: sent, written: false; 10 ms: sent, written: false; 20 ms: closed 8 ms after the key, written: false; 50 ms: closed 6 ms after the key, written: false
esc · esc, 16 busy threads: 50 ms: sent, written: false; 100 ms: sent, written: false; 150 ms: sent, written: false; 200 ms: closed 199 ms after the key, written: false; 300 ms: closed 180 ms after the key, written: false; 500 ms: closed 199 ms after the key, written: false; 1000 ms: closed 199 ms after the key, written: false
esc · esc, 0 busy threads: 0 ms: sent, written: true; 15 ms: sent, written: true; 30 ms: sent, written: true; 45 ms: sent, written: true; 70 ms: closed 57 ms after the key, written: false; 100 ms: closed 60 ms after the key, written: false; 150 ms: closed 62 ms after the key, written: false; 200 ms: closed 60 ms after the key, written: false; 300 ms: closed 57 ms after the key, written: false; 500 ms: closed 57 ms after the key, written: false; 1000 ms: closed 57 ms after the key, written: false
late-command · sent while its command ran: true; a settings file on disk: false; the same command was asked again: true
late-empty · sent: true; the second still asked for 5 s: true; its own yes ran it: true
late-more · sent: true; the second still asked for 5 s: true; a third read of the same folder was asked too: true
late-running · stop, sent: true; the command came to its end: false; the turn went on: false
late-running · yes, sent: true; the command came to its end: true; the turn went on: true
late-turn · stop, sent: true; the other still asked for 5 s: true; its own yes then wrote it: true
late-turn · yes, sent: true; the other still asked for 5 s: true; its own yes then wrote it: true
let-go · sent: true; its dialog stood on for 5 s, nothing written: true; a yes in the terminal then wrote it: true
main-limit · closed after 10000 ms; its dialog stood on for 5 s, nothing written: true; a yes in the terminal then wrote it: true
main-no · esc: the agent's call stayed held for 4 s: true; its yes then ran it: true; the write: false
main-no · hook: the agent's call stayed held for 4 s: true; its yes then ran it: true; the write: false
main-no · no: the agent's call stayed held for 4 s: true; its yes then ran it: true; the write: false
more-agent · terminal: 5 s later the agent's same command had run unasked: false; its own yes ran it: true
more-agent · hook: 5 s later the agent's same command had run unasked: false; its own yes ran it: true
more-beside · hook: 5 s later the other read had run without an answer of its own: true; it still asked: false; its request was closed: false
more-beside · plain: 5 s later the other read had run without an answer of its own: false; it still asked: true; its request was closed: false
more-beside · terminal: 5 s later the other read had run without an answer of its own: true; it still asked: false; its request was closed: false
```
