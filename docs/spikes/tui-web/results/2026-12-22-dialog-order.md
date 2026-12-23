# Where an Enter goes when a permission's dialog opens beside it (2026-12-22)

Real Claude Code 2.1.355 and 2.1.353 on Windows, permission mode `default`, one foreground `Write`, driven by
`../scripts/dialog-order.mjs` against a mock API: no login, no tokens. 25 runs: ten cases once on each version (20), two of them
once more on 2.1.355, and three on 2.1.355 with a hook's answer held back (A, B, C). Their raw lines are at the end.

**An Enter that follows words pasted before the dialog opened goes into the prompt box, also when the dialog has stood for 2 s.**
It answered the dialog in none of the 15 runs with such words: the race of N-13 (a dialog drawn between Fleet's last look and its Enter,
which then answers it) did not show. N-13 was seen only in `packages/node/src/session/box.testkit.ts:80-90`, a stand-in that
gives every Enter to the open dialog; `packages/fake-claude/src/tui/input.mjs:75` does the same.

| Enter pressed | words pasted before the dialog opened | empty box |
|---|---|---|
| 20 ms after the PermissionRequest hook came, no dialog yet | taken, the dialog opens and stays open (2 runs) | not run |
| 0 to 0.2 s after the dialog was drawn | taken, the dialog stays open (6 runs) | ignored, the dialog stays open (4 runs, to 0.1 s) |
| 0.6 and 2 s after | taken, the dialog stays open (5 runs) | **answers the dialog: the file is written** (5 runs) |

Both versions gave the same results. The table counts the 22 runs without a held hook; in C the Enter came 0.6 s after the dialog was drawn,
with words in the box, and they were taken too.

**Taken** means one thing here: Claude Code's `UserPromptSubmit` hook came with those words. It came with the dialog still
open (in B before there was one; in the 20 ms runs the order was not logged), so before the turn was over. Where its time was logged (B and
C) it came 7 ms after the Enter, and the words reached the model only as the script's closing Ctrl-C ended the dialog.

**The dialog does not wait for the PermissionRequest hook's answer** (2.1.355, two runs): with that answer held 3 s it was drawn 0.3 and
0.5 s after the hook came. Answered at once, it was drawn 0.01 to 0.04 s after (three runs, one on 2.1.353), so a held answer may still delay it a
little. This confirms the comment in `packages/node/src/hooks/receiver.ts:3-4` and `:35`, corrected in f481d905; a comment in
anthropics/claude-code#12176 says the same. **It does wait for PreToolUse's** (2.1.355, one run): with that one held 3 s, words
pasted and entered meanwhile were taken at once, and the dialog came after the hook's answer.

