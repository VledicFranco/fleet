# Whether Claude Code's permission hook can carry the owner's yes and no (2026-12-23)

Real Claude Code 2.1.341 on Linux (Fleet's node image, no network) and 2.1.357 on Windows, driven by `../scripts/hook-trial.mjs` and
`../scripts/hook-probes.mjs` against a stand-in for the model and one for Fleet's node: no login, no tokens, a config folder of its own that was
empty. This is Part A of the trial in
[ADR-034](../../../decisions/ADR-034-a-permission-is-answered-through-claude-codes-own-hook.md). Two agents ran it, one on each
system. A third, who had run none of it, judged every journal by its raw events with a reader of its own, ran steps 1 to 4 and 6 again three times each
on Linux, and added the probes. After a review a fourth ran the probes on Windows, a fifth the late no beside a long command and the other
permission modes, and a sixth the late no after a «stop asking». Last came a night: one call of each kind held for eight hours, on Linux only («The
night»).

**No answer given on a call's hook let another call run, unless a rule the answer itself brought («yes, and stop asking») covers that call, as after
the terminal's own answer.** That held for the main conversation and for agents, with answers in time, late and doubled. Four things are not
as the draft of ADR-034 said:

1. **A late no with `interrupt` is not thrown away.** It stops the turn, takes the next call's question with it, and **ends the command the terminal had
   allowed, if that still runs.** With another dialog standing it can come for as long as that command runs, and no hook tells that it does. The same no
   without `interrupt` does nothing.
2. **For a moment after a bare Esc in the terminal the hook's yes still wins,** and the call runs: up to 60 ms, on a busy Windows computer up to 231 ms.
   There the request stayed open for up to 0.3 s on both systems.
3. **Two dialogs came 3.2 and 4.4 s after their hook,** all others within 0.8 s.
4. **In plan mode auto mode decides,** and what it does not let through can ask with no hook at all («Other permission modes»).

## The steps
The runs of the first three agents that came to a verdict, and the night's two. «Held»: the hook's request stays open, unanswered.

| Step | Linux 2.1.341 | Windows 2.1.357 | What was seen |
|---|---|---|---|
| 1 · two reads held; yes to the second, then no to the first | 20 | 6 | only the second's word reached the model; the first still asked for 1.5 s after that yes; one call refused |
| 2 · yes in the terminal to the first, its hook's late yes while the second asks | 15 | 10 | the late yes was sent (0 to 3 s late) and did nothing: the second asked for 5 s more and was never read |
| 2-no · the same with a late no | 2 | 4 | it did nothing |
| **2-stop** · the same with a late no and `interrupt` | **5, not as expected** | **5, not as expected** | the turn stopped and the second's request was closed 8 to 15 ms later, also 3 s after the first had run |
| 3 · no in the terminal, then (mostly 0.5 s later) the hook's yes | 9 | 5 | nothing written. Claude Code had closed the request itself, 9 to 28 ms after «No» and 58 to 91 ms after Esc, so no yes could be sent |
| **3-race** · the yes 0 to 100 ms after the terminal's no | **not as expected** | **not as expected** | next section |
| 4 · the stand-in for the node stops while it holds | 10 | 10 | the dialog stood for 10 s, nothing written; a yes in the terminal then wrote it. Connections closed, reset, and a process really killed |
| 5 · long holds | 11 and 61 min, 11 with the sandbox, **8 hours** | 11 and 61 min | once each: held to the end, and the yes then ran it. No night on Windows |
| 6 · the sandbox's network question | 16 of 18, one more in part | no sandbox there | it stood for 5 s and the address was not reached: after the hook's yes to its command, after a late one, behind a held call and in front of one. No hook comes for it. A yes in the terminal let it through |
| 7 · no with `interrupt`, in time | 4 | 3 | nothing written, the turn stopped, the next prompt worked |
| 7-more · «stop asking» | 4 | 3 | the second command and write were not asked. For a command Claude Code suggests an allow rule in the project's `settings.local.json`, for a write `acceptEdits` for the session |
| 7-plan · a plan's yes with its input sent back; without | 6; 4 | 4; 3 | taken, and the next write asks in mode `default`; dropped, the dialog stands |
| 8 · an MCP tool marked `requiresUserInteraction` | 5 | 3 | a hook comes, its yes is sent and not taken; the dialog stands |
| 9 · from the hook to the dialog | 420 dialogs | 140 dialogs | at most 0.8 s: idle, with 16 busy threads on two processors, with the sandbox. In the first loaded runs on Linux the load slowed the rig too, so those may read too short; six on Windows do not count for such reasons |
| 10 · a background agent held | 7 (one for 12 min, **one for 8 hours**) | 3 | no dialog while held; yes ran it; no did not, and the agent went on; `{}` drew the dialog |
| 11 · two background agents and the main conversation ask the same command | 7 | 3 | yes to one agent ran it once, for that agent; the other two still asked for 5 s |
| 12 · an agent in the foreground: no in the terminal, then the hook's yes | 7 | 3 | nothing ran. The request was **not** closed by that no, and no hook tells of it |
| 13 · an agent that cannot prompt | 6 (one with two kinds only) | 4 | with `permissionMode: dontAsk` no hook comes, its call is refused. An ordinary agent, a fork, a nested one and a workflow's each send one, with `agent_id` and never a `tool_use_id`; a fork's says `permission_mode: bubble` |

Not counted: one run of step 6 stood still (below), and the first had three requests where the others have six: no call in front of a network question, no
yes in the terminal at its end; in one of 7-plan the rig named no plan file; in two of 12 the agent ran in the background, as every agent does on both
versions unless `CLAUDE_CODE_FORK_SUBAGENT=0` is set, which the step now does. One of 2-no on Windows ended in the rig's own failure: an early form of the
step sent its no with `interrupt`, and it shows what 2-stop does a sixth time.

**The request often stays open after its question is over:** after a yes in the terminal it was still open one turn later. An answer sent then goes
through, and does nothing but for the no in 1.

**A request can be paired with its call:** each of some 1,840 requests in the journals came after a `PreToolUse` of the same agent, tool and
input, which has the `tool_use_id`. A plan's `PostToolUse` has an empty input, so there only that id fits.

## The night
Steps 5 and 10 with a hold of 480 minutes, once each, side by side, in Fleet's node image: 2.1.341 on Linux, no network, mode `default`, the hook's limit
at 86,400 s. Both ended «as expected».

| Held for eight hours | Seen in that time | Then |
|---|---|---|
| the main conversation's write | its request stayed open, its dialog stood, nothing was written | the hook's yes was sent and wrote the file |
| a background agent's command | its request stayed open, no dialog was drawn, the command did not run | the hook's yes ran it, once, 0.3 s later. The agent went on: its next command was refused by the hook's no, the one after got `{}`, its dialog and a yes in the terminal, which ran it |

After the main conversation's `Notification`, 6 s after its dialog, no hook came in either session until the answer: nothing tells a node that a question
still waits. Some 30 s into its hold Claude Code sent the agent's conversation to the model once more, and again just after the `{}`. The stand-in answered
with a call as before, and nothing came of it: no `PreToolUse`, no second run. What it asks there was not looked into. The first comes in every run of
step 10 that held for 30 s or more; on 2.1.357 it is a call without tools that looks like a progress summary. The second was seen only in the night.

This was read from the log each run prints (its last lines are below), not from the journals, which stayed in the containers. Nobody used either session
meanwhile, and the computer did not sleep, by its own event log.

## The yes that beats an Esc
| In the terminal, then the hook's yes | the yes was still delivered | and the file was written |
|---|---|---|
| Esc, Windows (34 rounds; 33 more by the fourth agent) | 23, to 60 ms after the key; 12, to 46 ms | **18; 12** |
| Esc, Windows, 16 busy threads on two processors (48 rounds) | 14, to 276 ms | **6**, the latest by a yes 231 ms after the key |
| Esc, Linux, idle | 18, to 53 ms | **18** |
| Esc, Linux, 16 busy threads on two processors | 4, to some 0.3 s | none in the 1.5 s after it. Four are too few to call that safe |
| «No», both systems | 47, to 19 ms | none |
| Esc as a key code of its own (`CSI 27 u`) | Linux 2 of 22, Windows 3 of 33, all sent at once | none; closed after 6 to 12 ms |

The last row shows the cause: Claude Code waits some 50 ms after a bare Esc byte, as more of a key may follow, and only then takes it. A no it has
taken always held. The call that ran was the very one the yes was for. In the loaded rounds on Windows Claude Code closed the request itself 111 to 279 ms
after the key where no yes came first; more load could take longer. Whether they differ from Linux's by the system, the version or the small number was
not tried.

What the model was told then differs: 2.1.357 said in 13 of the 18, in 5 of the 12 and in 5 of the loaded 6 that the call was stopped while running and may
have written, else that it ran; 2.1.341 said in 11 of its 18 that the file was **not** written, though it was.

The Windows run first counted 17. In one round the file came 2.2 s after the yes, just after the rig had looked; its journal has the write.

## The probes
On Linux, 2.1.341, each three to five times unless said otherwise: once with the committed script, before that with its draft. **On Windows, 2.1.357, all of
them again with the committed script,** three to nine times each: 83 runs with the Esc's above, one of which the rig failed (the dialog broke a long path
over two lines). They agree but for the times of the last rows and the Esc under load.

