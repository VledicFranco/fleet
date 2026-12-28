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

## A second round, the same day
Six turns in interactive sessions of the same version, system and model, and one whose hook hung. Times are ms from the first line of the round.

| Asked | Seen |
|---|---|
| Calls made together, in the message that a sentence begins | Their `PreToolUse` at 2360, 2467 and 2928, the sentence's first batch at **2942**: 582 ms after the first, 14 ms after the last. Their ends at 3098, 4118 and 5113. |
| A call that ends at once (`Agent`, which sends a helper to the background) | It began at 5659 and ended at 5721; the sentence that announces it came at **5766**, 45 ms after its end. |
| How soon does Claude say something new? | 1.4 s after the last call ended (5113, then the next sentence at 6481, its own call's hook 28 ms before it), and 1,479 ms after a quick call began (6600, then 8079). |
| A helper's words | None came. Its tools' hooks did, with `agent_id`, and its `SubagentStop` has its last words. |
| Esc in the middle of an answer | No last batch and no `Stop` in the 22 s after it. The session still counted as at work 4 s later, and then as at a gate: an offer of Claude Code's own had come over the prompt box. |
| `Stop` and the last batch | Mostly the batch came first, by 1 to 21 ms. Once, with a hook that hung, the two came in the same millisecond, `Stop` written down first: it **does not wait** for that batch. |
| A hook that hangs, and one that is refused | Nothing of it on the screen, and the whole answer was drawn. Each batch waited out the 1 s it was given, and no longer; five of them were no trouble to the eye, and held up no `Stop`. |
| Ids | Each message has a `message_id` of its own, one `turn_id` for the whole turn. |
| A turn that a helper in the background begins as it finishes | `UserPromptSubmit`, one batch, `Stop`: as any other. Its prompt is the helper's report in a wrapper of Claude Code's, `<agent-message from="…">`. |
| Thinking | None came as `delta` in any of the six turns. That is not seen, and not never. |

## Not measured
- Words between two calls of one message, an answer told as two messages, and a prompt that is taken in the middle of one.
- A resumed session, a handoff, a `/compact`, a copy in the background, and a turn that a `Stop` hook has go on.
- Any other version or system.