## What says otherwise in Fleet
Listed, not changed here. Lines as of e925a30f.
- `packages/node/src/session/box.testkit.ts:80-90` and `packages/fake-claude/src/tui/input.mjs:75`: the open dialog takes the Enter,
  with words in the box too, and from its first moment (here an empty box's Enter was ignored for the first 0.1 s).
- `packages/node/src/session/box.testkit.ts:93` (with its `queue`) and `packages/fake-claude/src/tui/flows.mjs:174`: a prompt entered while it
  works waits until the turn ends, and only then sends `UserPromptSubmit` (`flows.mjs:117`). Here the hook came during the turn.
- `docs/spec.md:1366`, «a key typed at a dialog answers that dialog»: not an Enter with such words in the box, nor an empty box's in the
  first 0.1 s.
- `docs/spec.md:1369`, on a prompt typed while the session works: it reckons with «a dialog that took its Enter», which nothing on the
  screen tells from Claude Code's queue. Here no dialog took an Enter with such words in the box, and `UserPromptSubmit` came with the
  dialog open.

**Not put in question:** Fleet types nothing while a dialog stands (`docs/spec.md:154`, `:1361`). No run typed words at a dialog that
already stood, and an empty box's Enter does answer one.

## Not checked
- Pasting into a dialog that already stands; digits or any key but Enter with words in the box.
- An empty box's Enter between 0.1 and 0.6 s; a prompt entered while the model answers or a tool runs; held hooks on 2.1.353.
- Linux and macOS, other tools' dialogs, several dialogs at once, a computer under load.
- Background agents: anthropics/claude-code#82150 reports that their dialog does wait for the PermissionRequest hook.

## The script
Changed after the runs, and not run since: its cleanup (it now stops the Claude Code it started and removes its temp folder in a
`finally`, and exits 1 if that process still runs, the folder is left or the script failed), and Git Bash's path, which can now come from the
environment. Its syntax was checked, and the new cleanup alone was tried on plain Node processes. What it measures is as it was. The three held runs used its first draft, without the timed Enter; the 20 a copy that differs in its header, its dummy
key and where it finds its modules.

## Raw lines
The 20 runs. `paste=pre`: words pasted when PreToolUse's hook came, before any dialog; `none`: an empty box. `drawn for`: in ms.
```
[2.1.355 paste=pre Enter 0ms after drawn] ENTER; dialog on screen: true drawn for 15 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.355 paste=pre Enter 100ms after drawn] ENTER; dialog on screen: true drawn for 108 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.355 paste=pre Enter 600ms after drawn] ENTER; dialog on screen: true drawn for 607 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.355 paste=pre Enter 2000ms after drawn] ENTER; dialog on screen: true drawn for 2015 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.355 paste=none Enter 0ms after drawn] ENTER; dialog on screen: true drawn for 16 RESULT Enter did not answer it | prompt taken: false | dialog still open: true
[2.1.355 paste=none Enter 100ms after drawn] ENTER; dialog on screen: true drawn for 109 RESULT Enter did not answer it | prompt taken: false | dialog still open: true
[2.1.355 paste=none Enter 600ms after drawn] ENTER; dialog on screen: true drawn for 605 RESULT Enter ANSWERED THE DIALOG (file written) | prompt taken: false | dialog still open: false
[2.1.355 paste=none Enter 2000ms after drawn] ENTER; dialog on screen: true drawn for 2004 RESULT Enter ANSWERED THE DIALOG (file written) | prompt taken: false | dialog still open: false
[2.1.355 paste=pre Enter 20ms after hook] ENTER; dialog on screen: false drawn for - RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.355 paste=pre Enter 200ms after hook] ENTER; dialog on screen: true drawn for 189 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=pre Enter 0ms after drawn] ENTER; dialog on screen: true drawn for 16 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=pre Enter 100ms after drawn] ENTER; dialog on screen: true drawn for 108 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=pre Enter 600ms after drawn] ENTER; dialog on screen: true drawn for 602 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=pre Enter 2000ms after drawn] ENTER; dialog on screen: true drawn for 2008 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=none Enter 0ms after drawn] ENTER; dialog on screen: true drawn for 16 RESULT Enter did not answer it | prompt taken: false | dialog still open: true
[2.1.353 paste=none Enter 100ms after drawn] ENTER; dialog on screen: true drawn for 109 RESULT Enter did not answer it | prompt taken: false | dialog still open: true
[2.1.353 paste=none Enter 600ms after drawn] ENTER; dialog on screen: true drawn for 608 RESULT Enter ANSWERED THE DIALOG (file written) | prompt taken: false | dialog still open: false
[2.1.353 paste=none Enter 2000ms after drawn] ENTER; dialog on screen: true drawn for 2011 RESULT Enter ANSWERED THE DIALOG (file written) | prompt taken: false | dialog still open: false
[2.1.353 paste=pre Enter 20ms after hook] ENTER; dialog on screen: false drawn for - RESULT Enter did not answer it | prompt taken: true | dialog still open: true
[2.1.353 paste=pre Enter 200ms after hook] ENTER; dialog on screen: true drawn for 174 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
```
Once more on 2.1.355, with words and with an empty box, 600 ms after the dialog was drawn:
```
ENTER; dialog on screen: true drawn for 611 RESULT Enter did not answer it | prompt taken: true | dialog still open: true
ENTER; dialog on screen: true drawn for 606 RESULT Enter ANSWERED THE DIALOG (file written) | prompt taken: false | dialog still open: false
```
The three held runs, in ms from the script's start, without their screens (they show the computer's folders) and their exit lines. In C
the words went in 16 ms before the dialog was drawn. Before them one run in Claude Code's own default mode, `auto`, drew no dialog; it is not counted.
```
=== A: PermissionRequest held 3 s
  2590 first prompt sent
  2615 hook in  UserPromptSubmit
  2622 hook out UserPromptSubmit dialog on screen: false
  2647 api: main call; answers Write | last has second words: false
  2657 hook in  PreToolUse
  2668 hook out PreToolUse dialog on screen: false
  2701 hook in  PermissionRequest (held 3000)
  3211 *** DIALOG DRAWN
  5712 hook out PermissionRequest dialog on screen: true
 10599 file written: false
 10942 *** dialog gone
=== B: PreToolUse held 3 s, words typed and Enter meanwhile
  2597 first prompt sent
  2618 hook in  UserPromptSubmit
  2628 hook out UserPromptSubmit dialog on screen: false
  2652 api: main call; answers Write | last has second words: false
  2659 hook in  PreToolUse (held 3000)
  2972 paste
  3568 ENTER; dialog on screen: false
  3575 hook in  UserPromptSubmit
  3584 hook out UserPromptSubmit dialog on screen: false
  5663 hook out PreToolUse dialog on screen: false
  5690 hook in  PermissionRequest
  5691 hook out PermissionRequest dialog on screen: false
  5726 *** DIALOG DRAWN
 10603 file written: false
 10959 api: main call; answers text | last has second words: true
 10959 *** dialog gone
 11000 hook in  Stop
 11004 hook out Stop dialog on screen: false
=== C: PermissionRequest held 3 s, words typed and Enter meanwhile
  2581 first prompt sent
  2603 hook in  UserPromptSubmit
  2612 hook out UserPromptSubmit dialog on screen: false
  2633 api: main call; answers Write | last has second words: false
  2642 hook in  PreToolUse
  2643 hook out PreToolUse dialog on screen: false
  2670 hook in  PermissionRequest (held 3000)
  2971 paste
  2987 *** DIALOG DRAWN
  3576 ENTER; dialog on screen: true
  3583 hook in  UserPromptSubmit
  3592 hook out UserPromptSubmit dialog on screen: true
  5678 hook out PermissionRequest dialog on screen: true
 10592 file written: false
 10925 api: main call; answers text | last has second words: true
 10952 *** dialog gone
 10965 hook in  Stop
 10968 hook out Stop dialog on screen: false
```