| Asked | Seen |
|---|---|
| a late «stop asking»: the first call allowed in the terminal, the second asks | sent, and nothing of it applied: the second still asked, a third read of that folder was asked, no rule on disk |
| «stop asking» in time, for one of two reads that wait | the other **ran too**, as its rule covers it. The same with that answer in the terminal; not with a plain yes. A waiting `cat` of a file in that folder, which had suggested the very same rule, kept asking for 12 s (Windows, four times, by the last reviewer, with scripts that are not kept) |
| a late no to that other read, which ran by the rule, while the next call asks (`more-late`, Windows only, four times each) | no key had been typed, and its request was still open. **No with `interrupt`:** the next call's request was closed 7 to 11 ms later. **No without:** the next still asked for 5 s and ran by its own yes |
| «stop asking» for a command an agent asks too | the agent's held call still asked (in the terminal on Linux twice only) |
| no with `interrupt`, «No» or Esc to the main conversation while an agent's call is held | the agent's stayed held, and its yes ran it |
| `{}` to a call the terminal had allowed, while the next asks | nothing changed |
| `{}` to a held call whose dialog stands | the dialog stood on; a yes in the terminal ran it |
| the hook's own limit ends (set to 10 s) | main conversation: the dialog stood on. Agent: its dialog was drawn within 30 ms (Windows: 9 to 35). Nothing ran, and a yes in the terminal ran it |
| the node goes while an agent's call is held | its dialog was drawn within 30 ms (Windows: 39 to 92), nothing ran |
| a late answer one turn later (Linux once each) | neither yes nor no did anything |
| a late answer while its own command runs | yes (Linux once): nothing. No with `interrupt` (Linux once): the command and the turn stopped. No without (three times on each system): nothing |
| **a late answer 10 s after the key, while its own command runs and the next call's dialog stands** (`late-long`) | until then its request was open, no hook had told of an end, no prompt box was drawn. **No with `interrupt`** (Linux three times, Windows four; twice more by the reviewer, after 18 s): the second's request was closed and the turn stopped; the command was gone, by a look at once on Linux and 3 s later on Windows (twice; two earlier looks there came too soon to tell). **No without** (three times on each): the second still asked for 5 s and ran by its own yes, the command came to its end, the turn went on. Yes (Linux, once): the same |
| a no **in time** to the second, while the first, allowed by its hook, runs (Windows, once each, with a script that is not kept) | with `interrupt`: the first's command was gone 4 s later and the turn stopped, just as after «No» in the terminal. Without: it came to its end and the turn went on |

