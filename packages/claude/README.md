# @fleet/claude

Everything Fleet knows about the `claude` program, in one adapter. Fleet runs the official binary in a PTY (P-4); this
package builds its command line, environment and per-session settings, and reads what it shows and reports. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports only `@fleet/protocol`.

## Interface
`@fleet/claude` (`src/index.ts`):
- **Launch** (`src/launch.ts`): `buildClaudeArgs` (with `sealed`, a session that can only answer: `--tools ""
  --strict-mcp-config --disable-slash-commands`; with `check`, one whose `/usage` is read: `--strict-mcp-config`), `buildClaudeEnv` (strips `STRIPPED_ENV`, turns off Claude Code's
  question whose account a conversation is, sets or unsets `CLAUDE_CONFIG_DIR`), `resumeRefused(printed)` (why a resume ended, by Claude Code's own line, never by a conversation it drew: that one runs in the background, or none was found), `buildSessionSettings` (HTTP hooks, the command-hook relay for SessionStart/SessionEnd, the
  statusline relay and its chaining, no suggested prompts, no project instructions from the folder a browser's server writes into: `BROWSER_FILES`), `isDefaultConfigDir`, `DEFAULT_CONFIG_DIR`, `HTTP_HOOK_EVENTS`,
  `COMMAND_HOOK_EVENTS`, and the relay scripts' paths (`relay/hook-relay.mjs`, `relay/statusline-relay.mjs`).
- **What a conversation starts with** (`src/context.ts`, A-17): `startOf(hook)` (where a SessionStart hook says it starts from, and how long
  ago its last reply was) and `sessionStartAnswer(text)` (the answer that adds a text to it; the relay prints it).
- **Screens** (`src/classify.ts`): `classifyScreen(text)` → gate (trust, onboarding, login), whether the prompt box is drawn (the only
  proof that nothing is asked) or stands there in shell mode, where whatever is sent runs as a command, whether it works, whether a menu stands open in the box's place, or a question whose options have no numbers (`offer`), whether the conversation can have written it (`quoted`), its options, the words that tell
  it from another one, what it asks to be allowed if its words are known (of the sandbox's own question the website, or that its name cannot be read whole, and what the yes that stops the asking is for, as `src/website.ts` judges what was read of it), limit notice, `/usage` panel; `limitNotice(text)` (`src/limit.ts`): the last limit notice in a screen or in a hook's words, as the same words at any width: its limit and its time, no more; `planRefusal(said)` (`src/refusal.ts`): Claude Code's refusal of an account's plan, where a hook's words are one, whole; `isNotice(read, notice)` and `oneNotice(a, b)`: whether two readings are of one notice, also where the terminal cut a line inside a word, and which of the two is the fuller; `asksFor(screen, call)` (`src/asks-for.ts`, with the comparisons below): how well the
  open dialog says that it asks for this call, or that it does not: by the title or question that one tool's dialog has, and by the call's own words
  as the hook gave them (`Given`: every value, and each name with its value): a command under the title and the tip that Claude Code can draw there (whole only where no line that begins with
  `…`, Claude Code's sign that it cut it, stands under it, unless that line is the call's own description), and under a shell command
  the line Claude Code draws there: its description by its first 12 letters, blank lines aside, else Claude Code's own or nothing (what prints
  as nothing is nothing); under a title Fleet knows, another tool's call only where it runs a command it was given, a plan by all of its letters, an MCP call written out by just its names and values, else every value; never by what a plan or a file in it quotes. Null
  speaks against the call; any other number only says it can be its, and `hasAll` that all of it stands there;
  `retitled(a, b)`: two looks of MCP dialogs whose titles differ; `sameCall(a, b)`: two calls given the same, a shell command's description aside;
  `answerKey(choice, options)`: the key of the option that says yes to this alone, yes to more (in no dialog «Yes, and switch to auto mode»), or no; `usagePage(text)` (`src/usage-panel.ts`): the `/usage` page as it stands, known by its row of tabs, or by its footer: its figures, whether it still asks for them, whether it says that they are older ones, and until when it was told to ask no more, as the clock time it names and no other words of it (`nextTime(said, now)`: when that is over); `parseUsagePanel(text)`: the figures alone. The only
  screen-text logic in Fleet. `boxRefusal(screen, drawn)` (`src/box.ts`): why nothing may be pasted into the prompt box now, or null where it is
  empty, the box found by `classify.ts`'s own rules (`RULE`, `TOP`, `MARK`, `column`) and read off the screen cell by cell (`Drawn`: dim, inverse, the colour, the cursor and whether it is shown), which `@fleet/terminal`'s mirror gives; its reasons are constants a caller may tell apart (`BOX_HAS_WORDS`, `BOX_QUEUED`: empty but for the hint that a message waits in its queue, `BOX_UNSURE`: greyed text that begins as a hint does, which Fleet does not know, or that has no caret before it in a style no hint was seen in, or is broken into lines). `boxPictures(screen, drawn)`: the numbers of the images in that box, where nothing else stands in it (ADR-044).
- **Usage** (`src/usage.ts`): `usageFromStatusline`, `usageFromProbe`, `mergeUsage` (what a reading did not bring stays, but not from a window that was over by then; a statusline that repeats an older reading changes nothing), `isExhausted`, `depletedUntil`.
- **CLI** (`src/cli.ts`): `authStatus(bin, configDir)`, `claudeVersion(bin)`, `findExecutable(bin, PATH)`.
- **Transcripts** (`src/transcript.ts`): `projectSlug`, `transcriptPath`, `conversationId(transcript)` (the plain session id a transcript's file is named by, or null), `projectFolder(configDir, transcript)` (the folder it lies in, where that is one of the account's projects, or null), `copyTranscript` (copied, never parsed).

## Boundary
The `claude` binary and its files are the outside. P-3 holds here: no credential file or keychain entry is ever
read; login state comes from `claude auth status`, usage from the statusline and `/usage`.

## Ports
The binary is a parameter (`bin`), the environment is passed in (`buildClaudeEnv(base, …)`), the home directory and
the clock are optional arguments, so every rule runs in a test with nothing real.

## Domain
What a screen means (each string verbatim from real Claude Code 2.1.341, `docs/spikes/tui-web`, but for a command's dialog, recorded from 2.1.271, and the plan, web and question
dialogs, their titles and their options, whose words are the strings of the program 2.1.353 and were not seen drawn, nor was the form that a tool
without a dialog of its own is read in, `server - tool (MCP)(key: "value")`; the limit notice's words and time, and what stands under it, are 2.1.112's published source;
a gate or a dialog stands where the prompt box was, so while
the box is drawn the same words are only somebody's, in the conversation or being typed; the box is the one that the last rule on the screen
closes, also with the session's name in its upper rule or with its top off the screen; «esc to interrupt» counts in the spinner and under the
box alone; a question is the paragraph right above its options; an empty box holds nothing but the caret, or a hint, and what is typed or pasted is
drawn in the terminal's own colour, never dim (a run of 2.1.353 recorded raw on Windows, `docs/spikes/tui-web/results/2026-12-20-box-windows`: the
cursor hidden, the caret an inverse cell, an empty box no hint, the agent view's hint grey (24 bits, not dim) with its first letter inverse; one of 2.1.358 in six themes,
`docs/spikes/tui-web/results/2026-12-24-hint-windows`: a hint in the empty box, dim in the dark themes and a grey of its own in the light ones, and, where it is told so, no caret but the terminal's own cursor; 2.1.112's code
drew its hint dim; how an image or dictation is drawn was not seen), so a caret past the box's start, or cells not all drawn alike in a style no typed
word has (dim, or a colour of their own), read as words, and so does a draft whose last lines look like an empty box; such cells count as the hint only
under Claude Code's caret at the box's start, the hint's inverse first letter (a letter, a digit or a quote, drawn apart from the rest; on a sign or a space it stands on words, and greyed text that begins with one is words with no caret drawn too), or, with no caret drawn, in a style 2.1.358 gave a hint from its first letter to its last,
the terminal's cursor shown on that letter or hidden (shown there it allows nothing else in the box), since what stands in a box has the caret behind it, and only as a hint Claude Code is known to draw (`Try "…"`), since a theme may draw typed words in one colour and the caret over them in the terminal's),
when an account is exhausted and until when, which environment variables would silently switch accounts, and why an adopted
`~/.claude` must run with `CLAUDE_CONFIG_DIR` unset.

