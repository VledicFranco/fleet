# The prompt box of Claude Code 2.1.353 on Windows, recorded raw (2026-12-20)

**Why:** before Fleet types a note of its own into a session, the node reads the prompt box off the screen and refuses
unless it is surely empty (`packages/claude/src/box.ts`). That rested on a reading of 2.1.112's code, never on a run:
the hint of an empty box drawn dim with an inverse first letter, typed words never dim, the cursor perhaps hidden.

**Setup:** Windows 11, Claude Code 2.1.353 (the native `claude.exe`; `claude --version` run in the environment below),
in a node-pty 1.1.0 PTY (ConPTY) of 120×40, `TERM=xterm-256color`, read through the repository's `TerminalMirror`
(@xterm/headless 6). The environment was built from scratch, nothing inherited whole: `PATH`, `SYSTEMROOT`,
`SystemDrive`, `WINDIR`, `COMSPEC`, `PATHEXT`, `OS`, `PROCESSOR_ARCHITECTURE`, `NUMBER_OF_PROCESSORS`; `TEMP`, `TMP`,
`HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and `CLAUDE_CONFIG_DIR` new empty folders; `ANTHROPIC_API_KEY` a made-up
value that is not a key; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DISABLE_AUTOUPDATER=1`, `DISABLE_TELEMETRY=1`
(the names are in each file's first record). No account, no login. The working folder was a new git project of three
commits inside the new home (shown here as `C:\Users\me\project`, on screen as `~\project`). The first run's dialogs
were answered on screen. **Nothing was sent:** no Enter was pressed while the box held words; a line break was put in
by a bracketed paste. The one request seen on screen: remote managed settings, rejected (401) for the made-up key.

**Files:** `run2.jsonl` (first start to every scene) and `run3.jsonl` (the same config folder again: focus lost and
regained), one JSON object a line: `t` ms since the start, `k` what (`spawn`, `o` bytes out, `i` bytes in, `r` resize,
`m` a scene's name, recorded after the screen settled, `kill`, `x` exit), `d` the data; "event n" is the record on line n + 1. `scenes.txt`: the screen at
each `m`, replayed from those files through `TerminalMirror`, written `‹dim›`, `«inverse»`, `‡a colour set by the
program‡`, `^` where the (hidden) cursor stood. The only change to the bytes: the folder's path in the trust dialog.

## What each scene showed (run 2, then run 3)
| Scene | The box's line | Note |
|---|---|---|
| 00–03 first run | none | theme; "Detected a custom API key in your environment" (Yes chosen); "Security notes" (Enter); "Trust this folder?" with `❯ No, exit` / `Yes, I trust this folder` |
| 04 empty at the start | `❯ « »` | the caret is an inverse blank; **no hint**, here and in every later empty box |
| 05 `hello` typed | `❯ hello« »` | typed words in the terminal's colour, never dim; the caret behind them |
| 06 Home | `❯ «h»ello` | the caret is the inverse first letter |
| 07 ctrl+u | `❯ « »` | "ctrl+y to paste deleted text" shown above the box for a while |
| 08 `?` | `❯ « »` | the shortcuts under the box ("backslash (\) then enter to add a line") |
| 09–10 Esc, Esc | `❯ « »` | Esc on an empty box writes nothing at all |
| 11 ← on the empty box | `‡❯ «‡d»‡escribe a task for a new session‡` | the agent view: "Your session moved to the background"; the hint's first letter inverse, the rest **grey `#a8a8a8` (38;2;168;168;168), not dim**; the rules around it dim (SGR 2) |
| 12–13 `x`, Backspace there | `❯ x« »`, then the hint again | |
| 14 Esc | `❯ « »` | back in the session |
| 15–16 `!`, Backspace | `‡! «‡ »`, then `❯ « »` | shell mode draws `!` where the mark was, it and its rules pink |
| 17 a paste of 1,500 characters | `❯ [Pasted text #1]« »` | the chip in the terminal's colour |
| 19 a paste of 30 lines | `❯ [Pasted text #2 +29 lines]« »` | |
| 21–22 `first`, a pasted line break, `second` | `❯ first` / `  « »`, then `  second« »` | "ctrl+g to edit in Notepad" above the box |
| 24 `@` | `❯ @« »` | the files listed above the box |
| 18, 20, 23, 25 ctrl+c | `❯ « »` | ctrl+c empties the box |
| 26–28 resized to 60×30 | `❯ « »`; words wrap onto a second line | |
| 29–30 the agent view at 60 and 30 columns | at 30, the hint **wraps** (`…for a new` / `session`), never cut with `…` | |
| run 3, 01 focus lost (`ESC [ O`) on an empty box | `❯` | no caret at all |
| run 3, 03–05 `hello`, focus lost, Home | `❯ hello« »`, `❯ hello`, then `❯ «h»ello` | a key draws the caret again |
| run 3, 08 focus lost in the agent view | `‡❯ describe a task for a new session‡` | all of it grey, no inverse letter |

**The cursor:** hidden in every scene. It is hidden as the first screen is drawn (`ESC[?25l`, run 2 event 6) and not
shown again while a screen of Claude Code's stands: only while the session gave way to the agent view at 60 columns
(`ESC[28;3H ESC[?25h`, at the box's start, then hidden and shown again for about 50 ms, run 2 events 447–452) and as the program ended. While
hidden it stands wherever ConPTY last wrote, not at the caret.

**Not seen:** the `Try "…"` hint of the main box and a suggestion after a turn (none showed, with no account, in an
empty folder or in this project), `Message @…`, a queued message. Linux and macOS: these bytes are ConPTY's rendering
of the console, not what Claude Code writes to a Unix terminal (the colours and styles are Claude Code's own, as SGR 2
passed through on the rules; where a Unix terminal's cursor stands was not checked).

**Also seen:** ← on an empty box starts a daemon (`claude daemon run --origin transient`, a `--bg-pty-host` and a
session of its own under it) that outlives the PTY; it was ended by its exact pid. A first run, in an empty folder
inside the user's own home, showed the same box and is not kept: its slash-command menu listed commands of a folder
above it.
