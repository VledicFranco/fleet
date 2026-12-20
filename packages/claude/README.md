# @fleet/claude

Everything Fleet knows about the `claude` program, in one adapter. Fleet runs the official binary in a PTY (P-4); this
package builds its command line, environment and per-session settings, and reads what it shows and reports. Level 1
([`architecture.md`](../../docs/standards/architecture.md)): it imports only `@fleet/protocol`.

## Interface
`@fleet/claude` (`src/index.ts`):
- **Launch** (`src/launch.ts`): `buildClaudeArgs`, `buildClaudeEnv` (strips `STRIPPED_ENV`, sets or unsets
  `CLAUDE_CONFIG_DIR`), `buildSessionSettings` (HTTP hooks, the command-hook relay for SessionStart/SessionEnd, the
  statusline relay and its chaining), `isDefaultConfigDir`, `DEFAULT_CONFIG_DIR`, `HTTP_HOOK_EVENTS`,
  `COMMAND_HOOK_EVENTS`, and the relay scripts' paths (`relay/hook-relay.mjs`, `relay/statusline-relay.mjs`).
- **What a conversation starts with** (`src/context.ts`, A-17): `startOf(hook)` (where a SessionStart hook says it starts from, and how long
  ago its last reply was) and `sessionStartAnswer(text)` (the answer that adds a text to it; the relay prints it).
- **Screens** (`src/classify.ts`): `classifyScreen(text)` → gate (trust, onboarding, login), idle prompt, limit notice,
  permission dialog, `/usage` panel; `parseUsagePanel(text)`. The only screen-text logic in Fleet.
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
What a screen means (each string verbatim from real Claude Code 2.1.341, `docs/spikes/tui-web`), when an account is
exhausted and until when, which environment variables would silently switch accounts, and why an adopted
`~/.claude` must run with `CLAUDE_CONFIG_DIR` unset.

## Inside
One file per concern listed above; `relay/` holds the two tiny scripts Claude Code runs as hook and statusline
commands (they POST to the node's loopback receiver with the session's secret).

## Verification
`npm --workspace @fleet/claude test`: the classifier against verbatim screen fixtures (`classify.test.ts`), the command
line, environment stripping and settings (`launch.test.ts`). fake-claude (`packages/fake-claude`) reproduces every
screen the classifier knows, and the e2e suite drives both; `npm run e2e:live` runs them against the real binary.

## Observability
Nothing logged here; `authStatus` returns an `error` instead of throwing, so callers can report a binary that could not
run without calling a logged-in account logged out.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Session lifecycle» and «Screens fake-claude must reproduce».
A new screen from real Claude Code: copy it verbatim into a classifier fixture, teach `classifyScreen`, and teach
fake-claude to show it (`.claude/rules/claude-tui.md`).
