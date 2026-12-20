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
- **Screens** (`src/classify.ts`): `classifyScreen(text)` → gate (trust, onboarding, login), idle prompt, limit notice,
  permission dialog, `/usage` panel; `parseUsagePanel(text)`. The only screen-text logic in Fleet.
- **Versions** (`src/version.ts`): `RECORDED_VERSIONS` (whose real screens are in `fixtures/`), `KNOWN_MAJORS`,
  `versionRefusal` (why no session may start on a version), `versionNote`, `parseMajors`.
- **Usage** (`src/usage.ts`): `usageFromStatusline`, `usageFromProbe`, `mergeUsage`, `isExhausted`, `depletedUntil`.
- **CLI** (`src/cli.ts`): `authStatus(bin, configDir)`, `claudeVersion(bin)`, `findExecutable(bin, PATH)`,
  `executableStamp(bin)` (changes when the program does).
- **Transcripts** (`src/transcript.ts`): `projectSlug`, `transcriptPath`, `copyTranscript` (copied, never parsed).

## Boundary
The `claude` binary and its files are the outside. P-3 holds here: no credential file or keychain entry is ever
read; login state comes from `claude auth status`, usage from the statusline and `/usage`.

## Ports
The binary is a parameter (`bin`), the environment is passed in (`buildClaudeEnv(base, …)`), the home directory and
the clock are optional arguments, so every rule runs in a test with nothing real.

## Domain
What a screen means (each string from real Claude Code: 2.1.341, `docs/spikes/tui-web`, and two screens of 2.1.353),
which major versions may run, when an account is
exhausted and until when, which environment variables would silently switch accounts, and why an adopted
`~/.claude` must run with `CLAUDE_CONFIG_DIR` unset.

## Inside
One file per concern listed above; `fixtures/<version>/` holds the recorded screens the tests read; `relay/` holds the two tiny scripts Claude Code runs as hook and statusline
commands (they POST to the node's loopback receiver with the session's secret).

## Verification
`npm --workspace @fleet/claude test`: the classifier against the screens of every version in `fixtures/`, each with its
whole answer (`classify.test.ts`), which versions are blocked (`version.test.ts`), the command
line, environment stripping and settings (`launch.test.ts`). fake-claude (`packages/fake-claude`) reproduces every
screen the classifier knows, and the e2e suite drives both; `npm run e2e:live` runs them against the real binary.

## Observability
Nothing logged here; `authStatus` returns an `error` instead of throwing, so callers can report a binary that could not
run without calling a logged-in account logged out.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «Session lifecycle» and «Screens fake-claude must reproduce».
A new screen from real Claude Code: copy it verbatim into its version's folder in `fixtures/`, teach `classifyScreen`, and
teach fake-claude to show it (`.claude/rules/claude-tui.md`).

**Adding a Claude Code version** (no test code to write; `npm test` runs every folder):
1. Make `fixtures/<version>/` with one `<screen>.txt` per screen: the terminal's own text from a real run, the whole screen and
   not an excerpt, personal details replaced by placeholders. A screenshot typed over may be kept too, as `"source": "transcribed"`: it proves no version.
2. Add its `expected.json`: `source`, `from` (where, when, on which system) and, per screen, `expect` (every field of
   `classifyScreen`'s answer that is not neutral), `usage` for the `/usage` panel, and `fragment` with a `note` when lines are missing.
3. If a screen changed, teach `classifyScreen` the new words and keep the old ones: the other folders must stay green.
4. With trust, onboarding, login, idle, permission and usage all captured, add the version to `RECORDED_VERSIONS`
   (`src/version.ts`). Its major version is then known, and computers that run it start sessions.
