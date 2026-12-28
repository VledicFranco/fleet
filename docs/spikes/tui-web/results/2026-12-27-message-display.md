# What Claude Code tells of its words while it writes them: the `MessageDisplay` hook (2026-12-27)

Real Claude Code 2.1.358 on macOS, two interactive sessions under Fleet's PTY, model claude-opus-5-6. A stand-in receiver wrote down each hook with the time it arrived; the same event was asked for
once as `type: "http"` and once as `type: "command"`. The raw lines hold a login's folders and are not kept here. They answer the questions of
[ADR-043](../../../decisions/ADR-043-the-page-shows-what-claude-writes-from-its-own-hook.md).

**Claude Code tells every word it shows, a batch of whole lines at a time, over HTTP, before it draws them.** The documented fields came as documented (https://code.claude.com/docs/en/hooks, «MessageDisplay»):
`turn_id`, `message_id`, `index` from 0, `final` on the last batch, `delta`.

| Asked | Seen |
|---|---|
| Does `type: "http"` work for it? | Yes, as for the other events: no process for each batch. The command's hook came 8 to 25 ms after the HTTP one. |
| Do words between two calls come? | Yes, each a message of its own. |
| In what order with the calls? | **Not a fixed one.** The `PreToolUse` of the call that follows a sentence arrived 3 ms and 18 ms **before** that sentence's batch. |
| How is a long answer told? | 5,000 characters: 13 batches in 16 s, one a paragraph. A list, a table and a code block came as one batch each. |
| When does the last batch come? | 1 to 10 ms before `Stop`. |
| Is it what `Stop` says? | In both runs the last message's batches joined, trimmed, were `last_assistant_message` exactly. |
| What else does the hook carry? | `prompt_id`, `scratchpad_dir`, `transcript_path`, `cwd`. No line had an `agent_id`. |

## What Claude Code's own papers say
- The hook is new in 2.1.152. Since 2.1.101 an event that Claude Code does not know no longer makes it ignore the whole settings file (its changelog): before that, one line too many would have cost a session every hook.
- It waits for the hook before it draws a batch, 10 s at most by default; where the hook fails or runs out of time it draws the text as it was. A hook can replace what is shown.

## Not measured
- What a helper's words, a copy in the background, thinking, two calls in one message with words between them, and a `/compact` in the middle of a turn send.
- Whether an answer that is stopped (Esc) sends a last batch: its `Stop` hook does not come.
- A resumed session, and what a hook that is refused or late costs the terminal.
- Any other version or system.
