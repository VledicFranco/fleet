# ADR-029 · What Lysica types goes into a session only where its screen, looked at in that moment, takes it

- **Status:** Accepted 2026-12-23 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. The owner named
  A-23 (#357) themselves; how it is built, the points under «Decided while building» among it, is Lysica's choice. AC-6 is not met to
  the letter: the first two points of «Not closed» say where.
- **Date:** 2026-12-22
- **Decided by:** Lysica and the agents that built it, for task A-23

## Context
- A-3 held her yes back at one screen only: a permission whose words the hub holds (ADR-024, decision 7). Everywhere else her keys
  went in as she sent them, and so did her prompts: at a start's question whether to trust the folder, at a login, or beside a
  question that opened a moment before. ADR-007's known gaps said so.
- A handoff left a yes behind: the node was to answer the new account's trust question once, and where that account asked none, the
  yes stayed and answered the next one, whichever folder it was about.
- Claude Code draws a dialog without waiting for the hook that tells of it (anthropics/claude-code#12176). When the same call was
  asked again, its dialog could take the answer given to the first.
- `/cd` and `/add-dir` ask whether to trust a folder too. Their words were read out of the program (2.1.355), never seen drawn, so
  whether their options have numbers is not known. So were those that ask to trust a repository (2.1.357).
  Menus Fleet cannot name, an offer to buy more usage among them, are the same.

## Decision
1. **The drawn prompt box is what says that nothing is asked.** Her text and prompts go only where the node sees it. At a permission
   and at a setup screen one known answer goes, and at a question whether to trust a folder nothing but Esc. One table says so
   (`packages/protocol/src/hers.ts`), and what no row names is refused. A screen Fleet has never seen is then refused too.
2. **The hub and the node both read that table.** The hub by what the node last told it (`packages/hub/src/rules/asked.ts`), so a
   refusal comes at once and no older node is asked; the node by its screen in the same step as it types
   (`packages/node/src/session/hers.ts`).
3. **One call of hers at a time.** Her keys wait until what was last typed into the session, by whoever, had 2 s to show: keys, a
   prompt's Enter, the Esc that stops a turn, an answer from a card. A call sent beside another, or beside a prompt on its way in, is
   refused at once. If the owner types meanwhile, hers is refused.
4. **Words are hers whoever sends them:** a suggestion of hers that the owner accepts, a spawn's first prompt, and what Fleet sends
   the worker of a task she filed. A suggestion stays pending and a retry waits, with no attempt spent. What Fleet sends the worker of a task the owner filed is held to (g) alone.
5. **At a trust question that is no start's, nobody's prompt is typed,** the owner's neither: its Enter would be the yes to a folder
   she may have chosen. At any trust question no answer to a card is typed either, whoever gives it: the card asks something else.
   Only Claude Code's own words make a question one of trust: no path, no call written out, and nothing under the title of a
   permission Fleet knows, as that holds what a call was given: those of the tools with a dialog of their own, «Tool use», a skill's,
   «Read file», «Monitor» and the sandbox's «Network request outside of sandbox». In 2.1.112's published source every tool's permission
   has one of these titles but «Enter plan mode?», where nobody else has words. Under any other title nobody can tell whose words they are («Not closed»).
6. **A yes to trust belongs to one start** (`packages/node/src/session/trust.ts`): a handoff carries it only for a session this node
   saw past the question on the account it leaves, and it ends at the prompt box, at a prompt taken, or as it is typed. A session
   that just started is idle by its hook before its screen was read: its handoff waits for the screen, 5 s at most, then decides.
7. **A question can be asked anew:** where its dialog is drawn again after the prompt box stood, or still stands 5 s after keys or an
   answer that could have ended it, it gets a new `at`, and an answer that names the old one is refused. Nor does that dialog take an
   answer given to another call it could be the dialog of. While the first one's end is not known that holds for 10 minutes. Once it is
   (its call ended, or Fleet typed the answer), it holds until the repeated call's hook can no longer come, 5 s after the dialog was
   drawn: an answer given sooner waits those seconds. For longer it would refuse the owner every retry that looks the same.
   A dialog whose top is off the screen says too little to tell calls apart. There a yes to a call that waits waits out those 5 s
   wherever a call of the last 10 minutes that is over could be the one shown, and is looked at once more as it is typed. A no goes
   at once: it allows nothing, whichever call it reaches.
8. **A node says that it does this** (`guardsTrust` in its hello). For one that does not, the hub refuses her keys at a setup screen
   and her handoff of a session not known to be past the trust question.

### Decided while building
- **a. A menu or screen Fleet cannot name is the owner's.** `/model` and `/resume` go with it, as the same rule stops an offer to
  pay for more. The refusal says so, and the owner gets one event a start (`session.screen.unknown`) where no box is seen at all, or one in shell mode.
- **b. On an older node her keys at a prompt still go,** as AC-5 is written. 8f3c3d1e stopped nearly all of them there.
- **c. A digit and then Enter at a login count as two answers,** and are refused. Another answer goes 5 s after the last.
- **d. A handoff of a session that was not seen past the question asks the owner on the new account,** whoever hands it off, a
  rotation and the keeper included. So does one that exited before the node last started.
- **e. She types no shell command:** Claude Code runs what follows a `!` that stands first in its box, with no permission asked. A
  prompt of hers that starts with `!` is refused, also behind what is known to be taken out on the way: spaces, control characters and
  others that show nothing (Windows' terminal drops NUL and U+0080 to U+009F), control strings (U+0090, U+0098 and U+009D to U+009F,
  each up to its end, which Bun's `stripANSI` takes out), and lines that end as an image's path does (2.1.112's source attaches the
  image and pastes the rest). So is every call of keys that holds one, wherever it stands: moves and deletions, in that call or the
  next, can put it first. Up and down are refused at the prompt box too: they can bring back a shell command of the owner's (g).
- **f. Where a `!` gets first in some other way, the box says so.** The Enter of her words waits until the box shows them, 2 s at most,
  and then goes only into the prompt box: in shell mode it is held. Nor is anybody's prompt pasted into a box in shell mode, the
  owner's neither: it would run behind what stands there. Fleet does not clear that box itself: on a screen it misread, the
  keys that do would answer something. The refusal sends the owner to that terminal.
- **g. Nobody's half sentence goes with hers** (F12, 2026-12-23). A box that is drawn says that nothing is asked, not whose words stand in
  it: what the owner left there turned hers around. Her keys and prompts go in only where the box is empty or holds hers alone, and no Enter of hers is
  pressed once somebody typed a key there: by that key, never by what the box shows as the Enter is due, since their words can show late and a frame be half drawn. Where an Enter of theirs then sent both,
  she is told that it is in, or queued while the session works: told that it is not sent, she would order the work twice. After an Esc or a ctrl-c
  there, anyone's, what stands in it is nobody's known: those stop a turn, which can bring a message of the owner's back from Claude Code's queue (of ctrl-c not tried on a real one). So a ctrl-c of hers goes alone in its call.
  An Esc of hers behind words of hers that show, in a session at rest, stops no turn, and leaves them hers: she closes with it what a `/` opened.
  Up and down bring back what was sent there before, and are no keys of hers at the box: she could then neither send it nor take it away, and the owner had to open the terminal for it. The refusal sends her back until
  those words are sent or cleared; Fleet clears nothing itself (f). What Fleet itself sends a task's worker, a retry or the brief it was never told, goes in with nobody's either where the owner filed the task: they left half a sentence there, and Fleet's Enter sent it. Grey text is a hint where it begins with a letter, a digit or a quote, wrapped or not, and words where a sign comes first (`/compact`, `@src/a.ts`), with a caret or none.
- **h. A question that no hook tells of is told once it stood there 5 s with nobody typing** (F13, 2026-12-23), as `gate`, over the state that goes on
  under it: since rule 5 and (a) only the owner can answer it, so nobody else would ever hear of it. `/cd`'s and `/add-dir`'s is told as the trust gate with
  `otherFolder`, any other menu as `other`. The card for either only opens the terminal: the page's yes looks for the words of a start's question, which are not there,
  and names the session's own folder, which is not the one asked about. A menu right under the conversation's own words, with no rule between, is told to nobody: a worker can have written it. A prompt of the owner's is refused there too, and at a question whose options have no numbers (F14).

## Alternatives rejected
- **A list of screens where her keys are dangerous** (8f3c3d1e): each new Claude Code screen is a hole until somebody lists it.
- **The hub alone decides:** what it knows is older than the screen, by as long as a dialog takes to be drawn and told.
- **A button that says yes to `/cd`'s question from the page:** its screen was never seen drawn, so what the key would do there is not known.
- **To refuse the owner's prompt wherever no box is seen** (F14): a new Claude Code whose box Fleet does not recognise would stop every prompt of theirs.
- **To take grey text in the box that Fleet does not know for somebody's words** (g): a new hint of Claude Code's would stop all that is hers.
- **Up and down for her at the box, and the keys that take away what they brought** (g): a message of the owner's that waited in the queue would go with it, and nothing on the screen tells it from an earlier prompt.
- **A key the owner typed counts as the answer:** the card of a question that still waits would go. It only holds an answer back.

## Consequences
- She does less by herself: a worker at a menu waits for the owner. A question with several parts takes Esc, then her answer in a
  prompt. Her keys take about 2 s longer when they follow others.
- What the owner types goes in as before, on every screen. One thing changes for their card: for 5 s after a key typed in the
  terminal that could have answered a question (a digit in a text line too), a yes from the page is refused, and then the question has
  a new `at`. A no is typed at once, and the card keeps its place in the tray and since when it waits (`seenAt`). And an answer to a
  call that looks just like one that is over waits up to 5 s after its dialog was drawn (decision 7). So does a yes, never a no, at a
  dialog taller than its terminal, where a call of the last 10 minutes could be it. A prompt they send from the page into a box in shell
  mode is refused, where it ran as a command before. One that starts with `!` runs as before.
- Not closed:
  - **AC-6, a no:** at a dialog whose top is off the screen a no goes at once, so it can reach the repeated call instead of the one it
    was given to. That call is then refused, and nothing is allowed. Waiting would hold back every no of the owner's there;
  - **AC-6, two equal calls:** a yes read for the first can go into the second's dialog where the first one's question still stands as
    that is drawn (late hooks, calls asked close together). It allows the same call with the same words. In a random test that asks
    calls again all the time it was 1 in 400 of such yeses, as before this rule;
  - a question that opens by itself between the node's look and the key, a few milliseconds;
  - a question drawn later than 2 s after what opened it: text of hers with its Enter goes to it. A bare Enter goes nowhere;
  - a repeated call whose hook never comes, or comes more than 5 s after its dialog: another call it could be takes an answer there;
  - a call asked for the first time, whose dialog is taller than the terminal and whose hook comes more than 250 ms after it: that dialog can
    take the yes given to another call that waits, where that one's own was not drawn yet, or only without its top too. It could before this rule;
  - a menu that no hook tells of and that has a setup screen's words in it, such as a form of an MCP server's, takes one answer of hers;
  - a question whose options have no numbers and that shows no marked option with `enter to confirm`, such as `/resume`'s search: it is not told, and a prompt of the owner's
    goes into it. Whether real Claude Code draws an offer to buy usage in the form that is refused was not seen;
  - for the first 5 s, or beside a spinner, a question that no hook tells of is told to nobody: the hub still takes the session for idle or at work, and only the node's look refuses what is typed;
  - a menu with the conversation right above it and no rule between is told to nobody. The dialogs recorded in a running session have that rule; the view of the whole conversation (ctrl+o), for which this is, was never recorded;
  - half a sentence of the owner's still goes with a prompt that is not hers: their own from the page, or one of Fleet's, such as the one that carries the work on after a change of account;
  - a hint in the box that is not grey, that begins with a sign such as `/`, or whose further lines do not stand right under its first letter, reads as somebody's words: what is hers is refused until it goes. Where they are not set in at
    all, as 2.1.353 drew its agent view's at 30 columns, the screen is one Fleet does not know, with the same end;
  - grey text that Fleet does not know for a hint, where Claude Code shows the terminal's own cursor on its first letter and draws no caret (2.1.358 where it is told to, as on the owner's Windows computer on 2026-12-24): it reads as somebody's words, and what is hers is refused. The hints it draws before
    a first prompt are known (`Try "…"`). What it suggests after a turn is documented as grey text in the same place, and was not recorded, as that needs a turn. Fleet's sessions are started without such suggestions
    (`promptSuggestionEnabled: false`, docs/spec.md); where `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION` turns them on again, hers may be refused until somebody writes in that box;
  - words that somebody typed, drawn all in one colour of their own, that begin with a letter, and with no caret behind them, as where the terminal lost focus: they pass for a hint, and hers goes in behind them. 2.1.353 drew what is typed in the
    terminal's own colour; how it draws a slash command was never recorded, and one is told by its sign;
  - words typed there that show later than 2 s after the last key, and a box still being drawn 2 s on: hers is pasted as into a box without words. What is typed after her paste holds her Enter whatever shows;
  - an Esc or a ctrl-c that brings back a prompt of hers, and an Esc of hers over words she typed while the session works, or before those show: they count as nobody's, and what is hers is refused there until somebody sends or clears them;
  - what became of a prompt of hers behind which somebody typed is told by their keys, as nothing on the screen tells the queue from a box that was cleared. She is told `queued` though it is not, where they took hers away with keys after which the
    box was not seen empty as the next one came, and sent words of their own while it works; and where that Enter was a new line (behind a `\`, or read with other keys) and they typed on, or a question opened, until they send or clear it; and where they brought both back into the box after their Enter (Esc, up);
  - an Enter of theirs that comes after she was told how the box stands: hers goes in with it, and nobody tells her. She is told to look first; a task's retry looks at nothing, and its worker can be told twice what its check missed;
  - words of theirs typed into the middle of hers and sent at rest: she is told `queued` while that turn runs, and that nothing says that Claude has it once it is over;
  - a message of the owner's that waits in Claude Code's queue ahead of one of hers, if something that is no key at the box brings both back, such as a no to a permission (not tried on a real one): they count as hers;
  - Esc still always goes, so where two of them empty Claude Code's box, she can clear what the owner typed there (not tried on a real one);
  - keys the owner typed while the box was not drawn, that Claude Code put into it as it came back, behind words of hers whose Enter was held: they count as hers;
  - an older node, until it is updated: it types her keys at a prompt without a look, still keeps an unused yes, and has none of (f), (g) and (h):
    there only the hub's look at her words holds;
  - words of hers that become a shell command in a way (e) does not name, and show in the box later than 2 s after their paste: their
    Enter can run them. Where Claude Code takes no Enter meanwhile, as while it reads an image, they stay in the box, unrun, until
    somebody clears or sends them there;
  - a box in shell mode that is drawn otherwise than 2.1.353 drew it, or is taller than the screen: the owner's prompts go into it as before;
  - at the box she can open `/cd` or change the mode with shift-tab. She cannot answer what that asks;
  - Claude Code's agent view reads as the prompt box too;
  - a dialog that ends by something other than a key or an answer through Fleet, and is replaced by the same call's within 5 s with no
    prompt box between;
  - where a login takes longer than 5 s to go on, a second answer of hers can reach what comes next;
  - the other way round, a yes-or-no question of a worker's own about trusting a folder reads as Claude Code's: only the owner answers
    it, in its terminal. So does a permission under a title Fleet does not know, if the words in it, a worker's among them, speak of
    trust and of a folder or a repository: no card takes its answer then;
  - a Claude Code whose box Fleet does not recognise stops all that is hers, in every session, until Fleet learns it;
  - a process with the free cookie acts as the owner (ADR-013, ADR-028), and the findings of review round 11 (N-11).

**Wrong if:** real Claude Code hides its prompt box while it works (her prompts to a busy worker would be refused), takes a digit at a
login only with an Enter after it, or two calls of `fleet_keys` sent together at a prompt both reach the terminal without a look at the
screen between them.
