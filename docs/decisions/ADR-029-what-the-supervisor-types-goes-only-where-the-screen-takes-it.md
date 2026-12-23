# ADR-029 · What Lysica types goes into a session only where its screen, looked at in that moment, takes it

- **Status:** Accepted (2026-12-22, by the owner, «yes to the risk, V-10, O-2's description and A-23») for what the six criteria of
  A-23 (#357) say. The five points under «Decided while building» are the agents' and wait for the owner's reading; none is
  undone by a line of its own.
- **Date:** 2026-12-22
- **Decided by:** the owner (the task), an agent (how, and this text)

## Context
- A-3 held her yes back at one screen only: a permission whose words the hub holds (ADR-024, decision 7). Everywhere else her keys
  went in as she sent them, and so did her prompts: at a start's question whether to trust the folder, at a login, or beside a
  question that opened a moment before. ADR-007's known gaps said so.
- A handoff left a yes behind: the node was to answer the new account's trust question once, and where that account asked none, the
  yes stayed and answered the next one, whichever folder it was about.
- Claude Code draws a dialog without waiting for the hook that tells of it (anthropics/claude-code#12176). When the same call was
  asked again, its dialog could take the answer given to the first.
- `/cd` and `/add-dir` ask whether to trust a folder too. Their words were read out of the program (2.1.355), never seen drawn, so
  whether their options have numbers is not known. Menus Fleet cannot name, an offer to buy more usage among them, are the same.

## Decision
1. **The drawn prompt box is what says that nothing is asked.** Her text and prompts go only where the node sees it. At a permission
   and at a setup screen one known answer goes, and at a question whether to trust a folder nothing but Esc. One table says so
   (`packages/protocol/src/hers.ts`), and what no row names is refused. A screen Fleet has never seen is then refused too.
2. **The hub and the node both read that table.** The hub by what the node last told it (`packages/hub/src/rules/asked.ts`), so a
   refusal comes at once and no older node is asked; the node by its screen in the same step as it types
   (`packages/node/src/session/hers.ts`).
3. **One call of hers at a time.** Her keys wait until what was last typed for her had 2 s to show; a call sent beside another, or
   beside a prompt on its way in, is refused at once. If the owner types meanwhile, hers is refused.
4. **Words are hers whoever sends them:** a suggestion of hers that the owner accepts, a spawn's first prompt, and what Fleet sends
   the worker of a task she filed. A suggestion stays pending and a retry waits, with no attempt spent.
5. **At a trust question that is no start's, nobody's prompt is typed,** the owner's neither: its Enter would be the yes to a folder
   she may have chosen.
6. **A yes to trust belongs to one start** (`packages/node/src/session/trust.ts`): a handoff carries it only for a session this node
   saw past the question on the account it leaves, and it ends at the prompt box, at a prompt taken, or as it is typed.
7. **A question can be asked anew:** where its dialog is drawn again after the prompt box stood, or still stands 5 s after keys or an
   answer that could have ended it, it gets a new `at`, and an answer that names the old one is refused.
8. **A node says that it does this** (`guardsTrust` in its hello). For one that does not, the hub refuses her keys at a setup screen
   and her handoff of a session not known to be past the trust question.

### Decided while building
- **a. A menu or screen Fleet cannot name is the owner's.** `/model` and `/resume` go with it, as the same rule stops an offer to
  pay for more. The refusal says so, and the owner gets one event a start (`session.screen.unknown`) where no box is seen at all.
- **b. On an older node her keys at a prompt still go,** as AC-5 is written. 8f3c3d1e stopped nearly all of them there.
- **c. A digit and then Enter at a login count as two answers,** and are refused. Another answer goes 5 s after the last.
- **d. A handoff of a session that was not seen past the question asks the owner on the new account,** whoever hands it off, a
  rotation and the keeper included. So does one that exited before the node last started.
- **e. Words of hers that start with `!` are refused:** Claude Code runs them as a shell command, with no permission asked, and
  draws no box Fleet knows meanwhile.

## Alternatives rejected
- **A list of screens where her keys are dangerous** (8f3c3d1e): each new Claude Code screen is a hole until somebody lists it.
- **The hub alone decides:** what it knows is older than the screen, by as long as a dialog takes to be drawn and told.
- **`gate: trust` for `/cd`'s question too:** the page's button looks for the words of a start's question, which are not there.
- **A key the owner typed counts as the answer:** the card of a question that still waits would go. It only holds an answer back.

## Consequences
- She does less by herself: a worker at a menu waits for the owner. A question with several parts takes Esc, then her answer in a
  prompt. Her keys take about 2 s longer when they follow others.
- What the owner types goes in as before, on every screen. One thing changes for their card: for 5 s after a key typed in the
  terminal that could have answered a question (a digit in a text line too), an answer from the page is refused, and then the card
  has a new time.
- Not closed:
  - a question that opens by itself between the node's look and the key, a few milliseconds;
  - a question drawn later than 2 s after what opened it: text of hers with its Enter goes to it. A bare Enter goes nowhere;
  - an older node, until it is updated: it types her keys at a prompt without a look, and still keeps an unused yes;
  - at the box she can open `/cd` or change the mode with shift-tab. She cannot answer what that asks;
  - Claude Code's agent view reads as the prompt box too;
  - a dialog that ends by something other than a key or an answer through Fleet, and is replaced by the same call's within 5 s with no
    prompt box between;
  - where a login takes longer than 5 s to go on, a second answer of hers can reach what comes next;
  - a Claude Code whose box Fleet does not recognise stops all that is hers, in every session, until Fleet learns it;
  - a process with the free cookie acts as the owner (ADR-013, ADR-028), and the findings of review round 11 (N-11).

**Wrong if:** real Claude Code hides its prompt box while it works (her prompts to a busy worker would be refused), takes a digit at a
login only with an Enter after it, or two calls of `fleet_keys` sent together at a prompt both reach the terminal.