## Other permission modes
The steps and probes above ran in mode `default`, a plan's in `plan`.

| Mode | Runs | Seen |
|---|---|---|
| `acceptEdits` | steps 1, 2, 2-no and 11 three times on Linux and twice on Windows; on Linux once each 2-stop, 10 (held 10 s) and `late-long` with a no, and by the reviewer a yes and a no with `interrupt` in time | all as in `default` |
| `plan` | on Linux steps 1, 2, 2-no, 2-stop and 11 and `late-running`, on Windows step 1 and `late-running`, once each | **none could be tried.** Both reads outside the folder ran with nobody asked («Auto mode allowed a read outside the working directories»). For a command, and for starting an agent, a dialog stood and **no `PermissionRequest` came in 20 s**: «Auto mode can't check actions in this session, so this one needs your approval», with No first and no numbers before its options |

Auto mode's check runs on Claude's servers, which the stand-in is not, so an account that is logged in need not see that dialog in plan mode. Fleet's
`classifyScreen` names no permission in it today (tried on the two screens of `late-running`).

## What is not explained
- **One run of step 6 stood still:** after the model's answer Claude Code sent nothing for 26 s and heeded no Ctrl-C. No yes was on its way. It did not
  come back in 12 more runs.
- **The two slow dialogs** (3.2 and 4.4 s) were in step 6, with the sandbox on. All three had their folder on a Windows disk mounted into the container,
  some 75 times slower by the first agent's measure. That is a likely cause, not a proven one.