## Inside
One file per concern listed above; `relay/` holds the two tiny scripts Claude Code runs as hook and statusline
commands (they POST to the node's loopback receiver with the session's secret).

## Verification
`npm --workspace @fleet/claude test`: the classifier against screen fixtures, verbatim where not said otherwise (`classify.test.ts`), whether the box is empty (`box.test.ts`), whose question a dialog is (`asks-for.test.ts`), which website the sandbox asks about (`connects.test.ts`), the limit notice at every width from 20 to 160 columns (`limit.test.ts`), the refusals of a plan, broken at 30 and 60 columns, and none inside a sentence or a tool's output (`refusal.test.ts`), the `/usage` page of 2.1.358 as it was recorded, cut to 36 rows and whole, what it says where it could not refresh (the program's words, not recorded), and the time it names over midnight (`usage-panel.test.ts`), the command
line, environment stripping and settings (`launch.test.ts`, a sealed session's whole
line included), which conversation a transcript is of, whether it is one of the account's, and why a resume was refused (`transcript.test.ts`). fake-claude (`packages/fake-claude`) reproduces every
screen the classifier knows but the question about an API key in the environment, which Fleet strips (`OFFER` in `classify.test.ts`), and the e2e suite drives both; `npm run e2e:live` runs them against the real binary.

## Observability
Nothing logged here; `authStatus` returns an `error` instead of throwing, so callers can report a binary that could not
run without calling a logged-in account logged out.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Session lifecycle» and «Screens fake-claude must reproduce».
A new screen from real Claude Code: copy it verbatim into a classifier fixture, teach `classifyScreen`, and teach
fake-claude to show it (`.claude/rules/claude-tui.md`).
