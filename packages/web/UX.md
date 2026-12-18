# Fleet web UI: design notes

Why the UI is shaped the way it is. Each rule names the problem it answers and where it came from.
The sources are practitioner write-ups and design-system guidance, not controlled studies; treat them as
informed convention.

## What was wrong (v0, 2026-12-10)

Observed in the owner's first real session:

- The page opened on a long form. Starting a session failed only after submit, with
  `no ready account with headroom on this node`, because no account existed yet.
- The folder was a free-text path. The model was free text (`Opus`).
- Adding an account meant knowing that `~/.claude` could be typed into an "adopt" field.
- Answering Claude Code's folder-trust question meant pressing ↓ then Enter on a key bar.
- Most of the screen was empty; live sessions sat below two forms.

## Rules

| # | Rule | Why | Source |
|---|---|---|---|
| 1 | **Sessions are the page.** One card per session: state, repo, account, last answer, live terminal preview. Forms are dialogs. | With agents in parallel, a per-agent row with state and "is it waiting on you" beats a chat log or a form. | [Parallel agents need a dashboard, not chat](https://dev.to/tl77/parallel-agents-need-a-dashboard-not-chat-4ic3), [Agent of Empires](https://betterstack.com/community/guides/ai/agent-of-empires/) |
| 2 | **"Needs you" comes first**, and can be answered in place: Approve / Deny, Trust folder, Switch account. | The human is the bottleneck in parallel work; a blocked agent is the most expensive state. | [AI coding agent dashboard](https://blog.marcnuri.com/ai-coding-agent-dashboard), [Claude Code agent view](https://www.mindstudio.ai/blog/claude-code-agent-view-manage-multiple-agents) |
| 3 | **An empty state is an invitation with one primary action**, and it says what is happening and what to do. First run shows "Connect your first Claude account" with one button. | An empty state should tell the user what is going on, why, and the next step, with a single call to action. Inaccurate or missing status is the harmful case. | [NN/g: empty states](https://nngroup.com/articles/empty-state-interface-design), [LogRocket: empty states](https://blog.logrocket.com/ux-design/empty-state-ux), [Smashing: empty states in onboarding](https://smashingmagazine.com/2017/02/user-onboarding-empty-states-mobile-apps) |
| 4 | **Never fail after submit for something knowable before.** Start is disabled with the reason next to it and a button that fixes it. | Follows from rule 3: the status has to be accurate at the moment of decision. | same as 3 |
| 5 | **Every field has a working default, and remembers the last choice.** Folder = last used on that computer, else its root. Account = automatic. Name = folder name. Model, permissions and auto-rotate are remembered. Auto-rotate defaults to on, because rotation is the product (D-2). | The most likely next action is the last one. | [Superhuman: command palette](https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/) (recents first) |
| 6 | **Pick, don't type.** The folder field is a searchable list of the folders that exist on that computer: recent first, then git repos by last activity. The model is a set of buttons. Typing a path still works. | Recents on an empty query; full keyboard operation (arrows, Enter, Esc). | [VS Code UX guidelines: command palette](https://code.visualstudio.com/api/ux-guidelines/command-palette), [Mobbin: command palette](https://mobbin.com/glossary/command-palette) |
| 7 | **Shortcuts are shown where the action is** (`N` on the New session button, `⌘↵` on Send) and listed under `?`. Single letters are off while typing or while the terminal has focus. | Showing shortcuts next to actions teaches them; do not override the user's own keys. | [Knock: keyboard shortcuts](https://knock.app/blog/how-to-design-great-keyboard-shortcuts), VS Code guidelines above |
| 8 | **Plain words over internal names.** `busy` reads "working", `awaiting-permission` reads "needs approval", events read "Switched accounts and continued". Raw names stay in `data-*` attributes, tooltips and the audit log. | The owner should not need the protocol vocabulary to read the page. | rule 3 |
| 9 | **Security decisions stay explicit, but cost one click.** Trusting a folder is a button that states the folder and what trust means; it is owner-only and audited. It is never automatic for a new session. The one repeat: when the hub starts Lysica again in a base camp the owner already let her into, it answers that same question again for them (audited); any other folder waits. | Convenience must not turn a decision into a default. | RFC 001 §6, ADR-008 |
| 10 | **Lysica is the one conversation, and it lives on its own page.** The dashboard stays home (rule 1), led by her card (rule 11); her page (`#/lysica`, `Y`) is a chat with the commander, and a moon launcher on every other page shows her state and an unread dot. Her actions show as a trail of plain-word chips under her reply, never as raw tool calls; her mood and stickers are picked by code from what happened, not by the model. "She drives every worker" is a switch on her page, off by default; while it is on, the top bar of every page says so, with one-click off. | The owner asked for one agent to speak with; a dashboard is for many agents at once. Keeping the chat on its own page leaves rule 1 intact for the fleet. Code-picked mood copies the owner's Credi (ADR-005). | ADR-005; judgment, not research (see below) |
| 11 | **The commander is always there, and always says what she is doing.** Lysica is the only supervisor and the hub keeps her awake (ADR-008): no "Wake" or "Start supervisor" step. Her card heads the fleet page with explicit states in plain words (ready, thinking, commanding, needs you, waking up, can't wake yet: *why*), her last words, and one line to give her an order without leaving the page. While she is not running the page says what the keeper is doing and offers "Try now" only when it is stuck. She is not repeated among the session cards. Stopping her from her terminal reads "Restart" (she comes straight back); the owner's off switch is "Sleep" on her page, and then the page offers "Wake her". When she keeps failing, the page offers "Start her afresh" (with a confirm): giving up a conversation is the owner's call, never automatic. The actor the audit log called `supervisor` reads "Lysica"; the hub's own acts read "Fleet". | An always-on agent needs visible presence and explicit lifecycle states (ready, working, error) rather than a bare spinner, and a status strip that answers "what is it doing now?"; a chat that only opens after a manual start fails rule 3. | [Elastic: agent chat](https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/chat), [Stream: conversation state](https://getstream.io/chat/docs/sdk/flutter/ai-components/conversation-state/), [AgentUI best practices](https://limecloud.github.io/agentui/en/authoring/best-practices), [Hatchworks: agent UX patterns](https://hatchworks.com/blog/ai-agents/agent-ux-patterns/) |
| 12 | **Secrets are names on the page; a value shows only on purpose, and grants are never remembered.** The vault page lists names, notes, whether agents may use each and when it changed, never a value. Reveal is a deliberate click in its own dialog (no password: ADR-013) and shows one value there, with Copy, until it closes. Adding a secret is a dialog: the name is checked before submit, the value is masked text (not a password field, which would make the browser offer to save it in its synced password manager; some phone keyboards may still learn what is typed there, so paste long secrets), "Agents may use it" starts on (the owner asked that agents can use secrets); switched off, the dialog says plainly that a session the owner gives the secret to still exposes it to whatever reads that session. Each browser profile shows whether Lysica may use it, as a one-click switch that starts off (a profile holds live logins: opening it is a rule 9 decision). In New session, secrets and the browser start empty every time instead of remembering the last choice (the exception to rule 5): giving a session a secret or a logged-in browser is a security decision (rule 9). A browser profile a live session holds disables Start with the reason (rule 4). | A value on screen leaks to anyone looking or to a screenshot; a deliberate click in its own dialog keeps a value off the screen until the owner means it (there is no password to ask again: ADR-013). A remembered grant would hand the next session a credential the owner did not choose for it. | ADR-010; rules 4, 5 and 9 |

## Motion and effects

- UI transitions run 150–300 ms; nothing that reports feedback takes longer than about half a second.
  Not every state change animates. ([Primer: motion](https://primer.style/accessibility/design-guidance/motion-and-animation),
  [web.dev: animation and motion](https://web.dev/learn/accessibility/motion))
- Motion carries meaning: a rotating border means "Claude is working", an amber glow means "needs you",
  sparks mark a completed action (session started, account ready, accounts switched).
- Ambient effects (aurora, particle field) are slow, sit behind everything and dim on the session page so
  the terminal stays the subject. Looping animation never moves the box of a clickable element.
- `prefers-reduced-motion: reduce` turns all of it off: the particle field draws one still frame, bursts
  are skipped, CSS animations and transitions are cut to nothing. The loop also stops while the tab is
  hidden. ([Smashing: accessible UI animations](https://smashingmagazine.com/2023/11/creating-accessible-ui-animations))
- Lysica's page follows the same rules: her avatar breathes, blinks and moves its mouth with her voice level; runes
  orbit while she works, the halo turns teal while she listens. Under reduced motion she is a still portrait.
- The particle field is one canvas and one `requestAnimationFrame` loop, at most 110 dots, device pixel
  ratio capped at 2. This budget is our own choice; the search found no authoritative guidance on it.

## Not covered by the research

No source addressed a "needs attention" queue as a named pattern, form defaults specifically, canvas
performance budgets, or how a commander agent's chat should sit next to a fleet dashboard (rule 10). Rules 2 and 5 extend the nearest evidence; they are judgment calls and should be
revisited against real use.
