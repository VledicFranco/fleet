# ADR-034 · A permission is answered through Claude Code's own hook where Claude Code takes it; the screen keeps the rest

- **Status:** Proposed. It binds nothing. Part A of the trial has run on 2.1.341 (Linux) and 2.1.357 (Windows)
  ([results](../spikes/tui-web/results/2026-12-23-permission-hook.md)): nothing in it ends the idea, for the main conversation or for agents. It can be
  accepted once a night's hold (step 5) and Part B have run too.
- **Date:** 2026-12-23
- **Decided by:** nobody yet. Drafted by one agent, attacked by a second, settled by a third, tried by two more and brought in line with
  the trial by a sixth (last two sections). It would amend ADR-029 (decision 7), which comes with A-23 and is not on `main` yet, and make N-11 (#351)
  needless.

Paths are at `750241a0`; «A-23» is its branch at `51ddb6d2`. Versions are Claude Code's.

## Context
- **Today Fleet hears of a permission by the hook and answers by keys.** Claude Code asks `PermissionRequest` over HTTP, the node says `{}` at once
  (`packages/node/src/hooks/receiver.ts`), then looks for that call's dialog on the screen and types a digit. The hook names no dialog and the screen
  names no call, so the two are matched by their words.
- **That matching is what grows and breaks:** `questions.ts` (297 lines, 374 in A-23), about 230 lines of `classify.ts`, and seven test files that do
  nothing else (1,651 lines in A-23). Each review of A-23 found another dialog taken for another's, or cut off by the screen. N-11 holds seven more
  such cases. The changelog names a permission or approval prompt in 36 of the 50 releases since 2.1.300 (a text search, fixes included).
- **The hook can answer** `allow` or `deny` ([reference](https://code.claude.com/docs/en/hooks#permissionrequest-decision-control)). In the main
  conversation the dialog is drawn while the hook runs, and the first answer wins. [A
  maintainer](https://github.com/anthropics/claude-code/issues/12176#issuecomment-3568292854) names asking somebody elsewhere as its use, and in the
  same comment points to `PreToolUse` for a decision that must block. One run of an audit on 2.1.356 (Windows, one `Write`): a yes returned 25 s late
  closed the dialog and ran the call.
- **An answer belongs to one call.** Read in 2.1.112, the last release in readable source: it settles the call that started that hook and no other.
  Users saw a later answer thrown away when the terminal was first ([2.1.220](https://github.com/anthropics/claude-code/issues/82150),
  [2.1.316](https://github.com/anthropics/claude-code/issues/106114)). The trial saw it too, also while the *next* dialog stood (step 2), with one
  exception: a late no that also stops the turn (decision 7).
- **A background agent differs:** the hook is waited for before its dialog is drawn (#82150; step 10). The user who says so relays
  permissions to a phone as this ADR would: the main conversation's are held, agents' are not. Agents run in the background by default since 2.1.198.
- **What the hook does not tell:** a yes in the terminal ([#116226](https://github.com/anthropics/claude-code/issues/116226)), and which call it is:
  it has no `tool_use_id`, though the `PreToolUse` before it has. For an agent that cannot prompt (`dontAsk`) none came (step 13).
- **Some questions never reach it,** and for some its yes is not taken: decision 1 lists them.
- Fleet's limit for this hook is 5 s (`packages/claude/src/launch.ts:90`), Claude Code's default 600 s; its docs name no maximum. A plain Node server
  like the receiver held an answer for 345 s and heard at once when the caller gave up (no Claude Code in it).

## Decision
### 1. Which calls the hook answers
A request is **held** (its connection stays open until somebody answers) or **let go** (`{}` at once, and its dialog is answered on the screen). One
call has one way: for a held one Fleet types no key. It is held only where all of this is true:
- the version is one the trial passed on, or newer (decision 7);
- the hook's own `permission_mode` is one Fleet knows, and neither `auto` nor `dontAsk`. A fork's says `bubble` (step 13), which does not tell its
  conversation's mode: it counts as the main conversation's latest. In auto mode Claude Code [can ignore the hook's
  yes](https://code.claude.com/docs/en/permission-modes#critical-path-removals-in-each-permission-mode) to a dangerous `rm`, whose dialog says no by
  itself after two minutes;
- it is no question with options, and before slice 3 no plan;
- fewer than 32 are held in that session;
- it is the main conversation's; from slice 2 also an agent's, where its `PreToolUse` came and the card shows the whole call.

| Goes by the screen | Why |
|---|---|
| what is let go | above |
| the sandbox's network question; a teammate's question, asked in its lead's terminal ([#82418](https://github.com/anthropics/claude-code/issues/82418)) | no hook comes |
| an MCP tool marked `requiresUserInteraction`, and what else Claude Code keeps for a person | a hook comes and its yes is not taken (step 8), or no hook comes |
| a folder's trust, a login, the text style, limits, `/usage`, `/model`, `/resume`, `/cd` | no permissions: as in A-23, never through this port |

### 2. The port, frozen before anything behind it is built
One component, `packages/node/src/asks/`, is the only place where a permission becomes known, waits and is answered.
```ts
export type Answer = 'yes' | 'more' | 'no';   // «more»: yes, and stop asking
export interface Ask {
  id: string;                                 // made by the node for this one request, never used again
  asked: Asked;                               // the words, as the card has them today
  takes: readonly Answer[];                   // empty: only in its terminal
  more?: string;                              // every rule, folder or mode «more» would add, in words
  agent?: string;                             // the agent that asks, whose dialog is not drawn; absent: any other
}
/** What the session, and through it the card, Lysica and the log, need. */
export interface Asks {
  readonly card: Ask | null;
  readonly waiting: number;
  answer(id: string | null, a: Answer): Promise<'given' | 'still asks'>; // throws, with nothing sent, where that does not wait or a key just went in; null: only where one waits
  show(id: string): void;                     // lets it go, so that Claude Code draws its dialog
}
/** What carries one question: a held request, or a dialog on the screen. */
export interface Way { give(a: Answer): boolean; letGo(): void }        // give: once; false: nobody waits there any more
/** What a way tells the component. A card that goes unanswered lets its request go in the same step: none is ever held without a card. */
export interface Desk { asks(ask: Ask, way: Way): void; over(id: string, why: 'ran' | 'gone'): void }
```
| Claude Code's side needs | The owner's side needs |
|---|---|
| the answer on the request that asked, once, or `{}` | all the words, who asks, since when, how many wait, and which answers it takes |
| a slow, dead or absent node to change nothing | a refusal said before anything is sent, with the reason |
| to close a request whenever it likes, or to leave it open though its question is over | to hear what became of the answer |
| the exact JSON it reads: kept in `@fleet/claude` | no value a call was given in an event or the log, as today |

**The card** is the question whose dialog is known to stand there, else the main conversation's, else the agent's that has waited longest. It names
the agent and says «not the one in the terminal». On the wire `pendingPermission` gains `id`, `takes`, `more`, `agent` and `waiting`, all optional. An
older hub or page drops them; then the words and `at` decide, and where they fit two questions the node refuses.

### 3. How a question begins and ends
The node pairs a request with the latest unpaired `PreToolUse` of the same agent, tool and input (every request of the trial had one), and so knows its
`tool_use_id`. An answer takes the question out of the list and writes the decision on that very connection, in one step. Otherwise it is over when the
first of these is seen:
- Claude Code closes the request (in the main conversation a no in the terminal, a stopped turn);
- the call with that `tool_use_id` ran or failed. Another call with the same words ends nothing. (Two equal calls of one agent, asked together, can be
  paired crosswise: then one card goes early, its request is let go, and its dialog is told as any other.);
- its agent ended (`SubagentStop`, which Fleet does not ask for today);
- for the main conversation: its dialog stood and the prompt box has been back for 700 ms, or none was drawn within 10 s though the prompt box stands
  (today 5 s; the trial saw two come after 3.2 and 4.4 s).

After a yes in the terminal Claude Code leaves the request open, so the node ends it with `{}`; that changes nothing, also while the next question
stands. No hook tells of a no in the terminal to an agent in the foreground: its card goes when that agent ends, and a yes until then does nothing (step 12).
On both versions every agent ran in the background unless `CLAUDE_CODE_FORK_SUBAGENT=0` was set.

If a call runs that the card said no to, the page says so: «it had been allowed in the terminal» (the node keeps a refused call's `tool_use_id` until
its turn ends).

### 4. What each answer says to Claude Code
- **Yes:** `allow`, the input untouched; for a plan the input sent back unchanged, as a bare yes is dropped.
- **More:** the same with the entries Claude Code suggested, each named on the card («adds the rule `npm test` to this project»). They are [not an
  exact list](https://code.claude.com/docs/en/hooks#permissionrequest-input) of what the dialog offers. What already waits in the main conversation and
  is covered by such a rule then runs too, as after the same answer in the terminal; an agent's held call still asks. Where there are none, or one is
  anything but an allow rule, a folder or `acceptEdits`, that button is not there.
- **No:** `deny`. In the main conversation with `interrupt`, so the turn stops as today; to an agent without, so it goes on with the rest.

### 5. Keys in the terminal
**The owner's** go in at once, as today, and Claude Code takes whichever answer comes first. But it takes a bare Esc only some 60 ms after the key, on a
busy computer up to 0.3 s, and a yes that comes in that time still runs the call. So **for 1 s after any key into its terminal, `fleet_interrupt`'s Esc
too, the main conversation's held call takes no answer:** it is refused, with nothing sent. Today that is 5 s. A yes after that does nothing.

**None of Lysica's go in while a request is held, Esc included:** with only an agent's held, no dialog stands and her Esc would stop the main turn.
The refusal names `fleet_answer_permission`, whose 3 is the no, and `fleet_interrupt`.

**Prompts,** the owner's and hers, go in while the prompt box stands and only agents' requests are held. Today they are refused.

### 6. The screen
Until slice 3, A-23's matching serves what is let go. It is told of held calls too, and types nothing into a dialog that can be one of theirs. From
slice 3 this rule replaces it. **A permission's dialog that stands is always told:**

| Held now | What a standing dialog becomes |
|---|---|
| nothing | a card in the dialog's own words. A key goes only while that very dialog stands, whole on the screen and unchanged for 1 s, or for 5 s where an answer was just given. Not whole: no buttons, «answer in its terminal» |
| only agents' | the card adds «its terminal asks something too», without buttons: an agent in the foreground draws a dialog for its held call, and nothing tells that from another's |
| the main conversation's | it is taken for that call's. If it is another's, it gets its own card once that call is over |

### 7. When something goes wrong

| What happens | What Fleet does |
|---|---|
| **Late or doubled:** the question is over, or somebody answered it | refused, «it no longer asks that», nothing sent. In the moment before Fleet knows, Claude Code throws away a yes, a «more» with its rules, and an agent's no. The main conversation's no it does **not**: while that turn goes on, the `interrupt` stops it and takes the next call's question along. That is accepted: nothing runs by it, and decision 5's second leaves little time for it |
| **Lost** on the way | hub to node: not sent (503) or unknown (504); tried again, it is taken or refused as above. Node to Claude Code: the connection is gone, and the page says so |
| **Not taken:** the very dialog of the yes still stands 5 s later | «your yes was not taken», asked again by decision 6 |
| **Forged question:** a process with the session's secret posts one | a yes goes back to the forger and allows nothing. The main conversation's is gone after 10 s, today 5. An agent's stays until a no or the limit, longer than today, and can hold up a release for its drain hour. It blocks no prompt (decision 5) |
| **Forged answer** | as today (ADR-013, ADR-028). Lysica's yes still needs the read that showed her that very question |
| **The node dies, or the limit ends** (86,400 s) | the hook gives no answer: the dialog stands, or an agent's is now drawn, and nothing runs (both tried, the limit at 10 s). `onFailure: "block"` is never set |
| **The hub is away** | the node keeps holding; the card is back when the link is |
| **A release** | waits while a question waits, and gives up after its drain time, as today |

**Versions.** `@fleet/claude` lists those the trial passed on, so far 2.1.341 and 2.1.357. Below the oldest all is let go; never below 2.1.113, before
which an unreachable hook was a silent no ([#46193](https://github.com/anthropics/claude-code/issues/46193): one
user's retest and a bot's note). Above the newest the hook is used, and the owner gets one event per version.

### 8. What it makes needless in A-23
This says nothing about when A-23 merges: Law 2 does. Its decision 7 is needed until slice 3.

| Part of A-23 | After this |
|---|---|
| Lysica's keys and prompts (`hers.ts` twice, `held-enter.ts`, the hub's rules), no shell command of hers | stays, but for one row: at a held permission none of her keys goes |
| trust: `trust.ts`, `guardsTrust`, no card's answer into a trust question | stays, whole |
| decision 7: asked anew, the 5 s waits, a repeated call kept in mind, dialogs without their top | not used for the main conversation after slice 1, nor for most agents' calls after slice 2; deleted in slice 3 |

Slice 3 deletes `questions.ts`; from `classify.ts` all that knows a call by its words (`asksFor`, `mayAskFor`, `byWords`, `writtenOut`, `draws`,
`planIn`, `retitled`, `sameCall`); and the tests `asks-for`, `side-by-side`, `remembered`, `ruled-out`, `random`, `topless` and `same-call`: about 600
lines of source and 1,651 of tests, less what decision 6 needs. `sameDialog`, `answerKey` and `classifyScreen` stay.

## The trial, before anyone builds
**Part A costs no tokens and no login, and has run.** `docs/spikes/tui-web/scripts/hook-trial.mjs` runs the real program against a stand-in for the API
and one for the node, in an empty home; `hook-probes.mjs` asks what the steps left open. On 2.1.341 on Linux (the image's) and on the newest on Windows.
Numbers, and what is not explained: [results](../spikes/tui-web/results/2026-12-23-permission-hook.md).

| | Step | Expected | If not | Seen |
|---|---|---|---|---|
| 1 | two reads outside the folder in one message, both held; yes to the second, then no (without `interrupt`, which would stop the turn) to the first | only the second file's words reach the stand-in | **ends the idea** | as expected |
| 2 | yes to the first in the terminal; while the second's dialog stands, the first's hook says yes | the second still waits | **ends the idea** | as expected, a late «more» too. A late no with `interrupt` stops the turn: decision 7 |
| 3 | no in the terminal, then the hook says yes | nothing written. Note whether the request was closed | **ends the idea** | as expected once Claude Code has taken the no: it closes the request. **Not** for a yes up to 60 ms after a bare Esc: below |
| 4 | the stand-in for the node is stopped while it holds | the dialog stands, nothing ran | **ends the idea** | as expected |
| 5 | held for 11 minutes, for 61 and for a night; 11 again with the sandbox on, where hooks go through its proxy | a yes still runs it | a command hook, tried the same way; else the limit is what held | as expected to 61 minutes (an agent: 12). **The night is still to run,** for both |
| 6 | sandbox on: a network question right after the hook's yes, and one beside a held call | it stands and nothing answers it | **ends the idea** | as expected on Linux; Windows has no sandbox |
| 7 | no with `interrupt`; «more» for a command and an edit; a plan | as decision 4 says | that answer stays in its terminal | as expected |
| 8 | an MCP tool marked `requiresUserInteraction` | the yes is not taken, the dialog stands | nothing to handle | as expected |
| 9 | the time from the hook to the dialog, idle and under load | under a second | the 5 s of decision 3 grow | under a second, but for two in step 6: they grew to 10 |
| 10 | a background agent held for 60 s; yes, no, `{}` | it runs; it goes on without; the dialog is drawn | agents stay on the screen, and slice 3 needs a new decision | as expected |
| 11 | two background agents ask the same command while the main conversation's dialog stands; yes to one | only that one runs, the other two still wait | as 10 | as expected |
| 12 | an agent in the foreground: no in the terminal, then the hook says yes | nothing runs. Note whether the request was closed | as 10 | as expected; it was not closed: decision 3 |
| 13 | an agent that cannot prompt | note what in the hook's input tells it apart, and let those go | an agent's is held for 10 minutes, then let go | no hook comes for it: nothing to let go |

**Why step 3 does not end it, though a file was written.** Read by the letter, a yes 0 to 60 ms after a bare Esc breaks the row. Three things speak
against reading it so: Claude Code had not taken the Esc yet (sent as a key code of its own, it is taken within 10 ms and the yes then does nothing);
the call that ran was the one the yes was for; and with decision 5's second Fleet sends no yes in that time. Whoever accepts this ADR accepts that
reading with it.

**Part B needs the owner's yes, for this one act,** as an account's own feature flags can change what a stand-in shows. The owner logs in once with
`/login` in a new, empty config folder made for it, which nobody reads and which is removed afterwards; never `~/.claude`, never `e2e:live`. Haiku,
each held 20 s: a write; two reads outside the folder in one message; a background agent's write; a plan; and in auto mode a write under an `ask` rule
and, in a throwaway container, an `rm -rf` of the trial's own empty working folder without one, once with the hook's yes and once left to run out. A
wrong call let run ends the idea here too. Auto mode is held only if both its yeses are taken. Note there what `permission_mode` a fork's hook gives.

## The way there
Each slice goes out alone and leaves nothing half wired. Two days each is a guess.

1. **The main conversation's yes, no and «stop asking» by the hook.** The port and the wire first, with a test for each side; then the held request,
   its limit, the pairing, the version list, decision 5's second with its own test, a fake-claude that reads the hook's answer and closes or leaves its
   request as the real one does, and Lysica's keys refused there.
   *Useful alone:* a yes to such a call cannot reach another, and one whose dialog is taller than the screen is answered from the phone. It does nothing
   for agents.
2. **Agents.** First the card shows the whole call: a write's content, an edit's two sides, every argument of an MCP tool, no cut at 4,000 characters,
   kept out of events and the log; one too long for that is let go. With it «Show it in its terminal». Then their requests are held, and T-4 and T-20
   of the threat model say so.
3. **Plans, the screen's rule and the deletion** above. The spec and N-11 are brought in step (closing N-11 is the owner's yes).

Answering Claude's own questions on the page is a new ability and gets its own task, on the owner's yes.

## Alternatives rejected
- **Stay with the screen and finish N-11:** it guards against what Claude Code drew last month. No rule can read a call's name where the screen does
  not show it.
- **Everything by the hook at once:** an agent's call would be asked on a card that shows only a file's path, with no dialog anywhere.
- **The hook first, keys as the way back for the same call:** all the matching stays, and a key sent after the hook's answer can land in the next
  dialog.
- **`PreToolUse` held instead:** it has the call's id, but runs before every call, whether Claude Code would ask or not, and hides the dialog. It is
  the place for standing rules.
- **The channel relay for permissions:** a preview behind a development flag that shortens the words and turns plans and options off.
- **The Agent SDK's `canUseTool` or `--permission-prompt-tool`:** neither is the official program in a terminal (P-4).
- **A no that says «try again once it is approved»:** each approval costs a turn, and the new call must again be known by its words.

## Consequences
- For the hook's part Fleet rests on a documented contract, no longer on a drawing. That can change too: both of the trial's scripts run again
  for each version added to the list.
- **It no longer catches** that a card's words differ from what the dialog shows. Until slice 2 the card of a write shows only its path, as today; the
  dialog has the rest.
- The terminal is still needed for: a dialog taller than the screen in auto mode or with no hook, and what Claude Code keeps for a person. After slice
  3 such a card has the dialog's words, no longer the hook's: in auto mode that is less than today.
- Slices 1 and 2 have both ways at once. What is let go is as safe as A-23 makes it, no safer.
- On Windows a `claude` that outlives its node (N-14) asks at a port another local process could take, and that one could say yes, as it could
  already.
- A repository's own hooks can answer first, as today, once its folder is trusted.

**Wrong if:** on a version in the list, a yes returned on one request lets another call run that no rule named on its card covers; or a yes sent a second
after the last key in the terminal runs a call that was refused there; or a request is still held after its question left the
list; or, once slice 1 is live, a key that the owner did not type goes into a dialog of a held call.

## What the attack changed
All thirteen findings are taken, and the verdict is narrower: the main conversation first, agents only after steps 10 to 13 and a card that shows the
whole call, auto mode on the screen. Two parts of the proposed fixes are not:
- *Keep an answered question until its call ends:* needless once a call's end is known by its `tool_use_id`.
- *The `Notification` hook as a second signal:* the screen already tells of each dialog; this comes 6 s later and never says when it is over.

## What the trial changed
The decision and its slices stand. In the text:
- a late no with `interrupt` is not thrown away (decision 7): accepted, because nothing runs by it;
- the main conversation's answers wait 1 s after a key, where the draft let them go at once (decision 5);
- a dialog has 10 s to be drawn, no longer 5 (decision 3);
- «more» also lets run what already waits and is covered by its rule, and the «Wrong if» says so (decision 4);
- a request can stay open after its question is over: the node ends it (decision 3);
- a fork's mode is `bubble` (decision 1); an agent that cannot prompt sends no hook, so no 10-minute limit is needed (step 13).

Not taken from the trial's own advice: *send the no without `interrupt` and stop the turn by itself.* That stop would be an Esc into a terminal whose
next dialog may already stand: a key at a held call, which decision 1 rules out.
