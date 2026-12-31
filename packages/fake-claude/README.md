# @fleet/fake-claude

A scripted stand-in for the Claude Code CLI, so Fleet's tests run real hubs and nodes without spending a token or
touching a real login. It shows the same screens as real Claude Code 2.1.341, fires the same hooks, runs the
statusline, draws `/usage`, hits limits, knows what its SessionStart hooks tell it until a `/clear` or a `/compact`, and writes transcripts (`docs/spec.md` «Screens fake-claude must reproduce»).
Level 1 ([`architecture.md`](../../docs/standards/architecture.md)): it imports no other Fleet package and has no
dependencies at run time.

## Interface
- The program `bin/fake-claude.mjs` (also the `fake-claude` bin): the same flags Fleet passes to `claude`
  (`--session-id`, `--resume`, `-n`, `--model`, `--permission-mode`, `--settings`, `--mcp-config`,
  `--append-system-prompt`, `--tools`; one it does not know is ignored), and `--version` and `auth status`.
- `@fleet/fake-claude` (`src/index.ts`): `fakeClaudeBin`, its absolute path.
- Test knobs, from the environment: `FAKE_CLAUDE_DELAY_MS`, `FAKE_CLAUDE_ANSWERS`, `FAKE_CLAUDE_PCT_PER_PROMPT`, `FAKE_CLAUDE_LOG`,
  `FAKE_CLAUDE_READ_MS`, `FAKE_CLAUDE_LINGER`, `FAKE_CLAUDE_STUCK`; and `<configDir>/.fake-usage.json` sets usage (`"refused": true`: its plan has ended or is unpaid, so each turn is refused and `/usage` has no figures), an `email` in
  `<configDir>/.fake-credentials.json` whom it is logged in as (beside it `"asks": true`: it asks whose a conversation is although that is turned off; `"statusMs"`: how long `auth status` takes to answer).

## Boundary
It plays Claude Code inside one `CLAUDE_CONFIG_DIR` (or `~/.fake-claude`), writing only fake files there
(`.fake-credentials.json`, `.fake-trusted.json`, `.fake-usage.json`, `.fake-goes-on.json`, transcripts) and in its working directory when a
turn creates a file. It never talks to a model.

## Ports
Its terminal (stdin in raw mode, stdout), its environment, the hook and statusline commands its `--settings` name,
the `playwright` server its `--mcp-config` names (a child, over its stdin and stdout), and the files of its config folder.

## Domain
The behaviour Fleet relies on: onboarding → login → trust → main screen; a prompt fires `UserPromptSubmit`, may open a
permission dialog for "create file …", the plan dialog for "plan …" (a no ends that turn with no hook), a command's for "bash …" (as 2.1.271 drew it, with its tip; the command is never run) or the sandbox's question about each website for "reach <host> …" (no hook tells of it), calls a tool for "use <tool>" (its hooks alone: a hook's `matcher` is read as Claude Code reads it, the call waits for its PreToolUse hooks, and one that answers `deny` stops it with the reason), opens a page for "browse <url>" by calling the `playwright` server of its `--mcp-config` as Claude Code calls an MCP tool (the server is started at the first call, over stdio, and ends with fake-claude), answers `Echo: …` and fires `Stop`; usage at 100 % turns a prompt into the limit
notice and `StopFailure`; each answer is told by `MessageDisplay` hooks before its `Stop`, a paragraph at a time and a code block in one piece; a prompt that `FAKE_CLAUDE_ANSWERS` gives a list is a turn step by step, with words between its calls, calls told before the words that precede them, also where one ends before the next begins, a call that is refused, an answer whose words come after its `Stop`, bytes printed to its terminal as they are, and a turn that begins by itself with a helper's report, as measured; the prompt box is drawn as 2.1.358 drew it with the terminal's own cursor (that cursor behind what stands
there; before the first prompt a dim hint, the cursor on its first letter, also where the settings turn prompt suggestions off: real Claude Code may draw none then, and the hint is the harder case), ← on an empty box opens the agent view, whose box holds its hint grey with its first letter inverse, and Esc returns, a turn whose prompt ends in «then offer» leaves an offer over the box, which stays drawn (its shape is 2.1.358's, its words are not), `/cd <folder>` asks whether to trust it in the place of the box, with no hook (either answer brings the box back, the session in the folder it was in: what a yes shows was not recorded),
and a `!` typed first draws shell mode's `!` where the mark was; `--resume` needs the transcript in this config folder (what a handoff copies), and asks «This session belongs to another account» where that was begun under another `email` (real Claude Code asks
wherever the logins differ), unless `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`: then it goes on in that conversation. The question's copy goes on under a new id, told by a SessionStart hook with source `fork`. Started with
`--tools ""`, as Fleet's reader is, it creates no file and calls no tool, and a prompt with a fenced `json` example is answered in
that shape: an item for each numbered note of the prompt, or the example itself when it has none.

## Inside
`bin/fake-claude.mjs` only starts the TUI behind `src/tui/index.mjs`. The TUI is split by what changes together:
`config.mjs` (flags, folder, knobs, helpers), `commands.mjs` (non-interactive commands), `state.mjs` (screen state,
trust, usage, resume), `account.mjs` (whose conversation it is), `render.mjs` (the screens, verbatim), `hooks.mjs` (hooks, each within its `timeout` or Claude Code's default, and statusline), `context.mjs` (what SessionStart hooks tell the
conversation, `/clear`, `/compact` and a copy), `usage.mjs` (the `/usage` page of 2.1.358, tall, told to wait or slow to come, where `.fake-usage.json` asks for it: `tall`, `limitedUntil`, `workMs`), `flows.mjs`
(onboarding, login, trust, turns, exit), `input.mjs` (key parser and per-screen keys), `words.mjs` (what it says, told as it is written, and a turn a test wrote), `mcp.mjs` (the MCP servers of its `--mcp-config` that a turn calls: started, spoken to and ended), `hygiene.mjs` (the
leftover-process switches) and `main.mjs` (start-up).

## Verification
`npm --workspace @fleet/fake-claude test` (`src/fake-claude.test.ts`, `src/context.test.ts` for what a hook tells it, `src/another-account.test.ts` for a conversation begun under another login, `src/words.test.ts` for what it tells of its words, `src/tools.test.ts` for a tool's hooks, `src/refused.test.ts` for a plan that has ended and `src/browse.test.ts` for a page opened through an MCP server (a stand-in one), `src/usage.test.ts` for the ways of its `/usage` page, all on
`src/pty.testkit.ts`): drives it through a real PTY and a headless xterm
exactly as the node does, across onboarding, login, trust, turns, permissions, limits, `/usage`, resume, hooks and what they tell it. The
whole e2e suite runs on it, and `npm run e2e:live` runs the same flows against real Claude Code, which keeps the two
honest.

## Observability
`FAKE_CLAUDE_LOG=<file>` writes every key, hook and exit with a timestamp.

## Documentation
[`docs/spec.md`](../../docs/spec.md) «fake-claude test switches» and «Screens fake-claude must reproduce». When real
Claude Code shows a new screen: copy it verbatim into a classifier fixture in `packages/claude`, then draw it in
`render.mjs` and reach it from `flows.mjs` or `input.mjs`, with a test here (`.claude/rules/claude-tui.md`).
