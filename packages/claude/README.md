# @fleet/claude

Everything Fleet knows about the `claude` program, in one adapter. Fleet runs the official binary in a PTY (P-4); this
package builds its command line, environment and per-session settings, and reads what it shows and reports. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports only `@fleet/protocol`.

## Interface
`@fleet/claude` (`src/index.ts`):
- **Launch** (`src/launch.ts`): `buildClaudeArgs` (with `sealed`, a session that can only answer: `--tools ""
  --strict-mcp-config --disable-slash-commands`), `buildClaudeEnv` (strips `STRIPPED_ENV`, sets or unsets
  `CLAUDE_CONFIG_DIR`), `buildSessionSettings` (HTTP hooks, the command-hook relay for SessionStart/SessionEnd, the
  statusline relay and its chaining), `isDefaultConfigDir`, `DEFAULT_CONFIG_DIR`, `HTTP_HOOK_EVENTS`,
  `COMMAND_HOOK_EVENTS`, and the relay scripts' paths (`relay/hook-relay.mjs`, `relay/statusline-relay.mjs`).
- **Screens** (`src/classify.ts`): `classifyScreen(text)` → gate (trust, onboarding, login), whether the prompt box is drawn (the only
  proof that nothing is asked), whether it works, whether a menu stands open in the box's place, its options, the words that tell
  it from another one, what it asks to be allowed if its words are known, limit notice, `/usage` panel; `asksFor(screen, call)`: how well the
  open dialog says that it asks for this call, or that it does not: by the title or question that one tool's dialog has, and by the call's own words
  as the hook gave them (`Given`: every value, and each name with its value): a command under the title (whole only where no line that begins with
  `…`, Claude Code's sign that it cut it, stands under it, unless that line is the call's own description), and under a shell command
  the line Claude Code draws there: its description by its first 12 letters, blank lines aside, else Claude Code's own or nothing (what prints
  as nothing is nothing); under a title Fleet knows, another tool's call only where it runs a command it was given, a plan by all of its letters, an MCP call written out by just its names and values, else every value; never by what a plan or a file in it quotes. Null
  speaks against the call; any other number only says it can be its, and `hasAll` that all of it stands there;
  `retitled(a, b)`: two looks of MCP dialogs whose titles differ; `sameCall(a, b)`: two calls given the same, a shell command's description aside;
  `answerKey(choice, options)`: the key of the option that says yes to this alone, yes to more, or no; `parseUsagePanel(text)`. The only
  screen-text logic in Fleet.
- **Usage** (`src/usage.ts`): `usageFromStatusline`, `usageFromProbe`, `mergeUsage`, `isExhausted`, `depletedUntil`.
- **CLI** (`src/cli.ts`): `authStatus(bin, configDir)`, `claudeVersion(bin)`, `findExecutable(bin, PATH)`.
- **Transcripts** (`src/transcript.ts`): `projectSlug`, `transcriptPath`, `copyTranscript` (copied, never parsed).

## Boundary
The `claude` binary and its files are the outside. P-3 holds here: no credential file or keychain entry is ever
read; login state comes from `claude auth status`, usage from the statusline and `/usage`.

## Ports
The binary is a parameter (`bin`), the environment is passed in (`buildClaudeEnv(base, …)`), the home directory and
the clock are optional arguments, so every rule runs in a test with nothing real.

## Domain
What a screen means (each string verbatim from real Claude Code 2.1.341, `docs/spikes/tui-web`, but for the plan, web, command and question
dialogs, their titles and their options, whose words are the strings of the program 2.1.353 and were not seen drawn, nor was the form that a tool
without a dialog of its own is read in, `server - tool (MCP)(key: "value")`; a gate or a dialog stands where the prompt box was, so while
the box is drawn the same words are only somebody's, in the conversation or being typed; the box is the one that the last rule on the screen
closes, also with the session's name in its upper rule or with its top off the screen; «esc to interrupt» counts in the spinner and under the
box alone; a question is the paragraph right above its options),
when an account is exhausted and until when, which environment variables would silently switch accounts, and why an adopted
`~/.claude` must run with `CLAUDE_CONFIG_DIR` unset.

## Inside
One file per concern listed above; `relay/` holds the two tiny scripts Claude Code runs as hook and statusline
commands (they POST to the node's loopback receiver with the session's secret).

## Verification
`npm --workspace @fleet/claude test`: the classifier against screen fixtures, verbatim where not said otherwise (`classify.test.ts`), whose question a dialog is (`asks-for.test.ts`), the command
line, environment stripping and settings (`launch.test.ts`, a sealed session's whole
line included). fake-claude (`packages/fake-claude`) reproduces every
screen the classifier knows, and the e2e suite drives both; `npm run e2e:live` runs them against the real binary.

## Observability
Nothing logged here; `authStatus` returns an `error` instead of throwing, so callers can report a binary that could not
run without calling a logged-in account logged out.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Session lifecycle» and «Screens fake-claude must reproduce».
A new screen from real Claude Code: copy it verbatim into a classifier fixture, teach `classifyScreen`, and teach
fake-claude to show it (`.claude/rules/claude-tui.md`).
