# ADR-036 · A session goes on under another of the owner's logins without Claude Code's question whose account it is

- **Status:** Accepted 2026-12-26 by the owner.
- **Date:** 2026-12-24
- **Decided by:** the owner, 2026-12-26: «yes», to «May your sessions carry on under another of your logins without asking?», asked with the risk beside it (the admins of a company or a client an account belongs to may be able to read the conversation, and that cannot be taken back) and with the advice: no then, yes if all are theirs alone. They did not say whose the accounts are, so nothing here says that none is a company's or a client's. An agent wrote it from a fault in the owner's Fleet (two sessions stood at that question for seven hours, Lysica's one of them)

## What the yes means
- A session that changes login (a restart, a handoff, a rotation) goes on by itself. Before, Claude Code asked first (seen after a restart), and the session waited for you.
- All that was said in it goes to the other login's organization, whose admins may be able to read it.
- That can happen in seconds, with nobody there. Rotation takes the account with the most room, an employer's too.
- The session's page tells you as it starts, but not in every case («What is not told», below; the owner was not asked about that). What was sent cannot be taken back.
- It is for all your accounts or for none, and nobody has tried it with real Claude Code yet. Withdraw the yes if one of them must not get what the others hold: the question then comes back.

## Context
- On 2026-12-24 a Windows computer's node was started again and resumed its sessions. Two had been started under one login, and their account's folder was logged in as another of the owner's by then. They were idle for a few seconds, then stood at
  «This session belongs to another account» (as it was drawn: `packages/claude/src/screens.testkit.ts`, `ANOTHERS`). The option that is marked ends the session.
- Claude Code asks this since 2.1.339, and its changelog of that version names `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` «to turn the dialog off». The image runs 2.1.341; the variable's name stands in 2.1.357 too. Nobody has tried what it does beyond that sentence.
- 2.1.347 added such a question for background sessions («rolling out», its changelog). Whether the variable turns that one off too, and whether a session of Fleet's meets it, is not known.
- **What the question protects:** a conversation begun under one organization is sent whole to another's. Claude Code's own words beside it say that the other organization's admins may be able to read it, and that the conversation's loops and scheduled tasks can run, and remote control upload its history, with nothing typed.
- A handoff and a rotation copy the transcript to another account's folder and resume it there (`docs/spec.md`, «A handoff and trust»), so they should meet the same question. Inferred, not seen.
- **Answered with «Copy to …»** a conversation goes on in a copy under another id. Since ff6e9d4f (2026-12-24) every start of a session goes on in the conversation it was in last, such a copy too (`docs/spec.md`, «The conversation a session is in»); before, it went back to the first one, and to the same question.
  So one answer holds for the login it was given under. The next move to another login would meet the question again (inferred: the copy is the login's own that it was made for).
- A session that runs while its account's folder is logged in as somebody else may be asked at its next prompt: the program holds the words «This session belongs to another account, so nothing was sent. Send a message to choose which account to use.» Read in its text, not seen, and not tried, with the variable or without it.

## Decision
1. Every `claude` that Fleet starts gets `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1`, in the one function every start goes through (`packages/claude/src/launch.ts`, `buildClaudeEnv`). Every account here is the owner's own (P-2), and moving a session between them is what rotation is for (P-5).
   So the version check, the login check, a login, the usage check and a reader have it too. None of them resumes a conversation, so it changes nothing there.
2. Fleet never answers the question by typing. «Don't ask again» would write a setting of the owner's Claude Code; «Copy to» would leave one more conversation behind at each move between two logins. Where the question comes all the same it is a gate, answered in the session's terminal; Fleet goes on in the copy, if that is the answer. Of Lysica's keys only Esc is taken there, as at any question, and there it ends the session.
3. It is told, by the node that starts the session and as it starts: at that moment nothing was sent yet. A session that is started again under another login than its claude was last started under says so on its own page, once a move, by the account's name (`session.login.changed`): at a restart, a handoff, a rotation and a start again alike.
   An account can be logged in anew outside Fleet. So the node asks whom it is logged in as just before (`claude auth status`): at its own start each account once, and later, before a session is started again, the account it starts on, for 5 s at most. No start is refused for what that says, or for no answer.
   An account that is logged in as somebody else than before is told once too (`account.login.changed`).

## Alternatives rejected
- **Leave the question on:** each restart after a login was changed, and by inference each handoff and rotation, would wait for a person, once for each move to another login. Lysica herself stood there, and she is the one who would have said so.
- **Turn it off for handoffs alone:** the case that was seen was a restart.
- **Leave an account out of it:** nothing in Fleet holds a session to certain accounts today (A-15 is to), so it is all or nothing.
- **A card of Fleet's in its place:** the owner would be asked at every move between accounts that are all theirs. Right only once an account may not see another's conversations (Wrong if).

## Consequences
- **What is given up:** nobody asks any more before a conversation goes on under another account. If one of the accounts belongs to an employer or a client, that organization's admins may be able to read what was begun in a private one, and the other way round.
  Nor does Fleet look: a rotation takes the ready account with the most room on that computer (`packages/hub/src/rules/rotation.ts`, `pickAccount`), and a domain's list of accounts (`packages/protocol/src/domains.ts`) is not asked. So a private session runs out, an employer's account has the most room, and the whole conversation goes there.
  A-15 (open, and it waits for N-10) is to start a domain's sessions only on that domain's accounts; for a session in no domain it says nothing.
  This is no return to how it was before the question: 2.1.339 (2026-12-07) is older than Fleet (2026-12-10), and the oldest Claude Code this repository says Fleet ran is 2.1.341. Whether a session of Fleet's met it before 2026-12-24 is not known.
- **How soon:** Fleet itself sends the next prompt, after a rotation the one that has it go on, after a restart the one that carries on cut work (ADR-035). The conversation can be with the other organization within seconds, with nobody there.
- **To undo it:** with the variable taken out of `buildClaudeEnv`, the question is back at each session's next start. What another organization has received cannot be taken back, and a transcript that a handoff or a rotation copied stays in both accounts' folders.
- **What is not told:** Fleet compares addresses alone. The same address under another organization is not noticed, though Claude Code asks there too («a different account or organization», 2.1.339): nothing in this repository shows that `claude auth status` names an organization, and it was not run to see. A session from before this change says nothing at its first start,
  nor does one that moves to an account whose address is not known, nor one whose account is logged in anew while it runs, until its next start, nor one whose start got no answer to that check in time (told at its next start, if the check answers then), nor a conversation chosen with `/resume` in its terminal.
- A session goes on in the conversation it was in last, under the id that one has: nothing is copied by Claude Code (inferred from the changelog's sentence, and what fake-claude plays). One that was copied before goes on in its copy, and one that stands at the question goes on at its next start.
- What a session starts inherits it: `claude -p` stops before another account's conversation and goes on with this variable (the same changelog), and a `/resume` typed in a session's terminal should not ask either (not tried).
- **What stays:** where an organization's policy forbids it Claude Code still refuses, by its own words. Not tried, and how a session of Fleet's would look then is not known.
- A `claude` the owner starts outside Fleet asks as before.

**Wrong if:** a session of Fleet's stands at «This session belongs to another account» with the variable set; or one that went on this way is in another conversation than it was in last, or lost it; or one of the owner's accounts belongs to somebody who may not see what the others hold.