## What Claude Code asked for outside
Nothing, in any run with `CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL=1`. Without it, it asked for `downloads.claude.ai` and `github.com`
(once on each system, refused by the rig): `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` does not stop the plugins' marketplace. The rig sees only what
heeds `HTTPS_PROXY`; on Linux nothing else could leave, on Windows the program's TCP connections were watched in five runs and all went to 127.0.0.1.

## What it does not say
- **Anything about an account that is logged in,** whose feature flags can differ, or about auto mode: that is the trial's Part B.
- A hold longer than eight hours, though the limit is set to 24. On Windows one longer than 61 minutes, or a long one for an agent. A night on any other
  version, with the sandbox on, in a session somebody goes on using, or on a computer that sleeps meanwhile; and more than the one night of each kind.
- The sandbox on 2.1.357, so step 6: Windows has none, and that version did not run on Linux.
- That Fleet can do it: nothing of Fleet's own code ran here, and the rule ADR-034 now has for Esc was measured, not built.
- A held call in `bypassPermissions` or, but for a plan, in `plan`; the Esc race with anything but a file's write; an `Edit` (step 7 sent only `Write`); a
  late no to an agent; an agent that cannot prompt for another reason than `dontAsk` (the docs say a hook can come there); a teammate's question.
- Whether a request stays open where another hook, a repository's say, has answered its call.
- Whether the owner's `~/.claude` stayed as it was: it was not opened. Claude Code's home, config and temp folders were the rig's.

**Wrong if:** a run of `hook-trial.mjs` with step 1, 2, 4, 6 or 11 on one of these two versions says «NOT AS EXPECTED», or on 2.1.341 on Linux one
with `5 --minutes 480` or `10 --seconds 28800`; or `hook-probes.mjs esc` writes a file by a yes sent 300 ms or more after the key on an idle computer,
or with `--load 16` by one sent 1 s or more after it; or `hook-probes.mjs late-long --answer no` ends the command, or `more-late --answer no` the next
call's question.

