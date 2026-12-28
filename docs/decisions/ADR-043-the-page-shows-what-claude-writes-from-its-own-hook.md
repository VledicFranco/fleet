# ADR-043 · The page shows what Claude writes while it writes it, from Claude Code's own hook, and only what is not the answer is kept

- **Status:** Proposed. The owner asked for the live text; how it is done was chosen by the agent that built it, and nobody has accepted that yet.
- **Date:** 2026-12-27
- **Decided by:** an agent, on the owner's wish to see in a session's chat what Claude writes while it works, as in Claude Code itself

## Context
- A worker's page was made of hooks that said what it was told, what it did, and, once its turn had ended, what it answered. What Claude says between two steps stood in the terminal alone.
- Claude Code 2.1.152 and later tell their words as they are drawn (`MessageDisplay`): whole lines, about a batch a paragraph, over HTTP, each waited for before it is drawn. Measured in
  [`docs/spikes/tui-web/results/2026-12-27-message-display.md`](../spikes/tui-web/results/2026-12-27-message-display.md): the hook of the call that follows a sentence can come before that sentence.
- The page reads the newest 400 events of a session, and the hub keeps 100,000 of all. A batch for each paragraph would push real ones out of both.

## Decision
1. **The source is that hook, for workers alone,** never the transcript (they are not parsed) nor the screen. The node answers it `{}` before it does anything with it, and Claude Code waits a second for it at the most. A Claude Code older than 2.1.152 is not asked.
2. **Live words are a message and no event.** The node gathers them, sends what is new at most every 100 ms, and all of it again to a hub that welcomes it. The hub holds them in memory while the turn runs, for the pages.
3. **What something of its turn came after is kept, once,** as an event of its own (`hook.MessageDisplay`): it is nowhere else. **The turn's last words are the answer,** which `Stop` brings: they are not kept twice, and `Stop` says which message they were, so the line on the page stays where it is.
4. **A place is a time:** when its first batch came, or, where a call began less than 500 ms before, when that began. A model cannot have read what a call gave and answered that soon.
5. **Lysica is given none of it,** live or kept: her routes leave it out, and it enters no memory and no digest. She can read a worker's screen, as before.
6. **Each has its bound:** 16,000 characters of a message live and 4,000 kept, 8 messages of a session at once, 100 kept of a turn. Where one is reached the page says so.

## Alternatives rejected
- **An event for each batch:** the simplest, and a long answer would take a dozen of the 400 a page reads, to say what `Stop` says again.
- **Nothing kept:** what Claude said between its steps would be gone with a reload, though it often holds why it did what it did.
- **Order by arrival alone:** the two measured sentences would both have stood under the call that they announced.
- **Order by what the hook names:** it names no call, and a call names no message.
- **The transcript, or the terminal's screen:** the first is Claude Code's own file and has no fixed shape; the second is drawn for its width and forgets.
- **A line of the terminal's kind beside the chat:** two renderings of one text.

## Consequences
- Each paragraph waits for one request on the same computer. With a node that is gone the connection is refused at once; one that hangs costs a second a batch.
- Words can still stand on the wrong side of a call: a line written between two calls of one message, one whose batch comes more than 500 ms after its call's hook, or one told while the node's clock is set back.
- A node that is killed loses the words of the running message. One that is stopped files them.
- A turn that is stopped tells nobody: its last words stay as written now until the next prompt, and are then kept, marked as perhaps cut short.
- The events of a turn grow by one for each time Claude speaks between steps, at most 100.
- An older hub or node is asked for nothing new and sends nothing new: the page is as it was.

**Wrong if:** a sentence is seen on the page under the call that it announces, twice, or missing between two steps where the terminal shows it and the page does not say that something is missing.
