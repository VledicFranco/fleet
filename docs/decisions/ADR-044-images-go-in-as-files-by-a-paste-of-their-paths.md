# ADR-044 · An image for a session is a file on its computer, and goes in as a paste of its path before the words

- **Status:** Accepted 2026-12-31 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. The owner asked to be able to send a session images; how it is done was chosen by the
  agent that built it, and was accepted after two independent reviews, once what those found was mended.
- **Date:** 2026-12-29
- **Decided by:** an agent, on the owner's wish to give a session a picture from the page, as in Claude Code's own terminal

## Context
- A session is a Claude Code in a terminal, and Fleet gives it words by typing them. Claude Code takes an image from the clipboard of its own computer, or from a paste whose lines end as an image's path does (ADR-029; `packages/protocol/src/hers.ts`).
- The page, the hub and the node can be three computers. The hub reads at most 1 MiB of a request; one link carries the calls, the terminals and the heartbeats of a node, in order.
- A phone's photo is often several MB, and the owner's messages are sent again until they are answered («A message sent twice»).
- From strings of Claude Code 2.1.358: it writes `[Image #1]` in its prompt box for each image, after it has read the file, and pastes the other lines of that paste as words behind them; a line that ends as an image's path but names no file it can read is lost beside one that does; and an empty paste makes it look at the clipboard.
- Seen with the real 2.1.358 on macOS: two images with words by the API (PNG of 88 KB, JPEG of 4.5 MB), two pasted in the page with words ending in an image's name (read in order, words whole), and ten without words; and a Stop as ten went in: nothing was sent, the ten stood in the box, the next text was refused (409), one Ctrl-C emptied the box, and one image with words sent after it was received alone. Also, with no model behind it: the images of a paste come into the box together once the last is read; one Ctrl-C clears a box of images, paths and words, but at work only stops the turn; and no key calls the reading off, so an image can come into a box that was just cleared.

## Decision
1. **The image goes first, by itself; the message then names it.** The page sends each as it is added, so a large one takes its time while the owner writes, and a message sent again is small. Its id is the beginning of the SHA-256 of its bytes: the same image sent again is the same file.
2. **From the hub to the node in pieces of 192 KiB, each after the answer to the last,** by the calls there are. Terminals and heartbeats go between two pieces, nothing piles up in the link, and the node says where to go on. One image at a time goes to a computer, and at most 8 wait for it in the hub: one more is refused, to be sent again in a moment, and one whose page has left is dropped before its turn.
3. **It is a file on the session's computer,** in the session's own folder, with a name of Fleet's. Its type is read from its bytes, in the hub and in the node. It goes with the session. One that was pasted with no message, also of a message that was refused before anything was typed, goes once it is a day old, as the next new image comes to that session or the node starts.
4. **Two pastes and one Enter:** the paths alone; then, once the box shows an image for each and nothing else, the words. Without that sight, or where a Stop, a key or a question came since, no Enter is pressed, and the owner is told.
   While what was pasted may stand in the box, no other prompt goes in, whoever's: it would carry the images.
5. **Calls of their own** (`session.picture`, `session.pictured`), and `caption` in the place of `words`: a node or a hub from before this refuses the whole message, where a new field would have been dropped and the words sent alone. In the browser such a message waits under a key of its own, where a page from before this, there again after a rollback, does not find it: it would send the words alone.
6. **The owner's alone, and to workers alone.** The supervisor and a session's token are refused, the hub reads no large body for them, and the node refuses any session that is no worker's.
7. **What is recorded** is how many went and their sizes. The conversation says «1 image».

## Alternatives rejected
- **The computer's clipboard and ctrl+v:** it is the person's own there, and one for all sessions.
- **The images inside the message:** 10 of them would be one request of 130 MB, all sent again when an answer is lost.
- **A binary frame of their own on the link:** faster, but with a flow control, an order and an error path to build, which calls have already.
- **Paths and words in one paste:** a line of the owner's words that ends in `.png` would be taken for one more image, or be lost beside those that are; and with words in the box nothing shows whether each image is there.
- **The path in the words («look at …»), for Claude to read with its tool:** it needs a permission outside its folder, and shows the owner a path.
- **Fleet clearing the box itself:** whose words stand there, and whether an image is yet to come, cannot be proved from the screen.
- **An Enter after a fixed wait:** where the file is still being read, the words would go without it.
- **A thumbnail in the conversation:** the image would have to come back from the node by a route of its own, and be kept as long as the events. «1 image» says what was sent.

## Consequences
- The owner's images lie in clear on the session's computer until the session is forgotten, as Claude Code's own record of the conversation does. For each session that is at most 200 MiB of whole images, those that no message took included, and what is not whole yet, 10 MiB each at the most, which goes after a day in the same way.
- It rests on how Claude Code draws `[Image #n]`. A version that draws it another way makes every message with images fail with a reason, and text goes on as before.
- After such a failure the session takes no prompt until its box is seen without them, empty or with a hint of Claude Code's, known to Fleet or not: the refusal says to press Ctrl-C in its terminal, once. Fleet does not press it, for a second one right after ends Claude Code, and it would take words somebody typed there. Images that never came keep prompts out for a minute.
- A session needs a prompt box that Fleet reads as empty: words left there refuse a message with images, where one of words alone would go in behind them.
- The hub waits up to 50 s for such a message, and the page 60 s before it sends it again.

**Wrong if:** a message with an image, sent to a real Claude Code from the page, is refused with «Its prompt box does not show the images», or Claude answers it without having seen the image.
