# ADR-034 · A permission is answered through Claude Code's own hook where Claude Code takes it; the screen keeps the rest

- **Status:** Proposed. It binds nothing. Part A of the trial has run, on 2.1.341 on Linux and on 2.1.357 on Windows, and with it a night's hold, on
  Linux alone ([results](../spikes/tui-web/results/2026-12-23-permission-hook.md)): nothing in it ends the idea, for the main conversation or for agents.
  It can be accepted once what the trial still owes, Part B, has run too.
- **Date:** 2026-12-23
- **Decided by:** nobody yet. Drafted, attacked, tried on both systems and reviewed by agents, each another one.
- **It would amend** decisions 1 and 7 of [ADR-029](ADR-029-what-the-supervisor-types-goes-only-where-the-screen-takes-it.md): at a held call Lysica
  loses every key, **the Esc that is always taken today included**, and a question is no longer matched to its dialog and asked anew. With them go, in
  `packages/protocol/src/`, the table in `hers.ts` and `promptRefusal` in `asks.ts`, by which the page refuses too; in `docs/spec.md` the prompt route
  (409 for anybody's while the session asks for a permission), the keys route («Esc alone always»), what `fleet_keys` takes at a permission without a
  read («`esc` alone»), «What of the supervisor's goes in» («Esc alone goes everywhere, at once», and no prompt at a permission) and «A question ends»;
  and T-20 of the threat model with its test of «Esc alone always». N-11 (#351) would be needless.

Paths are at `0512e71e`. Versions are Claude Code's. A step or a probe is the trial's, and the results page has what each saw.

## Context
- **Today Fleet hears of a permission by the hook and answers by keys.** Claude Code asks `PermissionRequest` over HTTP, the node says `{}` at once
  (`packages/node/src/hooks/receiver.ts`), then looks for that call's dialog on the screen and types a digit. The hook names no dialog and the screen
  names no call, so the two are matched by their words.
- **That matching is what grows and breaks:** `packages/node/src/session/questions.ts` (374 lines), about 230 lines of `classify.ts`, and seven test
  files that do nothing else (1,651 lines). Each review of ADR-029's code found another dialog taken for another's, or cut off by the screen. N-11 holds
  seven more such cases. The changelog names a permission or approval prompt in 36 of the 50 releases since 2.1.300 (a text search, fixes included).
- **The hook can answer** `allow` or `deny` ([reference](https://code.claude.com/docs/en/hooks#permissionrequest-decision-control)). In the main
  conversation the dialog is drawn while the hook runs, and the first answer wins. [A
  maintainer](https://github.com/anthropics/claude-code/issues/12176#issuecomment-3568292854) names asking somebody elsewhere as its use.
- **An answer belongs to one call.** Read in 2.1.112, the last release in readable source: it settles the call that started that hook and no other.
  Users saw a later answer thrown away when the terminal was first ([2.1.220](https://github.com/anthropics/claude-code/issues/82150),
  [2.1.316](https://github.com/anthropics/claude-code/issues/106114)). The trial saw it too, also while the *next* dialog stood (step 2), with one
  exception: **a late no that also stops the turn does stop it, and kills the call the owner had allowed if that still runs** (step 2-stop, probe
  `late-long`). Decision 4 is built around that.
- **A background agent differs:** the hook is waited for before its dialog is drawn (#82150; step 10). Agents run in the background by default since
  2.1.198.
- **What the hook does not tell:** a yes in the terminal ([#116226](https://github.com/anthropics/claude-code/issues/116226)), that the call then began,
  and which call it is: it has no `tool_use_id`, though the `PreToolUse` before it has.
- Fleet's limit for this hook is 5 s (`packages/claude/src/launch.ts:90`), Claude Code's default 600 s; its docs name no maximum.

## Decision
### 1. Which calls the hook answers
A request is **held** (its connection stays open until somebody answers) or **let go** (`{}` at once, and its dialog is answered on the screen). One
call has one way: into the dialog of a held one Fleet types nothing, **but for one key: the Esc of `session.interrupt`**
(`POST /api/sessions/:id/interrupt`), which is a no there and stops the turn. Lysica's `fleet_interrupt` sends it. No button does at a held question: a
worker's «Stop» ends its session, and the stop button of her chat is there only while she works. A request is held only where all of this is true:
- the version is on this system's list, or newer than all of it (decision 7);
- the hook's own `permission_mode` is `default` or `acceptEdits`, the two in which the trial answered calls. A fork's says `bubble` (step 13), which does
  not tell its conversation's mode: it counts as the main conversation's latest;
- it is no question with options, and no plan before slice 3 (a plan's own question comes in mode `plan`, and its yes was tried there);
- fewer than 32 are held in that session;
- it is the main conversation's; from slice 2 also an agent's, where its `PreToolUse` came and the card shows the whole call.

| Goes by the screen | Why |
|---|---|
| mode `plan`, but for the plan itself | auto mode decides there by default. In the trial it let reads outside the folder through unasked; what it could not check got a dialog and no hook. `classifyScreen` does not know that dialog: it is answered in its terminal, and until slice 3 no card says what it asks. Today a menu that no hook tells of has a card that opens its terminal once it stood there 5 s, where «enter to confirm» stands under its options; whether it does here was not written down |
| mode `auto` | Claude Code [can ignore the hook's yes](https://code.claude.com/docs/en/permission-modes#critical-path-removals-in-each-permission-mode) to a dangerous `rm`, whose dialog [says no by itself after two minutes](https://code.claude.com/docs/en/permission-modes#time-limits-and-denials-in-auto-and-bypasspermissions-modes). Part B tries it |
| modes `bypassPermissions`, `dontAsk` and any Fleet does not know | the first has the same two minutes and was not tried; the second refuses and does not ask |
| the sandbox's network question; a teammate's question, asked in its lead's terminal ([#82418](https://github.com/anthropics/claude-code/issues/82418)) | no hook comes |
| an MCP tool marked `requiresUserInteraction`, and what else Claude Code keeps for a person | a hook comes and its yes is not taken (step 8), or no hook comes |
| a folder's trust, a login, the text style, limits, `/usage`, `/model`, `/resume`, `/cd` | no permissions: as in ADR-029, never through this port |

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
stands. **None of these ends comes while the allowed call still runs and another dialog stands:** no prompt box is drawn, and no hook told that the call
began (probe `late-long`). So long, which is as long as that command takes, the page shows the first's card in the place of the second's. An answer to
it does nothing, by decision 4, and brings the second's card.

No hook tells of a no in the terminal to an agent in the foreground (there is none unless `CLAUDE_CODE_FORK_SUBAGENT=0` is set): its card goes when that
agent ends, and a yes until then does nothing (step 12).

If a call runs that the card said no to, the page says so: «it had been allowed in the terminal» (the node keeps a refused call's `tool_use_id` until
its turn ends).

### 4. What each answer says to Claude Code
- **Yes:** `allow`, the input untouched; for a plan the input sent back unchanged, as a bare yes is dropped.
- **More:** the same with the entries Claude Code suggested, each named on the card («adds the rule `npm test` to this project»). They are [not an
  exact list](https://code.claude.com/docs/en/hooks#permissionrequest-input) of what the dialog offers. A read that already waits in the main
  conversation and is covered by such a rule then runs too, as after the same answer in the terminal, and its own request stays open. A waiting
  command that suggested the very same rule kept asking, and so does an agent's held call. Where there are none, or one is anything but an allow rule,
  a folder or `acceptEdits`, that button is not there.
- **No:** `deny`. To an agent never with `interrupt`, so it goes on with the rest. In the main conversation with `interrupt`, so the turn stops as today,
  and with it what else still runs in it, as after «No» in the terminal. **But only while nothing else can have settled the call:** once a key went into
  the terminal or a «more» was given in that session, from one second before the request came on, the no goes without:
  - if the call was allowed meanwhile, that no does nothing: it goes on running, and the next question stands (step 2-no; probes `late-running` and
    `late-long`, on both systems; after a «more» `more-late`, on Windows only). With `interrupt` the same no killed the running command and closed the
    next question;
  - if it still asks, that one call is refused and the turn goes on (step 1). Who wants it stopped too presses Esc in its terminal (on the key bar
    under it, from a phone), not «Stop», which ends the session.

### 5. Keys in the terminal
**The owner's** go in at once, as today, and Claude Code takes whichever answer comes first. But it takes a bare Esc only some 60 ms after the key, on a
busy computer up to 0.3 s, and a yes that comes in that time can still run the call: the latest that did came 231 ms after the key. So **for 1 s after
any key into its terminal, the Esc of `session.interrupt` too, the main conversation's held call takes no answer:** it is refused, with nothing sent.
Today that is 5 s. A yes after that does nothing.

**None of Lysica's keys go in while a request is held, Esc included:** with only an agent's held, no dialog stands and her Esc would stop the main turn
unasked. The refusal names `fleet_answer_permission`, whose 3 is the no, and `fleet_interrupt`, which stops the turn and says so (decision 1).

**Prompts,** the owner's and hers, go in while the prompt box stands and only agents' requests are held. Today they are refused.

### 6. The screen
Until slice 3, ADR-029's matching serves what is let go. It is told of held calls too, and types nothing into a dialog that can be one of theirs. From
slice 3 this rule replaces it. **A permission's dialog that stands is always told:**

| Held now | What a standing dialog becomes |
|---|---|
| nothing | a card in the dialog's own words. A key goes only while that very dialog stands, whole on the screen and unchanged for 1 s, or for 5 s where an answer was just given. Not whole: no buttons, «answer in its terminal» |
| only agents' | the card adds «its terminal asks something too», without buttons: an agent in the foreground draws a dialog for its held call, and nothing tells that from another's |
| the main conversation's | it is taken for that call's. If it is another's, it gets its own card once that call is over |

One dialog is known to be no call's: the sandbox's question about a website (`Dialog.noCall` and `NETWORK`). Whatever is held, it gets its own card at
once, by the first row, and is what the owner is asked while it stands, as today.

### 7. When something goes wrong

| What happens | What Fleet does |
|---|---|
| **Late or doubled:** the question is over, or somebody answered it | refused, «it no longer asks that», nothing sent. Before Fleet knows (a moment, or as long as decision 3 says) the answer is sent, and Claude Code throws it away: a yes, a «more» with its rules, a no without `interrupt`. The one that would do harm, a no with it, is not sent then (decision 4). An agent's late no was not tried |
| **Lost** on the way | hub to node: not sent (503) or unknown (504); tried again, it is taken or refused as above. Node to Claude Code: the connection is gone, and the page says so |
| **Not taken:** the very dialog of the yes still stands 5 s later | «your yes was not taken», asked again by decision 6 |
| **Forged question:** a process with the session's secret posts one | a yes goes back to the forger and allows nothing. The main conversation's is gone after 10 s, today 5. An agent's stays until a no or the limit, longer than today, and can hold up a release for its drain hour. It blocks no prompt (decision 5) |
| **Forged answer** | as today (ADR-013, ADR-028). Lysica's yes still needs the read that showed her that very question |
| **The node dies, or the limit ends** (86,400 s, of which eight hours were tried, on Linux) | the hook gives no answer: the dialog stands, or an agent's is now drawn, and nothing runs (both tried, the limit's end at 10 s). `onFailure: "block"` is never set |
| **The hub is away** | the node keeps holding; the card is back when the link is |
| **A release** | waits while a question waits, and gives up after its drain time, as today |

**Versions.** `@fleet/claude` lists for each system those on which every step has passed that the system can run: 2.1.341 on Linux, 2.1.357 on Windows.
**2.1.357 is not on Linux's list:** the sandbox's step 6, one of those that end the idea, never ran on it, as Windows has no sandbox. (Fleet's image pins
2.1.341: `deploy/docker/Dockerfile`.) A system without a list (macOS) lets all go, and so does a version below its list's oldest; that is never below 2.1.113, before which an unreachable hook was a silent no
([#46193](https://github.com/anthropics/claude-code/issues/46193): one user's retest and a bot's note). On one newer than the list the hook is used
untried, and the owner gets one event per version that says so.

### 8. What it makes needless
Of ADR-029 all stays that holds Lysica's words, keys and prompts back (`hers.ts` twice, `held-enter.ts`, the hub's rules) and all about trust, but for
decision 5's row. Its decision 7 (asked anew, the 5 s waits, a repeated call kept in mind, dialogs without their top) serves the main conversation until
slice 1 and most agents' calls until slice 2, and is deleted in slice 3. That slice deletes `questions.ts`; from `classify.ts` all that knows a call by its
words (`asksFor`, `mayAskFor`, `byWords`, `writtenOut`, `draws`, `planIn`, `retitled`, `sameCall`); and the tests `asks-for`, `side-by-side`, `remembered`,
`ruled-out`, `random`, `topless` and `same-call`: about 600 lines of source and 1,651 of tests, less what decision 6 needs. `sameDialog`, `answerKey` and
`classifyScreen` stay, and with them what tells the sandbox's question from a call's (`noCall`, `NETWORK`, `website`).

## What the trial still owes
**Part A has run, and cost no tokens and no login.** `docs/spikes/tui-web/scripts/hook-trial.mjs` and `hook-probes.mjs` run the real program against a
stand-in for the API and one for the node, in an empty home. Steps 1 to 4 and 6 would each have ended the idea. **One reading comes with a yes to this
ADR:** by its letter step 3 failed, as a yes just after a bare Esc wrote the file. It does not end the idea, because Claude Code had not taken that
Esc yet (as a key code of its own it is taken within 12 ms, and the yes then does nothing), the call that ran was the one the yes was for, and in
decision 5's second Fleet sends none.

**A night was held, on 2.1.341 on Linux:** a call of the main conversation's and one of a background agent's waited eight hours each, once, and the hook's
yes then ran them. The limit stays at 86,400 s by choice, for eight hours are shown and no more. Not shown is a longer hold, a night on another
version or on a computer that sleeps meanwhile, nor one on Windows, where the main conversation's longest was 61 minutes and an agent's was one minute.
Past those times decision 7 is what is relied on: where Claude Code gives a hold up early, or its connection breaks, the dialog is left, and nothing
ran. No command hook is built in the HTTP one's place unless a hold is seen to fail.

Before this can be accepted:
- **Part B, which needs the owner's yes, for this one act,** as an account's own feature flags can change what a stand-in shows. The owner logs in
  once with `/login` in a new, empty config folder made for it, which nobody reads and which is removed afterwards; never `~/.claude`, never
  `e2e:live`. Haiku, each held 20 s: a write; two reads outside the folder in one message; a background agent's write; a plan; a command in mode
  `plan`, to see whether that dialog without a hook comes there too; and in auto mode a write under an `ask` rule and, in a throwaway container, an
  `rm -rf` of the trial's own empty working folder without one, once with the hook's yes and once left to run out. A wrong call let run ends the idea
  here too. Auto mode is held only if both its yeses are taken. Note there what `permission_mode` a fork's hook gives.

## The way there
Each slice goes out alone and leaves nothing half wired. Two days each is a guess.

1. **The main conversation's yes, no and «stop asking» by the hook.** The port and the wire first, with a test for each side; then the held request,
   its limit, the pairing, the version list, decision 5's second with its own test, a fake-claude that reads the hook's answer and closes or leaves its
   request as the real one does, and Lysica's keys refused there. Decision 4's no has two tests. A long command allowed in the terminal, while a second
   dialog stands: after the card's no it still runs, and the second still asks. And a read let run by the «more» to another, in the moment before the
   node hears that it ran: the no that goes then has no `interrupt`. Once the node has heard, nothing is sent (decision 3).
   *Useful alone:* a yes to such a call cannot reach another, and one whose dialog is taller than the screen is answered from the phone. It does nothing
   for agents.
2. **Agents.** First the card shows the whole call: a write's content, an edit's two sides, every argument of an MCP tool, no cut at 4,000 characters,
   kept out of events and the log; one too long for that is let go. With it «Show it in its terminal». Then their requests are held, and T-4 and T-20
   of the threat model say so.
3. **Plans, the screen's rule and the deletion** above. `classifyScreen` learns the dialog of plan mode that has no hook. Its options have no numbers
   for `answerKey`, so until another key was tried its card says «answer in its terminal». The spec and N-11 are brought in step (closing N-11 is the
   owner's yes).

Answering Claude's own questions on the page is a new ability and gets its own task, on the owner's yes.

## Alternatives rejected
- **Stay with the screen and finish N-11:** it guards against what Claude Code drew last month. No rule can read a call's name where the screen does
  not show it.
- **Everything by the hook at once:** an agent's call would be asked on a card that shows only a file's path, with no dialog anywhere.
- **The hook first, keys as the way back for the same call:** all the matching stays, and a key sent after the hook's answer can land in the next
  dialog.
- **Every no without `interrupt`, and an Esc of Fleet's to stop the turn:** that Esc can land in the next call's dialog.
- **The first's card ends as another dialog takes its place:** only the dialogs' words tell that, the matching this does away with.
- **`PreToolUse` held instead:** it has the call's id, but runs before every call, whether Claude Code would ask or not, and hides the dialog. It is
  the place for standing rules.
- **The `Notification` hook as a second signal:** it comes 6 s after the dialog and never says when that is over.
- **The channel relay for permissions:** a preview behind a development flag that shortens the words and turns plans and options off.
- **The Agent SDK's `canUseTool` or `--permission-prompt-tool`:** neither is the official program in a terminal (P-4).
- **A no that says «try again once it is approved»:** each approval costs a turn, and the new call must again be known by its words.

## Consequences
- For the hook's part Fleet rests on a documented contract, no longer on a drawing. That can change too: both of the trial's scripts run again
  for each version added to a list.
- **It no longer catches** that a card's words differ from what the dialog shows. Until slice 2 the card of a write shows only its path, as today; the
  dialog has the rest.
- The terminal is still needed for: a dialog taller than the screen in plan or auto mode or with no hook, plan mode's dialog that has no hook, of any
  height, and what Claude Code keeps for a person. After slice 3 such a card has the dialog's words, no longer the hook's: in those modes that is less
  than today.
- Slices 1 and 2 have both ways at once. What is let go is as safe as ADR-029 makes it, no safer.
- After a key in its terminal, or a «more», the card's no refuses one call and no longer stops the turn.
- On Windows a `claude` that outlives its node (N-14) asks at a port another local process could take, and that one could say yes, as it could
  already.
- A repository's own hooks can answer first, as today, once its folder is trusted. Whether Fleet's request then stays open was not tried. If it does, a
  no from the card can stop the call they allowed.

**Wrong if:** on a version of a list, a yes returned on one request lets another call run that no rule named on its card covers; or a yes sent a second
after the last key in the terminal runs a call that was refused there; or a no without `interrupt` stops a call that had been allowed; or a request is
still held after its question left the list; or, once slice 1 is live, a key that the owner did not type goes into a dialog of a held call, but for the
Esc of `session.interrupt`.
