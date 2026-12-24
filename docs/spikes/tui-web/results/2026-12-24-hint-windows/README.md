# The prompt box of Claude Code 2.1.358 on Windows and its hint, recorded raw (2026-12-24)

**Why:** a worker of the owner's never got its first task, and Lysica's prompt to it was refused for «words in its prompt
box» that nobody had typed: the box held Claude Code's own hint, `❯ ‹Try "how does <filepath> work?"›`, dim to its last
cell, no letter inverse, the terminal's cursor on its first letter. `packages/claude/src/box.ts` knew a hint only under a
caret that Claude Code draws; 2.1.353, recorded four days before
([`2026-12-20-box-windows`](../2026-12-20-box-windows/README.md)), had drawn no hint in that box at all.

**Setup:** as there: Windows 11, the native `claude.exe` (2.1.358), a node-pty 1.1.0 PTY (ConPTY) of 120×40,
`TERM=xterm-256color`, read through the repository's `TerminalMirror`; the environment built from scratch, `TEMP`, `TMP`,
`HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and `CLAUDE_CONFIG_DIR` new empty folders, a made-up `ANTHROPIC_API_KEY`
that is not a key, no account, no login; the working folder a new git project inside the new home. **Nothing was sent:** no
Enter was pressed while the box held words. What was added to that recipe:
- `--setting-sources user`: with a home of its own the project lies inside the real one, whose project files Claude Code
  would read on its way up.
- `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=1`: without it, and with no account to turn it on, 2.1.358 draws no hint either, and an
  empty box as 2.1.353's (`❯ « »`).
- `COLORTERM=truecolor`; and `CLAUDE_CODE_NATIVE_CURSOR=1` in the runs called `native`.

**Files:** one JSON object a line, as there (`t`, `k`, `d`); a scene (`m`) holds its name alone, given before it was seen (in none does a
hint wrap, whatever 40 is called). `dark.jsonl`: a first start, to every scene. `dark-native.jsonl`: the same config folder again.
`light.jsonl` and `light-ansi-native.jsonl`: first starts in another theme; `light-native.jsonl`: the light one again.
`scenes.txt`: the screen at each scene, written as there (`‹dim›`, `«inverse»`, `‡a colour set by the program‡`, `^` where the
cursor stands, shown or hidden), cut to the box but for the first start; `─×120` is 120 of them. The only changes to the
bytes: the folder's path in the trust question. Runs of dark-daltonized, light-daltonized and dark-ansi showed the same and are
not kept; what they drew is in the table. `packages/node/src/session/note.test.ts` replays every scene.

## How the box is drawn
| What stands in it | Drawn caret (as it comes) | The terminal's own cursor (`native`) |
|---|---|---|
| the hint | `❯ «T»‹ry "fix typecheck errors"›` | `❯ ‹^Try "fix lint errors"›`: no letter inverse |
| the same, the terminal without the focus | `❯ ‹Try "fix typecheck errors"›`, no caret anywhere, the hidden cursor beside it | no change |
| a letter, a word | `❯ hi« »` | `❯ hi^` |
| Home | `❯ «h»i` | `❯ ^hi` |
| the word without the focus | `❯ hi`, no caret | no change |
| words exactly like a hint, typed or pasted | `❯ Try "fix lint errors"« »` | `❯ Try "fix lint errors"^` |
| a paste of 1,300 characters | `❯ [Pasted text #1]« »` | `❯ [Pasted text #1]^` |
| `/comp` | `❯ /comp« »`, nothing greyed behind it | `❯ /comp^` |
| typed and deleted again, ctrl+c | the hint again | the hint again |
| `!` | `‡! ‡«T»‹ry "fix typecheck errors"›`: shell mode shows the hint too | `‡! ‡‹^Try "fix lint errors"›` |
| the agent view | `‡❯ «‡d»‡escribe a task for a new session‡`, as in 2.1.353 | the same: its caret is drawn even here |

**The hint's style** goes by the theme: dim (SGR 2) in the terminal's own colour in dark, dark-daltonized and dark-ansi; the grey
`#5f5f5f` (38;2;95;95;95), not dim, in light and light-daltonized; the palette's 8 (SGR 90) in light-ansi. Under the drawn
caret its first letter is inverse in the terminal's own colour. **What is typed** is in the terminal's own colour, never dim, in all six.

**Its words** change from start to start, and with ← and back: `Try "write a test for <filepath>"`, `"create a util logging.py that…"`,
`"fix lint errors"`, `"fix typecheck errors"`, `"edit <filepath> to…"`, `"how do I log an error?"`,
`"how does <filepath> work?"`; `<filepath>` is drawn just so.

**In a narrow terminal** it is cut, never wrapped: at 22 columns `❯ ‹Try "fix lint error…›`, the `…` in the hint's own style in the
last column. Typed words wrap, set in by two.

**The cursor:** Claude Code hides the terminal's and draws its own, unless `CLAUDE_CODE_NATIVE_CURSOR=1` or
`CLAUDE_CODE_ACCESSIBILITY=1` is set. `COLORTERM`, `WT_SESSION`, `TERM_PROGRAM` (vscode, WezTerm) and an answer to its question
for the terminal's name (`ESC[>0q`, as xterm.js gives it) changed nothing. The owner's session was drawn as the `native` runs are;
what turned it on there is not known (the documentation says that it can already be on without the variable).

**A first start asks**, in this order: the theme; whether to use the API key it found; «Security notes … Press Enter to continue»;
«Trust this folder?» with `❯ No, exit` / `Yes, I trust this folder`. After the trust question none came by itself in any run: the box
stood there within 600 ms, over it a note that auto mode is now the default.

**Not seen:** the question that the owner's worker stood at right after it was trusted (it needs what an account or that computer's
settings bring); a suggestion after a turn, which the documentation says is greyed in the same place, and any other screen that needs a
model; Linux and macOS.
