# ADR-035 · Work that a restart of its computer cut goes on by itself, once; cut twice within an hour, the owner is asked

- **Status:** Accepted 2026-12-23 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. The owner was not asked about this one:
  they hear of it with the release that brings it.
- **Date:** 2026-12-23
- **Decided by:** an agent, from a fault found by using a test Fleet (a session came back idle after a restart, its question gone, and nothing said that its work was cut)

## Context
- A node ends its sessions as it ends, and resumes each at its next start (`packages/node/src/daemon/daemon.ts`, `start`). Claude Code gives the conversation back and stands at an empty prompt box: it does not
  take up a turn that was cut, and a question that was open is gone. Before this the event said only `session.resumed {reason: 'node-restart'}`.
- After a rotation the hub already has a session go on: a prompt waits in its database until the session is idle on the new account, over a release of the hub too (`packages/hub/src/fleet/rotation.ts`).
- An update of a node waits until no session works, and gives up after an hour rather than cut one (`packages/node/src/daemon/update.ts`). So a turn is cut by a crash, by the computer, by the owner stopping the node, and by a release that is taken back.
- No hook tells that somebody stopped a turn with Esc (<https://code.claude.com/docs/en/hooks>, «Stop»), so Fleet shows such a session as working until its next prompt.
- What was under way as the computer went down may have happened: a commit pushed, a mail sent, a file half written.

## Decision
1. **The node says what was cut**, a turn or a question, saved while it runs and told once as it resumes the session. In doubt it says nothing: where a key that stops a turn was the last thing that happened and the screen does not say that it works, nothing was cut.
2. **The hub has the session go on by itself**, by the rotation's own path and list, with a note of Fleet's: the computer restarted, look first at what is done, do nothing again unchecked that sends, pays, publishes or deletes, then go on
   with what you had been asked and no further, and ask again what had no answer. It is typed only into an empty prompt box, after what the owner is typing there, once for each cut. One that comes back at a login or a folder's question, or out of usage, goes on once that is
   over, however long it takes: it asks the owner for that itself, and the note says how long ago the session was at work, that wait included (6).
3. **Cut again within the hour, it is one decision card**, not a third start: what the session does may be what brings the computer down. The hour is counted by the computer's clock and by the hub's, and either is enough. The same card is asked where going on by itself is not safe or not possible: it came back more than an hour ago with
   no hub there to see it, the owner had Fleet type nothing by itself (`FLEET_ROTATE_RESUME_PROMPT` empty), or the note could not go in. At most ten such cards wait at once, half of all there may be; one more is asked as soon as there is room. A cut more than an hour later never overrules the owner either: while they have not answered about the one before, or the session has not heard an answer of theirs that is no yes, the old card is taken back and they are asked anew. Fleet's own news to the session does not take the question back, nor does her keeper's restart of Lysica: she comes back in the same conversation.
4. **Never** for a session somebody had stopped, also where the stop did not go through; one whose task ended; one between turns, or whose start was not over (it stood at a login, say); one given other work since; one of Lysica's that the owner put to sleep or that another replaced; or one that came back without its conversation, which is said in a toast instead.
5. **Its task waits with it, and a rotation only moves it.** A check that fails sends a task's worker back to work, and a rotation types `continue`: each would have been another way past the card, or would have it go on without the words to look first.
6. **After a computer was away for long the owner is not asked: the session is told how long ago it was last seen at work.** While it was off nobody was at work beside the session and nothing of its own went on: the note says how many hours or days it is as it goes in, and that what was looked up may have changed, and
   the session checks. Where the computer ran on for over an hour without a hub (3), the owner and other sessions were at work on it, and may have done that work since: there they are asked.

## Alternatives rejected
- **A card for every cut:** the owner would tap «go on» for every session each time a computer restarts. The answer is nearly always the same, and a wrong one is undone by stopping the session.
- **`continue`, as after a rotation:** a rotation cuts no step: the turn had ended at the limit. A restart does, and `continue` invites the session to run it again.
- **Sending the cut prompt again:** it would do the whole of it twice.
- **Answering the open question from what was asked:** the owner had not answered, and the session may ask something else by now.
- **The hub reading the cut from the last state it knew:** a hub that was down with the computer knows an older one, and it cannot tell a stopped turn from one at work. The node sees the keys and the screen.
- **A list and a loop of its own beside the rotation's:** two prompts could then wait for one session, and every place that asks whether one does would ask twice.

## Consequences
- A step that had happened can happen twice where the session does not look first, as the note asks. Nothing but that note stops it: Fleet does not know what a tool did.
- The note is a prompt, so it costs a turn. It counts as untrusted, as every note of Fleet's: after a restart in the middle of her turn Lysica's conversation is untrusted until it is started afresh. Today that is only audited (ADR-007, the gate in shadow).
- After an Esc the node goes by the screen. A turn stopped so that is cut a moment later, before the screen was read and saved (about a second), still counts as cut, and goes on.
- While the card waits, a rotation types nothing at all: what a note of Fleet's about something else had the session do then, and an account that ran out cut short, waits for the owner's answer with the rest.
- A first prompt that was not typed yet as the computer went down is still lost: its session was starting, not working.
- «Its computer restarted» is said also where only Fleet's own program on it did (it crashed, or the owner stopped it with Ctrl-C and started it again): the node does not know which.
- **What no check can prove.** A session reads as out of usage by what stands on its screen, and an old notice, of a limit it had gone on after, may be drawn again as a conversation is resumed: such a session is moved to another account, or waits for one, though its own has usage. A rotation's prompt
  that went in before the computer's word of the cut came stays in: that word would have to come later than a whole move to another account. Of a computer whose clock runs more than an hour behind, each cut looks long ago: the owner is asked at every one, and nothing goes on by itself.
- An older hub or node changes nothing: without the word of the one, or the ear of the other, the session comes back idle as before. A hub that is rolled back sends a note that waits as the rotation's prompt it takes it for.

**Wrong if:** a session is told twice of one cut; or goes on by itself after its second cut within an hour, or after any cut that found the owner's question about the one before open, or their «Leave it there» unheard; or one that somebody had stopped, or whose task had ended, takes such a note; or a rotation, a task or news of Fleet's sets one going, or takes its card away, while its card waits; or a session whose turn a restart cut stands idle five minutes later with neither
`cut.resumed`, `cut.asked` nor `cut.left` on its timeline.
