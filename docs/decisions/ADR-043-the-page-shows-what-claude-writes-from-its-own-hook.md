# ADR-043 · The page shows what Claude writes while it writes it, from Claude Code's own hook, and only what is not the answer is kept

- **Status:** Accepted 2026-12-28 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them; they asked for the live text themselves. How it is done was chosen by the agent that built
  it, and was accepted after an independent review, once what that found was mended.
- **Date:** 2026-12-27
- **Decided by:** an agent, on the owner's wish to see in a session's chat what Claude writes while it works, as in Claude Code itself

## Context
- A worker's page was made of hooks that said what it was told, what it did, and, once its turn had ended, what it answered. What Claude says between two steps stood in the terminal alone.
- Claude Code 2.1.152 and later tell their words as they are drawn (`MessageDisplay`): whole lines, about a batch a paragraph, over HTTP, each waited for before it is drawn. Measured in
  [`docs/spikes/tui-web/results/2026-12-27-message-display.md`](../spikes/tui-web/results/2026-12-27-message-display.md): the hooks of the calls that follow a sentence can come before that sentence, by 5.6 s where a call was given a long text, and `Stop` before the answer's last batch.
- The page reads the newest 400 events of a session, and the hub keeps 100,000 of all. A batch for each paragraph would push real ones out of both.

## Decision
1. **The source is that hook, for workers alone,** never the transcript (they are not parsed) nor the screen. The node answers it `{}` before it does anything with it, and Claude Code waits a second for it at the most. A Claude Code older than 2.1.152 is not asked.
2. **Live words are a message and no event.** The node gathers them, sends what is new at most every 100 ms, and all of it again to a hub that welcomes it. The hub holds them in memory while the turn runs, for the pages. It takes them, what is kept (3) and what ends them only from the computer that it has the session on.
3. **What something of its turn came after is kept, once,** as an event of its own (`hook.MessageDisplay`): it is nowhere else. **The turn's last words are the answer,** which `Stop` brings. `Stop` says which message that is, by its words, so the line on the page stays where it is; where it had been kept already, the page shows the answer alone.
4. **A place is a time, and is put right once it is known.** At once it is when a message's first batch came, or when the first of the calls before it began that have no words before them yet, as long as one is open or the last ended no more than 250 ms ago: Claude needed 0.7 s at the least to answer what they gave. A call is
   taken for one of the same message until all the ones before it had ended that long ago. That can be wrong: a call can end while the next of its message is still written (seen with two reads). When all the calls of a message are over, Claude Code names them, those that were refused too (`PostToolBatch`, 10 to 19 ms after the last end,
   asked for with the other). That hook does not say that the words have come: those of a quick call can be 30 ms behind it, and still are its own. It closes the calls it names and no other; `Stop` and a new prompt close all. The first words that came since the first of these began are what that message begins with: they stand before it, and where they had been kept elsewhere they are kept again under the same `id`, and the page shows the last. No message waits for that hook to be shown or kept.
5. **An end is not the last word.** For 2 s after `Stop`, a message that begins with words of its answer is that answer, and no new one, unless all of the answer had come before `Stop`. Under a prompt that was taken in between, `prompt_id` tells which turn it is of.
6. **Lysica is given none of it,** live or kept: her routes leave it out, and it enters no memory and no digest. She can read a worker's screen, as before.
7. **Each has its bound:** 16,000 characters of a message live and 4,000 kept, 8 messages of a session at once, 100 kept of a turn. Where one is reached the page says so.

## Alternatives rejected
- **An event for each batch:** the simplest, and a long answer would take a dozen of the 400 a page reads, to say what `Stop` says again.
- **Nothing kept:** what Claude said between its steps would be gone with a reload, though it often holds why it did what it did.
- **Order by arrival alone:** each measured sentence that a call followed would have stood under that call.
- **A window of half a second from the call's start,** the first rule here: of three calls made together it put the sentence after the first. A longer one would take an answer that comes right behind a quick call for words from before it.
- **A second from the last call's start,** the second rule: of two calls with long texts, 2.8 s apart, it put the sentence between them, and of one with 250 words, under it.
- **What was refused by `PermissionDenied`:** it tells only what the classifier of the auto mode refused, by Claude Code's papers; no rule's, no hook's and no person's no.
- **Order by what the hook names:** it names no call, and a call names no message.
- **The transcript, or the terminal's screen:** the first is Claude Code's own file and has no fixed shape; the second is drawn for its width and forgets.
- **A line of the terminal's kind beside the chat:** two renderings of one text.

## Consequences
- Each paragraph waits for one request on the same computer. With a node that is gone the connection is refused at once; one that hangs costs a second a batch, and the text is then drawn as it was. Both were measured: the screen says nothing of it, and `Stop` is not held up.
- Words can still stand on the wrong side of a call: a line written between two calls of one message, which is taken for the message's beginning where nothing was said before the first of them; one whose batch comes more than 250 ms after its last call ended and after that hook; one before a refused call that `PostToolBatch` leaves out, as Claude Code's changelog says it can (it stands under that one); one that is told while the node's clock is set back.
- An answer that Claude Code told as two messages would have its first part twice. None was seen: two paragraphs were one message.
- A turn that goes on without a prompt, within 2 s of a `Stop` that came before its answer's last words, loses a sentence that begins with words of that answer.
- Where no `PostToolBatch` comes at all, a call without words that was refused stays open until the next words, which then stand above it and above the calls without words that came since; and a sentence stays under a call of its own message that had ended early.
- Where a call ends long before the next of its message is written, the sentence stands under it until the last of them is over: minutes, if that one takes minutes. Then it moves up, once.
- `PostToolBatch` brings what every call gave a second time, to the same computer (358 KB for two large reads), and waits a second for its answer at the most. The node reads nothing of it but whose it is and which calls it names. Claude's next words came 1.2 s after it, as in turns with small results.
- A node that is killed loses the words of the running message. One that is stopped files them.
- A turn that is stopped tells nobody. Once its screen shows it, its last words say that they may have been cut short; they are kept at the next prompt. In a window so low that the screen has no room for its spinner they can say so while Claude goes on, until the next batch.
- A prompt that is taken in the middle of a message has what there was of it kept above; the message goes on, whole, below that prompt, and stands there alone.
- The events of a turn grow by one for each time Claude speaks between steps, and by one more where that has its right place later: 100 messages, each at most twice.
- An older node sends nothing new, and an older hub is sent none of the words that come while it is on the link: the page is as it was.
- A rollback to a hub from before this has what was kept until then: what the newer hub took is in the log they share, and what a node filed while no hub was there goes to whichever takes it in next, before the node reads what that one shows. That hub's routes leave none of it out, so Lysica can read it there, as she always could a worker's answers. Its page has a row for each sentence in the timeline, by the raw name `hook.MessageDisplay`; and a page of the newer release that stays open over the rollback shows a half-written one as being written until the turn ends or it is loaded again. From the next release on she reads none of it again.

**Wrong if:** a sentence is seen on the page under the call that it announces, twice, or missing between two steps where the terminal shows it and the page does not say that something is missing.