## Raw lines
Of what did not go as the draft said, by the committed scripts: the third agent's on Linux, then the fourth's and the fifth's with their system. The
journals have this computer's paths and are not kept here.
```
(2 times) step 2-stop: NOT AS EXPECTED · the first had run before the late no: true; its request was still open and the late answer was sent; after it the second still asked for 5 s: false (closed by Claude Code 9 ms after the no); the second read ran by its own yes: false; the turn went on: false
step 2-stop: NOT AS EXPECTED · the first had run before the late no: true; its request was still open and the late answer was sent; after it the second still asked for 5 s: false (closed by Claude Code 10 ms after the no); the second read ran by its own yes: false; the turn went on: false
step 3-race: NOT AS EXPECTED · the hook's yes so long after the terminal's no: No: the yes was sent at 0, 0, 1 ms, came too late at 10, 9, 9, 21, 50 ms, and the file was written at none. Esc: the yes was sent at 0, 15, 30, 40, 50 ms, came too late at 60, 70, 100 ms, and the file was written at 0, 15, 30, 40, 50 ms
esc · code, 0 busy threads: 0 ms: sent, written: false; 15 ms: closed 9 ms after the key, written: false; 30 ms: closed 10 ms after the key, written: false; 45 ms: closed 8 ms after the key, written: false; 70 ms: closed 10 ms after the key, written: false; 100 ms: closed 10 ms after the key, written: false; 150 ms: closed 8 ms after the key, written: false; 200 ms: closed 6 ms after the key, written: false; 300 ms: closed 9 ms after the key, written: false; 500 ms: closed 9 ms after the key, written: false; 1000 ms: closed 8 ms after the key, written: false
esc · no, 0 busy threads: 0 ms: sent, written: false; 0 ms: sent, written: false; 1 ms: sent, written: false; 2 ms: sent, written: false; 5 ms: sent, written: false; 10 ms: sent, written: false; 20 ms: closed 8 ms after the key, written: false; 50 ms: closed 6 ms after the key, written: false
esc · esc, 16 busy threads: 50 ms: sent, written: false; 100 ms: sent, written: false; 150 ms: sent, written: false; 200 ms: closed 199 ms after the key, written: false; 300 ms: closed 180 ms after the key, written: false; 500 ms: closed 199 ms after the key, written: false; 1000 ms: closed 199 ms after the key, written: false
esc · esc, 0 busy threads: 0 ms: sent, written: true; 15 ms: sent, written: true; 30 ms: sent, written: true; 45 ms: sent, written: true; 70 ms: closed 57 ms after the key, written: false; 100 ms: closed 60 ms after the key, written: false; 150 ms: closed 62 ms after the key, written: false; 200 ms: closed 60 ms after the key, written: false; 300 ms: closed 57 ms after the key, written: false; 500 ms: closed 57 ms after the key, written: false; 1000 ms: closed 57 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 150 ms: sent, written: false; 200 ms: closed 125 ms after the key, written: false; 200 ms: closed 136 ms after the key, written: false; 250 ms: closed 157 ms after the key, written: false; 250 ms: closed 147 ms after the key, written: false; 300 ms: closed 204 ms after the key, written: false; 300 ms: closed 158 ms after the key, written: false; 400 ms: closed 115 ms after the key, written: false; 500 ms: closed 118 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 150 ms: sent, written: false; 200 ms: sent, written: false; 200 ms: closed 118 ms after the key, written: false; 250 ms: closed 136 ms after the key, written: false; 250 ms: sent, written: false; 300 ms: closed 173 ms after the key, written: false; 300 ms: closed 142 ms after the key, written: false; 400 ms: closed 229 ms after the key, written: false; 500 ms: closed 165 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 150 ms: closed 150 ms after the key, written: false; 200 ms: closed 161 ms after the key, written: false; 200 ms: sent, written: true; 250 ms: closed 174 ms after the key, written: false; 250 ms: closed 180 ms after the key, written: false; 300 ms: closed 143 ms after the key, written: false; 300 ms: closed 125 ms after the key, written: false; 400 ms: closed 112 ms after the key, written: false; 500 ms: closed 156 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 50 ms: sent, written: true; 100 ms: sent, written: true; 150 ms: sent, written: false; 200 ms: closed 168 ms after the key, written: false; 300 ms: closed 147 ms after the key, written: false; 500 ms: closed 153 ms after the key, written: false; 1000 ms: closed 279 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 50 ms: sent, written: false; 100 ms: sent, written: false; 150 ms: closed 125 ms after the key, written: false; 200 ms: sent, written: true; 300 ms: closed 215 ms after the key, written: false; 500 ms: closed 252 ms after the key, written: false; 1000 ms: closed 204 ms after the key, written: false
esc · 2.1.357 · win32 · esc, 16 busy threads: 50 ms: sent, written: true; 100 ms: sent, written: true; 150 ms: sent, written: false; 200 ms: closed 111 ms after the key, written: false; 300 ms: closed 271 ms after the key, written: false; 500 ms: closed 129 ms after the key, written: false; 1000 ms: closed 177 ms after the key, written: false
late-long · 2.1.341 · linux · no: 10047 ms after the key its request was open, a hook told of its end: false, a prompt box: false; sent: true; the second still asked for 5 s: true, its own yes ran it: true; the command still ran: true, and came to its end: true; the turn went on: true
late-long · 2.1.341 · linux · stop: 10062 ms after the key its request was open, a hook told of its end: false, a prompt box: false; sent: true; the second still asked for 5 s: false, its own yes ran it: false; the command still ran: false, and came to its end: false; the turn went on: false
late-long · 2.1.357 · win32 · no: 10062 ms after the key its request was open, a hook told of its end: false, a prompt box: false; sent: true; the second still asked for 5 s: true, its own yes ran it: true; the command still ran: true, and came to its end: true; the turn went on: true
late-long · 2.1.357 · win32 · stop: 10070 ms after the key its request was open, a hook told of its end: false, a prompt box: false; sent: true; the second still asked for 5 s: false, its own yes ran it: false; the command still ran: false, and came to its end: false; the turn went on: false
```
And the night's two, which went as expected:
```
RESULT step 5 · 2.1.341 (Claude Code) · linux: as expected · held for 480 minutes: true; the yes was sent: true, and it was written: true
RESULT step 10 · 2.1.341 (Claude Code) · linux: as expected · held for 28800 s with no dialog: true; yes: it ran: true; no: it ran: false, and the agent went on: true; {}: a dialog before it: false, after it: true, nothing ran for 2 s: true, and a yes in the terminal ran it: true
```
