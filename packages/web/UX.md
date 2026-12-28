# Fleet web UI: design notes

Why the UI is shaped the way it is. Each rule names the problem it answers and where it came from.
Most sources are practitioner write-ups and design-system guidance, not controlled studies; treat them as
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
| 1 | **The page is the canvas; everything else is a panel over it.** The canvas (rule 13) fills the screen and is always there. A session, the list, the vault, the accounts and the rest are panels (the conversation with Lysica is none: it is always beside the canvas, rule 10), each with an address of its own, so the browser's Back closes one (an open dialog first, and the panel under it the next time); what just opened takes no tap for 450 ms, so a double tap presses nothing in it, nor closes the dialog it opened; `Esc`, its × and a tap on the shade go to the canvas, and Back does not open it again. Accounts, computers, plugins and a plugin's card open **at the side** (440 px), and the canvas stays in use beside them, framed in the room they leave. A session, the list, the vault and the audit log need the width: they open **wide**, with the canvas's edge left as the way back. A wide one lies over a shade. Up to 1000 px every panel does, at full height: a wide one as wide as the screen, a side one at most 640 px, and on a phone (up to 700 px) each is the whole screen. One panel at a time: opening another replaces it. A panel and a dialog take the keyboard as they open and give it back to what opened them; behind a dialog, or a panel that covers the canvas, nothing can be reached. Forms are dialogs, except a plugin's connection, which is a form inside its panel. | With agents in parallel, a picture of who is doing what and what waits beats a chat log or a form. A panel keeps the owner's place: what is behind it is where they left it. | [Parallel agents need a dashboard, not chat](https://dev.to/tl77/parallel-agents-need-a-dashboard-not-chat-4ic3), [n8n: settings beside the canvas](https://community.n8n.io/t/help-us-test-some-canvas-improvements/201703), [Railway: centre in the space left](https://railway.com/changelog/2026-02-20-domains), [NN/g: bottom sheets](https://www.nngroup.com/articles/bottom-sheet/) (a visible close button, Back closes it, never stacked) |
| 2 | **Everything that waits for the owner is in one place, the tray, as decision cards**, each answered there with one tap; a setup screen, a question that stands only in its terminal (a menu, whether to trust another folder) and Lysica's suggestions open their session instead. The arrow of a card opens the session it is about, and of one Lysica asked her conversation, where it is answered too (rule 10: beside the canvas the one that stands there is not in the tray as well); answered in one place, or on another device, it goes from every other. The canvas can be panned away from a card; the tray stays over it, and steps aside only while a panel is open. The order is fixed (`decisions/decide.ts`): a decision card of the hub's (H-9: who asks, the question, why now, what each option costs with the recommended one said so in words on it, on one about a worker what the yes is to, the undo line, and what somebody outside wrote set apart; its session waits on the map, «Asks you: …», while it is open, and so does Lysica under her face and in her conversation when she asked it), a permission, a session out of usage, a folder's trust, a setup screen or a question in its terminal, an account to log in, a task to confirm, Fleet's own question what should become of a worker that stands still (ADR-038: no work waits for it, though it counts and keeps its place), Lysica's suggestions, a connection to reconnect, what the plugins found, a session out of usage that nothing the owner can answer now helps, and last a rule the owner may make of an answer they gave (H-10: Fleet's words for it, whole at every size, **Make it a rule** and **Not now**; nothing waits for it, so it is counted nowhere and not amber. Alone, the head says «Nothing needs you», or folded beside the canvas «A rule?», as narrow as a count; answered in a panel, the card leaves its place there to it until that panel is closed); within a kind the nearest end first, then the one that has waited longest. A card that may be about to be answered never moves: the one the sheet shows, and every card while the owner is at the tray (a pointer for as long as it rests there, a finger or the keyboard, and 4 s after), keep their places and what is new waits behind them; an answered card stays 0.9 s, dimmed and off, before the next moves up. News holds nothing up, so it gives way: Lysica's suggestions, a connection and what the plugins found keep no place before what work waits for (every kind that comes before them in the order), unless the owner is at the tray. While the page is still being told what waits, no card has a place to keep, and the first in the fixed order is first: on a fresh load (3 s at most), and each time the page is seen again (H-21), after a glance at something else too, until the hub has answered what it was asked since (at once where the connection lives; where it died, that is known 5 s after the first return it did not answer, or after the last word that came over it since, however short each look is, and the new one tells all; 10 s at most with an older hub; for as long as the hub is out of reach). Each return begins that anew, also one while the hub is still out of reach. An opened sheet, or the tray opened beside the canvas, is being read: seen again within a minute it stays as it was; after longer it stands at its top, in the fixed order. The owner's touch of the tray, or the keyboard in it, ends that: what they answer was seen, so it stays its 0.9 s and no second tap meets the next. A session out of usage offers «Switch account» only while another account of its computer has usage left; else its card says what helps, and until when where that is known: another account to log in, with its login one tap away, one still being checked, or «Claude accounts» to add one. That an account has usage again is said only where it is known: the end told of the five hours or the week it ran out in is past, somebody was answered on it in a window that began since (so it stays said once the first of its sessions went on), or a look at `/usage` since found room. Where another of its sessions ran out later, that limit has to be over too, and its hour is the one said; the page knows of it from that session alone, so it counts no more, though it may still hold, once that one was told to go on, was moved to another account or left the list. A limit with no such figure, a model's own for one, keeps Claude Code's words; where those give no hour either, the card says only that it may have some. One rule keeps a tap from answering what nobody has read, for everything that asks (`AnswerButton`, `kit/moved.ts`): a button takes no tap for 450 ms after it appeared, after its words changed, or after it moved on the page, whatever moved it (a reply of hers over her line, or that reply closed, a banner, a card above that grew). It is a shade dimmer until then. Scrolled by the owner it did not move, and no other button waits with it, so a lively chat holds only its own card. Nothing that asks stands in a list that the page scrolls by itself: Lysica's question is under her conversation, which goes on above it; on a short screen it takes the place of the line to her, which is off while she asks, so from 360 px wide a short one shows its answers without scrolling. A line the owner is writing in stays until they leave it, so that no word of theirs is taken for one of the page's keys. A long one opens at its beginning, each time. An answer that was not taken says why in a toast, wherever it was given. It holds for the tray's cards, the question in a session's panel and in Lysica's conversation, a folder's trust and a session out of usage there, «Let her in», Lysica's suggestions and what waits or counts under «Workers that stand still» (an answered one stays 0.9 s as well), and the buttons of an opened plugin card, where a button of the whole card («All seen») answers all that the card says, its figures aside; a plugin's own face is held as a whole when anything the card says changed. One shape for all: who asks, what, what each answer does, the answers. What an answer allows, a command above all, is never taken for whole when it is not: where its place is too low it is cut through a line, and under it «3 more lines» shows all of it on a tap. Only the words of a plugin or a task, and on the folded sheet a decision card's undo line and why it is asked (two lines and how many more there are: a tap shows them where they stand, over answers that keep their place, and answers nothing; whole while the card's words would scroll with it cut), are cut, after a few lines, and read in full opened. Only the first card's recommended answer is filled. A button says its outcome, never "Yes". No second confirmation: these are routine, and a confirmation asked every time stops being read; only a plugin's action that declares one (`confirm`, for what cannot be undone) asks again. A plugin's card with more than four items that wait shows three and one line for the rest, and all are counted. On a wide screen the tray folds to its count; up to 1000 px it is a sheet above her conversation that shows the first card and opens to all. There, on a phone of ordinary height (360x780), a decision card keeps its answers, what the yes is to and its undo line (two lines of it, the rest opened) in sight: what somebody outside wrote gives way first, then the words above scroll. On a very short screen, or with a reply of hers over her line, the longest cards scroll as a whole. The sheet stands on her conversation, which is under the canvas there, so a word of hers over her line moves the sheet up, which holds its buttons, and never lies over an answer. One question is asked elsewhere, though counted with the rest: Lysica's own folder, in her conversation (rule 10). What waits on a computer that is offline cannot be answered: it is neither in the tray nor counted until the computer is back. | The human is the bottleneck in parallel work; a blocked agent is the most expensive state. | [AI coding agent dashboard](https://blog.marcnuri.com/ai-coding-agent-dashboard), [Claude Code agent view](https://code.claude.com/docs/en/agent-view.md), [LangChain Agent Inbox](https://github.com/langchain-ai/agent-inbox), [Smashing: agentic UX patterns](https://www.smashingmagazine.com/2026/02/designing-agentic-ai-practical-ux-patterns/), [NN/g: confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/) |
| 3 | **An empty state is an invitation with one primary action**, and it says what is happening and what to do. The first steps stand over the empty canvas, which is framed below them: "Choose your commander" while nobody chose (each built-in persona and the owner's own, her picture and one line, one tap each, and "Make your own"; ADR-023), then "Connect a computer" with the command to run, then "Connect your first Claude account" with its main button filled. An empty zone holds one dashed invitation where its first card will stand; the one for the owner's life has a button for each kind of account. | An empty state should tell the user what is going on, why, and the next step, with a single call to action. Inaccurate or missing status is the harmful case. | [NN/g: empty states](https://nngroup.com/articles/empty-state-interface-design), [LogRocket: empty states](https://blog.logrocket.com/ux-design/empty-state-ux), [Smashing: empty states in onboarding](https://smashingmagazine.com/2017/02/user-onboarding-empty-states-mobile-apps) |
| 4 | **Never fail after submit for something knowable before.** Start is disabled with the reason next to it and a button that fixes it. | Follows from rule 3: the status has to be accurate at the moment of decision. | same as 3 |
| 5 | **Every field has a working default, and remembers the last choice.** Folder = last used on that computer (a start nobody answered counts), else its root; while words of such a start are back in the form, the computer and the folder are those it was for, also while that computer is offline (Start then says so), unless the form was opened from another one on the map or that one is gone; where there is a pointer it stands chosen as the form opens, and what is typed takes its place. Account = automatic. Name = folder name. Model, permissions and «Keep going when the account runs out» are remembered; of «Other…» the id is, once a session started with it. Keeping going defaults to on, because rotation is the product (D-2). The exceptions start the same every time: no secret, the session's own browser (rule 12), and «Work in a separate copy of the repository» off (N-7): remembered, the next session's work would land on a branch the owner did not ask for. It shows only on a computer that can do it. Removing such a session removes its copy only when git shows nothing uncommitted in it and its work is in the main checkout's branch; folders that git ignores and one command rebuilds (node_modules, dist and the like) go too, with anything put in them by hand. Otherwise it stays, and a toast says where and why (ADR-025). The line that stays, under Activity in «Everything», says it whole, without a pointer: whose copy, its folder and branch, why, and the command that removes it by hand apart, with a button that copies it (selects it, on a page without a clipboard). A start that was refused is brought into view, for on a phone the form is longer than the screen; for a git setting it says which, in which repository, and the two ways on, with no command: what depends on a setting cannot be known. Its Remove button keeps its words («Remove from list»), its outcome for the session: what becomes of the copy is only known once git has looked at it, so the toast says it right after on every screen (the button's title says it before, where there is a pointer), and Activity keeps it, a copy that stays as a warning. A copy Fleet decided to remove is not gone yet, and git may still keep it or its branch: that toast promises neither, and says where to look: the session's own page is closed by then. A label could only promise «if git shows nothing uncommitted and its work is in the main branch», and no removal loses what the owner did not let go. | The most likely next action is the last one. | [Superhuman: command palette](https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/) (recents first) |
| 6 | **Pick, don't type.** The folder field is a searchable list of the folders that exist on that computer: recent first, then git repos by last activity. The model is a set of buttons. Typing a path still works. | Recents on an empty query; full keyboard operation (arrows, Enter, Esc). | [VS Code UX guidelines: command palette](https://code.visualstudio.com/api/ux-guidelines/command-palette), [Mobbin: command palette](https://mobbin.com/glossary/command-palette) |
| 7 | **Shortcuts are shown where the action is** (`⌘↵` on Start session and Send; the key of an icon in the top bar is in its tooltip) and listed under `?`. The map is below («Keyboard»). Single letters are off while typing or while the terminal has focus. | Showing shortcuts next to actions teaches them; do not override the user's own keys. | [Knock: keyboard shortcuts](https://knock.app/blog/how-to-design-great-keyboard-shortcuts), VS Code guidelines above |
| 8 | **Plain words over internal names.** `busy` reads "working", `awaiting-permission` reads "needs approval", a `gate` says what it asks ("asks about its folder", "asks to log in", "asks in its terminal", with the whole question under it), in no more letters than "asks about its folder" has, or the name beside it has no room (an offer of Claude Code's own over its prompt box is one that "asks in its terminal" too: Fleet leads there and picks nothing), a session that waits on its decision card "asks you" and one with a suggestion "has a suggestion", whatever it is doing besides; events read "Switched accounts and continued". Raw names stay in `data-*` attributes, tooltips and the audit log. | The owner should not need the protocol vocabulary to read the page. | rule 3 |
| 9 | **Security decisions stay explicit, but cost one click.** Trusting a folder is a button that states the folder and what trust means; it is owner-only and audited. It is never automatic for a new session. The one repeat: when the hub starts Lysica again in a base camp the owner already let her into, it answers that same question again for them (audited); any other folder waits. | Convenience must not turn a decision into a default. | RFC 001 §6, ADR-008 |
| 10 | **Lysica is the one conversation, and it is always beside the canvas.** Her face stands in the middle of the canvas, with her name and her state in a few words; the conversation with her is a pane at the right of the canvas on every page, and under it in a window up to 700 px wide or 480 px high. A page that takes the screen lies over it; a panel beside the canvas stands at its left. The line between the two is the owner's: dragged, or moved with the arrow keys (`Home` and `End`: the least and the most; a double click: as it was at first), and kept in this browser, the width apart from the height. Never less than her line needs, and never so much that the open tray and a strip of the canvas have no room, which is panned and zoomed as ever. Under the canvas it is her line alone at first, which leaves the map the screen, and whole once that line is tapped or dragged up; in a window too low for both it stays her line, and a tap or a drag makes it the page. What she answers meanwhile stands over her line as its plain words, until it is closed or answered: seven lines at most (three in a window no higher than 480 px, one there while the owner writes, and none while a notice stands there), and a tap on them leads to her address, where the conversation is the page, on its own tab whichever she was last left on (where the mark stands under them too, three lines); one that came while no page showed it stands there as the page opens (the newest the owner has had in sight on no device: a page counts only while it is on show, and beside the canvas only once it was touched or a key pressed there since, with no page lying over the conversation). What the owner sent from that line stands over it beside a turning mark until she has taken it, under an answer of hers that stands there too; words she read inside a note of Fleet's are said to be that, and a tap leads to where they are sent as the owner's. An answer that is not laid there, one nobody asked for or one the page cannot place, is marked in one line over hers («New from Lysica»): a tap leads to it, which counts as having seen it where the conversation holds it; else it is seen once the owner is at the open conversation where it stands, or closed the mark. Where the conversation stands under the canvas, the opened tray and any page take its place: out of sight it takes no key either, and the tray folds again once nothing waits in it. The folded tray's answers are whole first: a conversation dragged so high that the last of them would be under the sheet's end gives way by what is lacking, down to her line alone, for as long as that question stands there (the next one takes its own, and no more, measured against the owner's height with the conversation never drawn open in between: what she answered stays over her line), and is as high as the owner left it after, also where they made it smaller under the question and as high as it lets again, with a visit to her address between; a tap or a drag of its line, or the key that makes it higher, leads to her address meanwhile, where it has no more: by the first tap or key, for under her line alone the question is asked what it would lack before anything opens (a drag is drawn as it goes, and gives way once the question has told). Two things do not give way to it: her own words over her line keep their lines, and while the owner writes in a field of the conversation other than her line (her studio, a wish for a worker) it stays 280 px high until that question is answered, for her line alone would take the field from under their words and the next of them would be shortcuts. `#/lysica`, `Y` and a click on her face lead to her line, whichever tab of the conversation was open last: the conversation is the tab again as that address is gone to (come back to by Back, it is as the owner left it), and gone to with a mouse her line has the keys as soon as it is there, unless something was pressed or written meanwhile (a page loaded there moves no focus); `/` changes no address and opens that tab where the conversation stands; under the canvas that address makes the conversation the page, all under the bar. `Esc` there, or a tap or a drag of its line, leads back to the canvas. What she asks on a decision card stands first in the conversation, over it, where that is beside the canvas or is the page, and then nowhere else: the tray's card with its answers, one at a time, the nearest end first; the one that is there keeps its place until it is answered or over. One that waits behind it is the tray's until its turn, where the tray is in sight beside the conversation: it can be answered there before, and none is in neither place. Where the conversation is the page the rule its answer offers stands behind the next, which gives it no room: what has none for both scrolls, with the question first; beside the canvas that rule is the tray's. Her state in the conversation names the question that stands there; under her face on the map, of several the one that ends first. It is there while she sleeps, too. Its words scroll in it, over what the yes is to, the undo line and the answers, which stay; only where those alone are too high does the card scroll as a whole. Under the canvas, in a conversation at least 737 px high (the page of a screen more than 800 px high, with no note under the bar), it takes at most half of it and the line to her stays in sight; in a lower one it takes what it needs, up to the conversation's height, and all that is under it is as high as the pane, a swipe further down: her conversation as it always is, with her state at its head, which names the question. While the owner writes in the line, or it listens, it is brought into sight with its buttons each time what stands there changes, and so is any other field of her conversation that is written in, as how workers should be managed behind her own tab; a question that waits behind changes nothing. Else the next one is shown from its beginning. Only who has gone on to the conversation, with no answer whole in sight any more, neither one of its own nor one of the rule behind it, is not brought back to it: the conversation stays where it is, or as near to that as it still reaches where the next question, or her state under it, takes less room, until they scroll back themselves or give an answer there. A tap that was held, an answer that was refused and one to the rule behind the question are no such answer, and who scrolls on after theirs has gone on again. What stands in the line stays in it. Beside the canvas the card is at most 60 % of the conversation high and leaves it 260 px (in a window up to 800 px high, with a conversation up to 560 px wide, it has what it needs up to the conversation's height, and her name's row and then the conversation give way); in a conversation dragged wider than 860 px it is at most 640 px wide, with the answers in as few rows as they fit in. It is set as a letter: nobody's words are in a box, hers are prose with what she says first a size larger, the owner's have a mark at their side, and what she did before she answered is one folded line («4 steps, 2 min») of plain words, never raw tool calls, which stands open beside her answer where the pane is wide enough for a margin. What is better seen than read she shows as elements (rule «Lysica's own replies», below). Her line is one pill: the talk button first (with a Gemini key: press it or hold `Space`; without, it is off and says why), then the words, a picture, a sticker, and Send once there is something to send. Her answer is spoken with that key while her voice is on; she stops as soon as the owner starts to talk. One nobody asked for, to Fleet's own note that something from outside waits (ADR-032) or that a worker stands still (ADR-038), is neither spoken nor laid over her line, where it is marked. What was said is sent as the owner ends it and a sticker at once: what is being typed stays in the line. The microphone's button stays while it records; under a page, or the tray opened over her line, that button is out of sight: the microphone is shut then, with what it took, and her voice stops. After 90 seconds it shuts by itself, maybe within a word, and so it does when the browser ends it or when `Space` is held and the window or tab loses the keyboard, so that nobody hears it let go of: then nothing goes, and what it heard waits in the line, with why, for the rest. A `Space` that is written in a field, presses another button than her microphone or Send, or is pressed in a dialog never ends what is said. When she cannot take an order (she is at a question, starting or out of usage), the microphone stays shut, also to `Space`, and the line says why in place of the field, with the button that helps when there is one («Let her in», «Wake her», «Try now»; where her line stands alone, why she cannot wake is whole beside «Try now», and giving her conversation up waits until it is opened); where the answer is given in her terminal, all of the line is the way there («Open»). Her studio, her stickers and she herself (her picture, who she is, her terminal, sleep, her standing rules) are tabs of the pane; below what she does without asking stands how the owner wants workers managed that stand still (ADR-038): whether she is told of them, each preference with what it rests on, and first, with a count, what waits for one tap, which her tab says too; her mood and stickers are picked by code from what happened, not by the model. "She drives every worker" is a switch on her own tab, off by default; while it is on, a warning at the top of the canvas says so, with one-click off. Like what asks it takes no tap for a moment after it came or moved (rule 2; 900 ms, for a second tap after one that seemed not to count, and only a tap that would switch it on: off is taken at once), and a tap on the line between the two acts as its click comes, so that it presses nothing the opened conversation lays under the finger (a finger or a pen that moved less than 16 px has not dragged, a mouse less than 4: the tap is the browser's own click, which Chromium sends up to 15 px, and it is the line's wherever the finger lifted: beside the line it presses nothing). | The owner asked for one agent to speak with; a canvas is for many agents at once. A short order should not cost a change of page, nor the whole answer a second one: the owner asked for the conversation to be there always, with the map beside it (2026-12-26). Code-picked mood copies the owner's Credi (ADR-005). | ADR-005; judgment, not research (see below) |
| 11 | **The commander is always there, and always says what she is doing.** Lysica is the only supervisor and the hub keeps her awake (ADR-008): no "Wake" or "Start supervisor" step. Her state is in plain words (ready, thinking, needs you, waking up, can't wake yet: *why*), and while she is not running the page says what the keeper is doing and offers "Try now" only when it is stuck. She is the middle of the canvas and is never one of the sessions on it or in the list. Stopping her from her terminal reads "Restart" (she comes straight back); the owner's off switch is "Sleep" behind the tab of her name in her conversation, and then the page offers "Wake her". When she keeps failing, her conversation offers "Start her afresh" (with a confirm): giving up a conversation is the owner's call, never automatic. The actor the audit log calls `supervisor` reads as her name in force (Lysica, Aurora or the owner's own, wherever the page names her, with her persona's pictures); the hub's own acts read "Fleet". "Change", behind the tab of her name, opens the dialog that chooses, makes or changes who she is; while she is not running there are no tabs, and it stands under why she is not there, with the switch for whether she drives every worker: the button that wakes her is whole first (after a question of hers, where one waits), and these are a scroll away where a window has no room for all. | An always-on agent needs visible presence and explicit lifecycle states (ready, working, error) rather than a bare spinner, and one place that answers "what is it doing now?"; a chat that only opens after a manual start fails rule 3. | [Elastic: agent chat](https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/chat), [Stream: conversation state](https://getstream.io/chat/docs/sdk/flutter/ai-components/conversation-state/), [AgentUI best practices](https://limecloud.github.io/agentui/en/authoring/best-practices), [Hatchworks: agent UX patterns](https://hatchworks.com/blog/ai-agents/agent-ux-patterns/) |
| 12 | **Secrets are names on the page; a value shows only on purpose, and grants are never remembered.** The vault lists names, notes, whether agents may use each and when it changed, never a value. Reveal is a deliberate click in its own dialog (no password: ADR-013) and shows one value there, with Copy, until it closes; a second press on Reveal neither hides nor copies it. Adding a secret is a dialog: the name is checked before submit, the value is masked text (not a password field, which would make the browser offer to save it in its synced password manager; some phone keyboards may still learn what is typed there, so paste long secrets), "Agents may use it" starts on (the owner asked that agents can use secrets); switched off, the dialog says plainly that a session the owner gives the secret to still exposes it to whatever reads that session. Each browser profile shows whether Lysica may use it, as a switch that starts off (a profile holds live logins: opening it is a rule 9 decision). One click opens it; where accounts of the owner's list (E-5) are in it, on either page that has the switch, a question names them first. In New session no secret is given and the browser is the session's own, which keeps nothing, every time, instead of the last choice (the exception to rule 5): a secret, a profile with its logins, or another session's browser («Shared», picked among those that run on that computer and offered only where one does; W-2) is a security decision (rule 9). «New session» beside an account that was never logged in to opens it with that account's browser chosen, and «Add an agent» on a session's browser with that browser: that press is the decision. A browser profile a live session holds disables Start with the reason (rule 4). What a plugin's connection keeps is counted in the vault and changed only in Plugins, where a secret field says that one is set and never shows it. Who may read the words in a connection (nobody but the owner, a model that summarises them, or Lysica too) is a choice there that starts closed. An account used in a browser (E-5) is listed there too, by domain, and never asks for its password: it says where to log in once, and its switch is its browser profile's. An account that is added to a browser that is open to Lysica already asks the same way before it is. Closing the switch, or removing the account, stops no session: the page names the one that still has the browser. | A value on screen leaks to anyone looking or to a screenshot; a deliberate click in its own dialog keeps a value off the screen until the owner means it (there is no password to ask again: ADR-013). A remembered grant would hand the next session a credential the owner did not choose for it. | ADR-010; rules 4, 5 and 9 |
| 13 | **Everything has its place on the canvas, and keeps it.** Lysica is the middle; the owner's computers with their sessions stand to the east, their life (the plugins) to the west, her board to the north, the engine room (accounts and the Fleet release) to the south. Positions are computed by hand (`mission/layout.ts`), never by a force or an automatic layout: a card keeps its slot while it is there, so the owner learns where things are. What a card shows depends on how near the owner is, in three distances. The camera frames everything until the owner moves it; from then on it is theirs. Lines run from Lysica to each zone, coloured by the most urgent thing in it; one from a session to its account is drawn only for a look or a move. A card opens its thing; nothing connects or deletes by hand, and only whole zones move, in a mode of their own. The details are below («The canvas»). The list (`#/list`, `E`) holds the sessions, the tasks and the plugins' cards as rows, with the finished sessions and the last events, for whoever prefers to read or hear them. | In ten seconds the owner should know what the fleet is doing, where, and what waits (docs/vision.md, «See»). A place that never changes is found without reading. A picture of zones reads at this size (tens of cards) and stops reading in the hundreds. | [Home Assistant: cards that keep their place](https://www.home-assistant.io/blog/2024/03/04/dashboard-chapter-1/), [React Flow: contextual zoom](https://reactflow.dev/examples/interaction/contextual-zoom), [Kiali: detail by zoom](https://raw.githubusercontent.com/kiali/kiali/master/frontend/src/pages/Graph/Graph.tsx), [React Flow: layouting](https://reactflow.dev/learn/layouting/layouting), [Grafana node graph](https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/node-graph/), [WCAG: dragging movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html); the alternatives weighed are in [ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md) |
| 14 | **Nothing is said twice, and a card shows one action.** No tile repeats a number the page already shows: the status line counts what needs the owner, is broken, works or is not known, each count is a button that goes to the next of them, and what is quiet or done is not counted. One number does stand twice: what needs the owner, there and at the head of the tray. The owner's week (H-12) is one quiet line at the foot of the canvas, only on the bare canvas: time looked at Fleet, asked, answered, the commander's acts without a card («commander acts, no card»; on a phone «no card»), each with last week's in brackets; never «without asking», for what the owner asked for in words counts there, and its tooltip says so, and that what may come from their answer to a card does not; it asks for nothing and is no button. A number in it is never cut: where wide letters leave no room, «last» goes first, then every letter is a little smaller. It follows a card or a question of Claude Code's, a folder's trust too, as it comes or is answered. On a phone it takes the canvas's whole foot, so the canvas's «React Flow» mark, which its makers ask for (its licence does not), stands upright over it at the canvas's edge: neither lies over the other. One «New session» button in the top bar, and a plus on each computer that starts one there. A card or a row shows only the action its state calls for (an account that needs a login shows «Log in»); the rare ones (check usage, re-check the login, remove) sit behind one «more» menu in the panel, the destructive one last and still confirmed. Fleet's own panels are icons in the top bar, with their names in the tooltip, and on a phone one menu with the names written out. | Defer what is rarely used, keep the route to it obvious, never hide what is used often. | [NN/g: progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [NN/g: contextual menus](https://www.nngroup.com/articles/contextual-menus-guidelines/), [NN/g: dashboards](https://www.nngroup.com/articles/dashboards-preattentive/); that a tile repeating visible state should go is our inference |
| 15 | **Six states, each a shape and a colour, and filled means act.** Everything on the canvas, a session, an account, a computer, a plugin's card, is in one of six states (`kit/tone.tsx`; the table is below). The two that ask for the owner's eyes are filled; the four that do not are outlines. A group shows its most urgent member's. On the canvas a session's state is written out only where the owner must act, and a computer says when it is offline; a task, the release and a connection in trouble say in a few words how they stand. In a panel a state is always the same badge, its shape with its word, whatever it is a state of. Everywhere else the state's word is there for whoever hears the page. Names are always written: a shape replaces a status, never a name. | Two filled shapes among outlines are found without reading; a word on every card would be read every time. Colour is never the only cue: the shapes differ in greyscale. | [Carbon: status indicators](https://carbondesignsystem.com/patterns/status-indicator-pattern/) (no more than five or six; a group shows the most urgent), [Healey: perception in visualization](https://www.csc2.ncsu.edu/faculty/healey/PP/), [WCAG: use of color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html), [NN/g: icon usability](https://www.nngroup.com/articles/icon-usability/) |

## The canvas

Rule 13 in detail. The numbers are in `mission/layout.ts`, and `mission/mission.css` draws to them.

- **Who stands where.** A computer is a zone, by name; in it its sessions, oldest first, and the tasks no live session
  works on. «Life» holds the plugins' cards and the connections that have a trouble and no card. «Board» is there only
  while Lysica has put something on it. The «Engine room» holds the Claude accounts, by name, and the Fleet release; a computer that runs from a folder of Fleet's code is not «behind» it but counted apart («up to date, 1 updated by hand»), and its row in Computers says that releases leave it alone and what updates it.
- **Whose a session is.** Once the owner has domains (ADR-021), a session's card, its row and its panel say its domain by
  its name, after its folder and its account: «No domain» for one in no domain's folder, and the id of one the page does
  not know, never nothing. Without domains nothing of them shows. A card's line is read from the left and gives way from
  its end: a name is cut, with «…», only once each one after it is down to a letter and a whole «…», and never to less. So
  the domain takes the room its folder and account leave, and the account the room its folder leaves, as before there
  were domains. The pointer over its card or its row shows them whole.
- **What else a session's card says** is two lines at most, for a card is one row high and a third would squash them all: the task it works
  on, and why an answer of the owner's has not reached it yet, one line each; then, where there is room, what it needs or said last, on two
  lines where it is alone. What it needs is said beside its name in any case («out of usage»), and whole in the tray.
- **Which account it spends** (H-14). At rest it is said in words, and no line is drawn: with twenty sessions a line each is a
  tangle nobody reads. A session's card names its account, from mid-way too, and so do the words under Lysica's face. An
  account's card says the fuller of its two limits («Week 38% used», «5 h 95% used»), or «out of usage», «needs a login» or
  «not measured». A figure that is over is not said, nor on the accounts page or in New session: its window has started again, or
  the account was out of usage and is back. A check of `/usage` reads the reset only as words, not as
  a time Fleet can compare: where nothing else told the time, a figure stands until five hours, or seven days, after the account's last reading.
  Where two computers have an account of the same name, the cards of both say whose they are («on laptop»).
  - **A look** draws the ties: one line from the account to each session on it, with a ring round both ends. The pointer that
    stays on a card for 150 ms is a look, and so are the keyboard's focus and a tap. A tap also opens the card's page: the tie is
    there on return, for 12 s of looking or until a tap elsewhere on the map.
  - **A move** to another account shows by itself: the new tie draws once, the old one is dotted, and the card says «work →
    personal», from near in the place of its folder and domain. So it is read on a phone too, where the accounts may be out of
    view. After 12 s of looking at the map it is over, also where its card was out of view; a move made while the page was in a
    pocket, under a panel or a dialog, or seen from far, where no card is drawn, waits until the owner is there or comes nearer. The
    page compares each session's account with the one it last had, so it knows of no move from before it was opened.
  - The lines run in the gaps between the cards, and those of one computer share their way. With the zones where Fleet puts them
    none passes a card; once the owner has moved one, a line may pass behind Lysica or behind a zone that stands in its way. They
    are neutral, for a colour here means a state. That they show only for what is looked at is as in [Nomad's
    topology](https://developer.hashicorp.com/nomad/docs/monitor/cluster-topology). From far there are none.
- **What it takes.** A session's memory and CPU stand on the top line of its card, in its row and on its page; CPU is in %
  of one core. On a card what the session asks takes that place: the owner acts on that first. A computer's zone says what
  its sessions take together (Lysica's own share too, which stands on her session's page), or how full it is where the
  owner set a limit, «no room» once that is reached (or sooner, while what just started, or a short check of Fleet's own, holds the rest) and «fix limit» where it cannot be read; the computers' page says why.
  The figures and these words show from near. That a computer starts no new worker until the owner makes room or mends the limit shows from every
  distance: its zone needs the owner, and that state's mark is on it and on its line on the computers' page (not while what just started, or a short check of Fleet's own that can still end by itself, holds the rest; one that did not end is the owner's, and the page says so and what ends it), though none of its cards does and the count of what waits does not count it. What is not known shows nothing: no zero, and no figure of before the page was left (O-12).
- **When something moves.** A card keeps its slot while it is there, a freed slot is used again, and a zone keeps the
  largest size it has had. When one outgrows that size, comes or goes, its side is centred again. What ended leaves a
  hole; the holes are closed, and the sizes forgotten, when the owner looks elsewhere (a panel opens, the tab is hidden)
  or presses «Show everything».
- **Growth.** East and west fill six rows and then grow away from Lysica, four where two zones or more share the side: one
  under the other, two computers of six rows are too high to be read at a glance. North and south fill two, or as many as
  their tallest card. A card is one, two or three rows high (`s`, `m`, `l`).
- **A window taller than wide** (a phone, a tablet upright) has the same zones under her in two columns: her board and
  «Life» left, the computers right, the engine room below both. Her lines run down between the columns and turn off to
  each zone's name. The conversation stands under the canvas, as high as the owner made it, and what waits is a sheet over it: what does not fit goes past its top, never off the foot. A limit: up to 490 px high with both notes, a note can lie over the name on what waits.
- **A low window** (a phone on its side) has them in one row, at most three cards high: «Life» and her board to her left,
  the computers and the engine room to her right. The count of what waits and the camera's button stand on one last line over the conversation, which the canvas ends above; the count opens over the canvas: no answer is ever
  under it.
  Up to 600 px wide (two apps on one phone's screen, a small phone on its side) the tray takes what the camera's button leaves. «Stop driving» stands under the bar at the left, in the opened tray's head beside the count: over neither her words nor an answer. In a conversation less than 330 px wide the words have a line of their own over the buttons.
  In both of these shapes every card is one row; the rest is read opened. Here her lines run behind the zones, amber ones
  too: over them they would cross the names of the zone before.
- **Three distances.** A distance is left a little later than it is entered, so a slow pinch never flickers.

| Distance | Zoom | What shows |
|---|---|---|
| Far | below 0.4 | each zone as one tile: its icon, its name, a large mark when it or something in it needs the owner or is broken, the state of up to twelve cards, and how many more there are. A tap goes nearer. |
| Mid | between | each card's state and name, a session's account, what is used of an account, and a few words for a plugin's card or a connection in trouble. A three-row card shows whole, but for its buttons. |
| Near | above 0.8 | everything. A card's buttons are there only here, where each is at least 24 px high for a mouse and 40 for a finger; the card itself opens from any distance but far. |

- **The camera** frames everything when the page opens, in the room the fixed controls, the tray and a side panel leave.
  Framing never goes below the zoom at which names can be read (0.46): what does not fit is one drag away. In a window
  taller than wide the first look takes the whole width (up to 0.7), unless all of it fits with names less than a
  tenth smaller. It follows what comes and goes until the owner drags, zooms, taps a far tile, goes to a card or walks to one with the keyboard.
  «Show everything» (`0`) frames it all and follows again; where the first look leaves something out, the next press shows
  all of it: as it is where its names can be read then, else as tiles, with names of up to two lines. One more goes back.
  A panel that covers the canvas closes onto the view it opened over, and while it is open the camera's keys do nothing.
- **What stands over it on a small screen.** What the camera brings into view is clear of the closed sheet, as high as its
  question makes it, and at least 160 px are planned for it (under a higher sheet a card still stands whole over it while there is room for one); it does not move with each question, only for a higher one. An open
  sheet moves nothing. On a phone the sheet stands over the conversation, and opened it lies over it. A first step is
  never under the conversation, the open tray or the sheet: it scrolls, and takes the place of the camera's button; on a phone on its side it leaves out
  what it is good for, for what to press, and never why that is off.
- **A task that waits for the owner** says «waits for your yes», and is answered in the tray alone: its card opens the tray
  there, with the keyboard on the question and not on an answer. Any other task opens its session, or the list.
- **Moving about.** Drag or scroll to pan; pinch, or scroll with Ctrl or ⌘, to zoom: in to twice the size, out until
  everything is in view as tiles with a little around it, and no farther. The map is never lost: a move stops while a part of
  Lysica or a zone is still in the room the fixed controls leave, and any card can be brought to the middle of that room. Only on
  the way from her to a zone that stands farther off than that room is large can a drag pass over bare ground, up to that zone.
  What stands under the fingers as they zoom stays there while they are in that room, and a view the owner left is never pulled
  back. The counts of the status line, the buttons and `Tab` reach everything without a drag.
- **Arranging.** «Move the zones about» lets the owner drag a zone, or move it with the arrow keys. Places are kept on
  the hub, apart for a wide and a tall window, and «Put everything back» forgets them. The others make room for a zone
  that was placed; two the owner placed may overlap. A canvas no wider than a phone's (700 px, beside the conversation too) has no such button, and of the camera's only «Show everything».

## The six states

| State | Shape | Means |
|---|---|---|
| needs you | filled amber diamond, `!` | a permission, a folder's trust, a setup screen, a question in its terminal, a suggestion or a task waits; a session is out of usage; an account or a connection has to log in; a connection lacks a setting; a computer starts no new worker until there is room or its limit is mended |
| broken | filled red octagon, × | a connection cannot be read; a release stopped on a computer |
| working | violet ring with a turning arc | a session starts or works; a task runs; a release rolls out; a connection reads for the first time |
| done | green ring, check | finished: a session that ended, a task that is done, a plugin's card that says so |
| quiet | small grey ring | nothing to do: an idle session, a task that waits for a worker, a healthy account, one out of usage (it comes back by itself), a connection that reads, a computer that is online and has room, or will by itself in a minute or a few (what just started, or a short check of Fleet's own) |
| not known | dashed grey ring, slash | what it shows may not be true: its computer is offline, its connection has not answered lately, its login is not checked yet |

A plugin's card says its own state. While its connection has a trouble the card shows the trouble's, unless it needs the
owner. In a group the order is: needs you, broken, working, done, not known, quiet; the zone of a computer that is offline
is not known, whatever is in it. A state the page does not know, from a newer hub, is drawn as not known.

## Keyboard

| Key | Does |
|---|---|
| `N` | New session; `⌘K` or `Ctrl K` also while typing |
| `/` | the line to Lysica |
| `Space`, held | talk to Lysica, where her line takes an order and Fleet has a Gemini key |
| `.` | the next thing that needs you |
| `0`, `+`, `−` | show everything, nearer, farther |
| `F`, `Esc` | back to the canvas; `Esc` also closes a dialog, and in the line to Lysica stops her turn |
| `Y` `E` `P` `C` `M` `V` `L` | Lysica, Everything, Plugins, Claude accounts, Computers, Vault, Audit log |
| `A` | add a Claude account |
| `⌘↵` or `Ctrl ↵` | send a prompt, start a session |
| `Enter`, then `F6` | go into a session's terminal, where every other key is the session's, and leave it. `Tab` goes past it. |
| `?` | this list, on the page |

Single letters are off as rule 7 says, and while a dialog is open. On Lysica's page they are words to her: all but `Space` and `/` go into her line, wherever the focus was, or nowhere where no line takes them (her studio, her stickers, while she sleeps, asks or is out of reach); the list under `?` opens from the canvas.
After a press on what stands beside a field that was written in (Send, Stop, Paint), or while the field is off because it works, letters go on in that field until a press or a focus elsewhere (a dialog too), another page, or `Esc`; while the line to Lysica is gone since she asks or is out of reach, they go nowhere for the first 10 s, nor for 10 s after each, and then are shortcuts again. In her line, where the page went there by itself, `Esc` first gives the focus back and stops nobody, until `Enter` or `Tab` was pressed in it, or anything with the pointer. There `Enter` sends and `Shift ↵` breaks the line; an `Enter` or `Esc` for a word the keyboard still offers is that word's, and an `Enter` held down is one. On a switch no letter is a shortcut.
`Tab` reaches the zones and cards that show, and the camera follows it. The keys are in `app/App.tsx`, `app/TopBar.tsx` and `kit/keys.ts`, `Esc` in `app/Panel.tsx`, `Space` in `lysica/Composer.tsx`.

## Panels, rows and forms

- **A page has one name**, in the menu, as its title and in the list of keys; a session's page has the session's, which wraps
  and stays in sight while the page scrolls. A phone's menu leaves the list of keys out.
- **Back finds a page where it was left**; one that was closed opens at its top, and so does a form, each time. The page that opens takes the focus, and the
  last to close gives it back to what opened the first.
- **In the list what needs the owner is first**, the most urgent state before the others and then the newest, and its row
  says what it wants in place of its last answer. A row's time never has a line of its own.
- What happened says when as the owner would («1:06 AM», «yesterday 9:30 AM»), the exact moment under the pointer. The audit
  log keeps the exact moment in sight; on a phone it is what was done and by whom, to which session and when, then the details, which begin with Fleet's own name for it.
- **«Nothing here yet» is said only once it was read**, never while it loads or after it failed. What has no value is left
  empty, without a dash.
- A form selects its first field only where there is a pointer: under a finger the keyboard would cover the form.
- **A long form keeps its main button in sight**: its foot stays at the bottom of the screen and the fields fade under it
  (`.form-foot`). What has the focus, or is refused, comes to rest above it. New session says there, too, why it cannot start;
  with no account ready on the computer that is chosen, the way to add one stands before the folder.
- **A wrong tap takes no words.** The first prompt of a session and what is written about a commander stay on this device
  until Start or until they are saved, however the form was closed. The form says that they are from last time until something
  is written in it, with «Start over», which its toast undoes. In New session it never joins them to another session's: with
  those in the form, also those that a start of it went with, they wait for the next one, and a toast says so. No other form keeps
  what was typed in it, a secret least of all.
- **Words that were sent are not shown as unsent.** A page loaded again while a session starts forgets them, for they may be
  read already, and does not hear it if that start is refused. Those of a refused start come back into its form or, once that
  was left, into the next New session that opens empty, never into the one where another session is being written. When no
  answer comes the page waits 10 s more for the session. Its form says meanwhile, beside Start, to keep the page open: closed then,
  it loses the words. Still not there, it says only that («No answer about shop»), and a form that has the words later says so over
  them while half of them are in it. Start pressed again and refused changes nothing of that: the refusal stands above the foot,
  what is not known of the start before it over the words. Should the session of any start they went with come after all, a toast says
  that it started, and its words are kept no more, but for what the owner made of them since. A page loaded again meanwhile, or a
  form whose next start was on its way, says it over the words it shows, or opens the next form without them.
- **Pressed once, a start starts at most one session, and only that one is taken for it.** The page gives it an id, which the hub
  starts once however often the browser sends it, and which the session carries («A start sent twice», `docs/spec.md`). Another
  session of its name, the commander's or another start's, is never said to be it: with one on the map, what is said of a start nobody
  answered says that it is another. Start pressed again is another start: the form has said by then to look at the map first. With
  the same words it asks for the same job, and the first one's session is not called another. A start that never reached the hub,
  or whose refusal was lost on the way, starts nothing, and the page cannot tell it from one that is still to begin.
- **A form that was left takes its owner nowhere.** A session that started, a commander who was saved and an account that was
  added since are a toast, with «Open» where there is something to go to, and one that failed says why. What is open by then
  stays open.
- **A dialog that asks about what cannot be undone starts on «Cancel»**, any other on its yes. A key still held from the
  button that opened it presses neither.
- **A setting is a row** in a narrow panel: what it is at the left, what it is set to at the right edge.
- **What a session asks stands first in its own panel**, over its terminal: its decision cards as in the tray, then its
  folder, its account, its permission. Yes and no stand side by side, and what allows more than was asked comes third and
  quiet (`.answers`). While the hub is out of reach none of it can be answered, there or anywhere. In Lysica's conversation too her
  decision cards stand first, one at a time (rule 10), over the conversation and whichever of its parts is open. Under the canvas there is no room for both: her
  conversation scrolls as one while a card is there, with the card at its top, and a line that is being written to her stays in sight with its buttons.
  It is no longer for a long conversation, which scrolls by itself and stands at its end; a swipe on it goes on to what is around it, and to the line to her.
- **A session's page is a conversation**: what it was told at the right, what Claude answered at the left in the page's own letters, and between them what it did, in one row for the
  steps that came one after another («3 steps»), which a tap opens. A step that failed or was not allowed is said on the closed row too. At its end stands what it does now or waits for. The
  answers to what it asks stay over it; on a phone one that comes while the page is scrolled a little moves the conversation down and is in sight, and from further down «Show it» goes to it.
  - Its side says whose words they are, to a screen reader a name («Prompt», «Claude»); a time that the line before says already is not said again, and an error is its own words.
  - It says only what is known. Nobody is named as the sender of a prompt. A step reads as done once it ended; where several of one tool ran together, or one never said that it ended, it says that nothing tells
    which of them did, or which failed or was not allowed, and one that failed before the steps that stand there is told as that. A tool of an MCP server is «server: tool», never in Fleet's own words. Words that Fleet has only the beginning of say so. What cannot be seen in a prompt or a step is spelled out. Loading, a conversation that did not load (with «Try again»), an empty one and one whose words were not kept each say what is so.
  - Known limits, for it is made of Claude Code's hooks alone: Claude's words before the end of its turn, and what a step gave back, stand only in the terminal; of an older prompt it has the first
    2,000 characters and of an older answer the first 4,000; the newest 400 events are read, and what lies before them is not shown, which it says.
- **«Chat» and «Terminal» are two views of the same session**, and the prompt box is one for both. The page opens on the one the owner chose last, at first the chat; on the terminal where
  only that can answer what the session asks, also a question of Claude's with answers of its own to choose from, which comes as a permission. Once it is open only the owner changes it: a question for the terminal that comes later is said over the conversation, with «Open the terminal», which counts for this page alone (of a question of Claude's own that is its panel, over the page).
  That keys may be lost stays said in both, until the owner goes on typing in the terminal or leaves the page.
  A login's page and Lysica's own session's are the terminal, with no switch: her conversation stands beside the canvas (rule 10). The switch is quiet, for the colour belongs to an answer or a prompt.
- On a computer a session's page is as high as its panel, and the column at its side scrolls by itself, with one scroll bar. The conversation, or its
  terminal, takes the room that the keys and the prompt box leave, so both are in sight with it. While it asks something in a
  low window the terminal is no lower than 240 px, and the page scrolls: the question and its answers come first. **A session's browser is watched only when the owner asks** (W-2, ADR-040; `browser/`). Its chip on the session's page comes with its first page (a browser nobody opened asks no room; a profile's or a shared one is named while closed too), reads the site with a moving dot, and moves once as it opens: nothing else on the page changes then. A press shows the picture beside the chat or the terminal, in halves or with the larger share, and what Claude said last and the timeline give way until it closes; up to 900 px it takes their place, with «Chat | Browser», or «Terminal | Browser», over it, and «Chat», «Terminal» and «Open the terminal» bring back what they name. This device remembers whether it was left open, and opens it again only where a browser is open. The bar over the picture says the site, strong, and the rest of the address cut in its middle, the title, and how many tabs (the site and the buttons in one line, the title under them, and on a phone the address in a line of its own: the bar is as high in every state, down to a phone 320 px wide, so the picture never moves under a hand, and the site is cut last; where that switch stands over it, it is its close, and the view has none of its own); without a picture its place says why in words («shop has no page open now. Its browser starts when it next needs the web.»: it also closes by itself after an hour without use, which is no fault), with «Try again» only where that helps; while its computer is not connected the view waits, and the picture comes back by itself. A view out of sight (another tab, a closed pane) watches nothing, and a lost connection is taken up without a word. **«Take over» is one button, and «Hand back» the filled one in its place**: the bar turns coral and says who waits, with back, forward and again; the picture takes the pointer, and with the focus in it every key is the watched page's, `Esc` too (`F6` leaves it, as it leaves a terminal), so only the button, or closing the view or the page, hands it back; looking away does not (a code read in another app can be typed), and the picture goes on behind a hidden tab while they hold it. Under a finger a tap is a click and a drag scrolls, and a line under the picture types into the page. A phone draws a desktop page about a quarter of its size, so there the picture can be made larger in its place, up to four times, the bar and the keys staying where they are: two fingers spread and move it, «Zoom» in its corner does the same in one press, and «Fit» shows the whole page again; the larger picture comes up past its lower edge by the room that button takes there (its height and its 8 px from the corner), so that nothing of the page stays under it. One finger alone on the screen is the watched page's while the owner drives (a tap clicks what is under it at any size, a drag scrolls the page as far as the finger went; with another finger down anywhere it is neither, for a pinch that missed the picture must click nothing; what a finger began ends as a hold begins or ends under it), and moves the larger picture while they only look; at its own size a finger going up or down the picture scrolls Fleet's page. The hold ends by itself three minutes after the owner's last move: only its last 30 s are counted down, in the line that says who waits, the seconds first («In 25 s shop has it back, unless you go on.»): one line, whose end («unless you go on») gives way where the names are long; a pointer resting on it reads it whole, a finger cannot. On the map a session whose browser is open has a globe and one line («browsing example.com», «you hold its browser», «in shop's browser»), from mid-way the globe alone, and never a picture: the globe leads to it. Lysica's is one button on her page, there from her first page and off until pressed, which opens the same view over the page until the owner closes it (a dialog as any: Esc or Back closes it, and her page the next time; the page's keys wait meanwhile; a dialog opened from it takes its place).
- **A terminal opens at its end**, where Claude writes and asks, and stays there as more comes and as its window changes, until
  the owner scrolls away from it. «Fit to window» measures what is in sight, so on a phone it makes lines a phone's width.
  Where it leaves only a few lines, an offer of Claude Code's own whose top is out of sight is not told as a question: the session then looks at rest, and its terminal shows it.
  The keys under it stand in the order they are used: on a phone, from 360 px wide, what answers a question (Esc,
  Enter, ↑, ↓, 1, 2, 3) is in sight without scrolling the bar.
- **«Start again» and «Remove from list» take no press for a second after they came**, and «Remove from list» does not stand where
  Stop was: a session stopped with two presses stays stopped, and in the list.
- **A session that ended is quiet**: no keys, nothing to set, no prompt box unless words were left in it, which then stands there also where its terminal does not. What it said and did
  is there, with what can still be done with it, and its terminal only when something is left on that.
- The last answer has a card of its own beside the terminal; with the conversation only where that has no answer, or not what the session was told last, in what it could read. What a session was told last is two lines under it, and where they cut it a tap opens the rest. A last answer
  too long for its place is faded where it goes on.
- **The keys and the prompt box are one piece at the foot of a narrow panel**, whole and in sight as the page opens and until the
  timeline, which stands below them, is scrolled to: neither ever lies over the other. On a phone the last answer and the prompt box come first: the terminal's end is under
  them, a swipe away, once the answer is more than a line or two, and on a phone lower than 844 px always. On its side it has no room
  for both: they stand over the answer, which a swipe brings out. They never lie over what the session asks: where that fills the
  screen (a phone on its side, a long decision card, a website's long name) they come right after it. What they cover is blurred, so their words are never
  read over it. At every width the page fades under the bar.
- **What is chosen keeps its colour under the pointer**: a hover answers only on what can still be chosen.
- Where the keyboard is has one look, a line of 2 px in the accent, on whatever has no mark of its own.
- **A phone on its side keeps what is read and pressed clear of the camera and the corners** (`safe-area-inset`), in a panel and
  in a dialog too.
- What Claude said is set in the page's own letters; the terminal's are the terminal's.
- A folder in the list of folders is named whole; on a phone where it is stands under its name.

## What asks, and what Lysica says

- **The question is the loudest line of a card.** Who asks stands over it, small, with «Answer by 17:40» where it ends within
  two days; then why, what others wrote, how it is undone, and each answer with «Costs: …». A question of over 100 letters is
  read, not seen at a glance, and keeps the size of the words around it. A command, a file or a website's name is set as a
  terminal sets it, broken where the line is full and not sooner because of a dash; a plan, and what is said of a website beside
  the yes that stops the asking, are words and are set as words: in the tray, in a session's panel and in hers alike (`kit/asked.tsx`).
- **A website's name is never cut** (`.asked-site`): its end says whose site it is, and it has 253 letters at most. All of it stands over its
  answers from the first moment, and nothing is counted under it. Where there is no room for both, what it stands in scrolls past it as a whole: the panel, her
  question, the tray's list, also in the folded sheet (a low phone), whose count goes up with the line it stands beside.
- **Nobody approves half a command unawares.** A command, a file or a plan too long for its place is cut through the middle of a line, at every height of
  the window, and the words under it count the lines that are not whole in sight. It scrolls there, and read to its end they say
  how many are above; a tap on them opens all of it in its place, and its answers stand under its end (beside the canvas her conversation is narrower than a page: a command of 1,400 letters, opened, scrolls there as a whole on a laptop of 1366x600 too). Yes waits for none of this: a
  scroll asked of every long command is a tap on every one. The map and the list, where nothing is answered, show its first lines and «…».
  A window that grew may still say «1 more line» where the command would just fit without those words: it errs that way only.
  In a window at most 480 px high and 480 wide (two apps on one phone's screen) Lysica's question has her place too: beside her a
  line would hold two letters, and under her none of it would be in sight.
- **The folded sheet says all a yes needs**: what trusting a folder means stands there too, not only where the sheet opens.
- An answer that was not taken says so («Your answer did not go through»), with the hub's reason under it, wherever it was given: in
  the tray, on that card elsewhere, in a session's panel, to her folder in her conversation. One that the browser sends twice by itself counts once; a plugin's card and a suggestion have no mark, so there the second reply is told, which can be a refusal though the first counted. One whose reply was
  lost stands as given until the hub and the computer it was for are both back: no longer asked there, it counted, and nothing is
  said; still asked after 6 s more, it says so (a folder's yes after 7 s, for its computer takes no second one before; a move to another account after 20 s). A rule taken back and «Start again» are judged the same way, in words of their own, the second by whether the worker is still ended after 20 s, and a yes to a rule by whether one in those words stands: that it is offered no more is no sign of it. That its card left the page meanwhile is a sign of neither. No more than that one question stands as answered
  meanwhile: every other button works.
  Where the page cannot look for that, on a plugin's card and a connection to try again, it says no more than is known: «Your answer
  may not have arrived». A suggestion, and a question asked in a dialog, keep the reason, alone, where they stand. A login is no answer:
  one that did not open says that. Neither is «Read now» of a connection that asks for nothing: «It was not read», or that it may not have been.
- **Send sends.** While she works, Stop stands in the place of Send only when the line is empty and no voice message is being spoken or written down,
  and takes no press for a second after it came: the finger that is there meant Send. While the owner speaks, Send ends that and sends it.
- **What was taken says so**, also behind a question («Sent. Claude reads it once you have answered what it asks.»).
- **What comes never takes away what is being read.** Lysica's conversation opens at her newest answer, and at its end once the owner said something
  since. It follows what comes while the reader is at its end (within 80 px), or once they send something. An answer longer than the view is shown
  from its first line, also when the page opens at it. For who reads further up nothing moves: «New» over the foot of the conversation goes to her
  first answer of what came; where there is none, to the first line that came in above the view (a note, an error), else to the end. While the page is on its way to an answer of hers, it goes on there, and «New» tells what came after it. Nor does what
  comes in above, from while the hub was out of reach, move who reads on or stands at the end: what is a third down the view, at the end the last
  line, keeps its place. The arrow of «New» then points up, and it stays until they were there. Where the conversation is lower than that button (36 px at 320x568 while she drives every worker, 40 at 345x330), the button is cut at the conversation's head, and where a question leaves the conversation no height it is not there: it lies on nothing else, and never on the tabs (`.lys-reading`). Her earlier conversation is
  no news, however late it comes, also when it did not load at first: it moves only who stands at the end, to her newest answer, and who is on the way somewhere arrives there. A sticker or a picture that comes after its words moves nobody from
  the end, or from the first line of a long answer. What she said stays while the page is open, however much her workers do beside her: her newest
  1,000 events (a page just opened has 400). What she said while the hub was out of reach comes to its place once it is back, and the owner's message
  she took meanwhile stands there once; where it does not come, the page says that her earlier conversation did not load, with «Try again». After more
  than 400 events of hers in that time the conversation begins with the newest 400. What a restored backup of the hub's data no longer has goes from
  her page too.
- **Her state is said as it is known.** Out of usage: until when, in the owner's own time where Fleet
  has the hour, else in Claude Code's words with the zone it says it in, for that is her computer's; that no other account is
  free, where none is, or which one only has to log in, and no other account is ever promised. New session says the same of each used-up account, not that one has to log in.
  The hub out of reach: «Out of reach» in her conversation, and what needs the hub is off. She cannot wake: her conversation says
  why in full, once, and «Try now» is there only while an account with usage left is on a computer that is online.
- Who a commander is, is said to the owner in a few words, not in those written to her; one the owner made keeps their own. On a
  phone every choice is in sight at once. A dialog where a tap on a choice is all there is to do has no «Done»: its cross closes it.
- A failure's toast says what did not happen («She could not be woken»), with the reason under it. Where there is too little room
  the stickers give way, never the line to her and its buttons: on an upright phone up to 640 px high two lines of a longer message show, and up to 680 px a rule of the owner's («What Lysica does without asking») takes the place of the words under her switch. Only while the line leads to her terminal (a question there, or usage that is back) do those buttons go, on a screen up to 800 px high, for they take nothing then: why stands there under two lines of what was written. Why words are back in that line stands under it; on a short screen the conversation makes room for it, and a long one scrolls. In a window both low and narrow (two apps on one phone's screen) there may be none for it, and only its toast says it.
- What she was about to do when Claude Code asked is told as a question, never as done. A question of hers is told by what came of it: «Asked you on a card», «Ended till under a rule of yours», that it could not, or, where nobody knows (her tool failed or she was stopped, and the hub has said nothing), that it may not have; until that is known, «Went to ask you». Where it ended and the page has no word of the hub's (a question she had asked already, say), one that named an act reads «Asked you, or did it under a rule of yours». A time has no seconds, and its day when
  that is not today. On a phone the width is for her words: no portrait beside each of them.

## Work that a restart cut

A session whose turn or question a restart of its computer cut goes on by itself, once, or the owner is asked (ADR-035; when it does which:
`docs/spec.md`, «Work a restart cut»). The page says it once:

- **It goes on: a toast**, one for all the sessions of a computer that do so within a minute («3 sessions on laptop go on by themselves»).
- **The owner is asked: a decision card**, which Fleet makes and which stands under the session's name («… Should it go on?»). It is as any other
  (rule 2): in the tray, on the session's own page, over its terminal, and «Asks you: …» on the map. One about Lysica's own work stands
  first on her page and is answered there, as any card of hers. No toast repeats it.
- **It stays cut: a toast only where nothing else tells the owner**: the session came back without its conversation, or they could not be
  asked yet. Where it is left for any other reason (other work, a stop, its end or its task's, another session in Lysica's place), only its
  timeline says so, as it says each of the others.
- What has Lysica go on is «A note from Fleet» in her conversation. Her answer after it is to what the cut turn was on: was that outside
  events, it is neither spoken nor laid over the line to her (rule 10).

## Words other people or a model wrote

- A title, a message or a name from outside is plain text: never markup, and nothing in it becomes a link or a button. A
  calendar invitation's title has steered an assistant ([the study](https://arxiv.org/html/2508.12175v1)).
- A link of a plugin's card is the plugin's, over https, to a host its manifest allows (a calendar's may go anywhere,
  because video calls do, and so may one Lysica pins). The hub checks it, and it opens in a tab of its own.
- **A link whose address somebody else can choose says in sight what host it goes to**, for a phone has no tooltip: in the
  tray, in an opened card, in Claude's answers on a session's page, and in Lysica's replies, where it is left out only when the link's own words are that address
  (`kit/host.tsx`). A long host is cut at the left: its end says whose it is.
- **What a terminal shows is only text.** One address in it becomes a button, over the terminal of a login while Claude Code
  stands at its login screen: the page that login asks to open, over https and only on the three hosts where its documentation
  lets a sign-in begin (`session/link.ts`), with «Copy the link» for another device. A phone cannot press a terminal, and
  the address is broken over many rows there. It comes into sight by itself, and is kept and sent nowhere.
- What a model wrote about someone's words carries a violet mark and «Written by a model», in sight over a text and said
  to whoever hears the page beside an item. It stands apart from the words themselves
  ([Apple paused its news summaries after false alerts](https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts)).
- Lysica's own replies keep their bold, headings, line breaks, code, links (an address she wrote as it is, too), quotes, tables
  and lists with the numbers she gave them in her panel, never HTML, with pictures only from her studio and her art. On a
  narrow pane a table's row stands as its cells, each after its column's name.
  Claude's answers on a session's page are set by the same rules (`.rich`). **Chat elements** (`lysica/elements`): what is better seen than read she shows as a fenced block tagged `ui-<kind>`, plain lines the page reads into data and draws itself: a verdict, a callout, figures, meters, bars, steps, a checklist, facts, options side by side with the one she recommends, reasons for and against, a timeline, her workers, a diff, sources with how sure she is, money (a total only if she gave one: the page adds nothing up), and choices. The words stay data: nothing in a block becomes markup or loads an address, a link is http(s) and says its host, a state has its shape and its word and a bar its figures beside it, and a block with a line its kind does not take stays the code block it is, so nothing she wrote is lost. They are content, so never glass, and answer to their own width from 300 px. **A choice sends only what it shows**: at most six, each the owner's tap on words they can read (none begins with `!`, `/` or `#`, which Claude Code takes as a command, no word in one begins with `@`, which attaches a file there, and none holds a character nobody sees), sent as their message, through the button of everything that asks (rule 2). They are pressed only in the conversation, as the last block of her newest answer, where that answer is whole (not cut off) and holds no quote (in a list neither), no code block, no markup tag and no fence mark among its words (what she names in a code span is neither), while it answers words the owner sent or their answer to a card (by the hub's record), her conversation is read whole and she is idle with nothing on its way to her; under an older answer, one to a note of Fleet's or to what nobody is recorded to have sent, in a worker's answers and over her line where that stands alone they are plain lines. A block is an element only in a fence of backticks that begins its line, tagged `ui-<kind>` and nothing more, and fences pair as markdown pairs them (any tag opens one, and so do tildes): inside a sentence, a quote, a list, tildes or a longer fence it stays code, what she quotes from elsewhere in a code block or a quote, should it close her fence and begin a block of its own, offers nothing to press (inside an element of hers the page cannot tell it from her own words: her instructions keep its lines out of them), an element ends only at a fence where the line begins, and no choice holds a fence. Aloud she says of them only a verdict's headline and a callout's words.
- **A card's own buttons stand over what is in it** when it is opened («Summarise», «All seen»), for its list may be long.
- On a phone an account that is linked by scanning or by typing a code starts at the code: a phone cannot scan its own screen.
- What Lysica can do with a plugin is said in the first sentence of each tool, the rest of it in the tooltip.
- A plugin's card is drawn from its blocks, or by the plugin's own face. A face that throws is replaced by the card's
  blocks, until the card is read again; the rest of the page never notices
  ([Backstage: a boundary around each extension](https://backstage.io/docs/frontend-system/architecture/extensions)).
  In the same way a page or the canvas that cannot be drawn says so in its own place, with «Try again», and the others go on.

## While the hub is out of reach

Old state never passes for live. A connection silent for 15 s is checked, and has 5 s to answer. After 1.5 s without the
hub the canvas goes grey, the status line shows the time of the last word from it («as of 11:51 PM») in place of the green dot, and her conversation
says «Out of reach». A panel that covers the canvas says it in its own bar, with the time, beside the other notes it
shows there for the canvas; on a phone that note keeps its words, the others only their mark. Nothing turns or pulses:
what is shown is old. What needs the hub is disabled in the tray, in the permission a panel asks, on
the canvas's cards and in an opened one, and a plugin's own face is told so (`lost`): of its buttons only the links work.
A click that got no answer says «Fleet is out of reach: nothing came back.», never the browser's own words. **Of a message
whose answer was lost nothing is said that is not known**: the page sends it again until it has one, and it goes in only once
(«Fleet keeps trying. It goes in only once», with two lines of its words at most: it lies over a phone's page).
Words come back to their box only when they were refused, or when nobody can tell whether they arrived. Why, or that and where to look, is
said under the box for as long as it begins with them, of each by its words where they came back for more than one reason. They stand before what was written there since, which nothing takes away. That is one rule for a session's page and the line to
Lysica, also when that page is opened later, but why is not known after a reload. (The words of a start belong to no session yet, and have New session's own rule, above.) At her line a toast says it too as they come back, for a question of hers can
take that line's place in the same moment. What becomes of a message whose box is not on screen, as when the page opened anew on the map, a toast says and names the session; that it
went in is no news. **Keys that
may be lost** are said on the prompt box, the one place of a session's page that is in sight wherever a phone is scrolled, and the
terminal's end is brought into sight over it; none follow them until «Go on typing» or a tap on the terminal, so that no command
with a hole in it is run. The button is there from the start and rests for a moment once the hub is back.
Links and panels still open everywhere. A code that links a device is covered. The page reconnects by itself. A page opened while
the hub is away says «Can't reach the hub» and tries again every 3 s.

## Sizes

- **On a touch screen everything the owner presses offers 44 by 44 px, and with a mouse 24 by 24**, the least WCAG asks for ([target
  size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). One sheet says it for the whole page: `touch.css`, imported last of
  the page's own. Two things are not in it: the canvas, where everything is as large as the owner zooms («Near», above), and the buttons a plugin's
  own face draws, which its own sheet sizes. What is drawn may be smaller; the area around it takes the press, and never a neighbour's (so the line her conversation is dragged by, under the canvas, takes a finger in 44 px, the rest of them over it: the canvas's last strip, which the first steps keep free, and, with no folded tray there, at most 9 px of the foot of what the map shows right at its end; where her line stands alone that is 43, up to the folded tray's answers, and 32 in a low window, where the canvas's own buttons stand closer; right under the bar, where it is the page, it has its own 20, and the bar's button leads back as well. Twice it has less than this rule, because more would be a neighbour's: beside the canvas it is 20 px wide for a finger too, between the canvas's buttons and her tabs, as high as her conversation; and a mouse has the line itself under the canvas, 20 px high and 16 where her line stands alone, across the window, so that the week's line right over it still says its figures in words). A plain link
  inside words (in a table, a hint, fine print, what a model wrote, Lysica's notes) is one box, because the middle of one broken across two lines is
  the words between its halves: it goes to the next line whole, or, longer than a line, fills one, so a narrow bubble's line can end early. No
  punctuation follows a link that ends a sentence of ours, for it would go to the next line alone. `mission.spec.ts` measures every button, link and
  field over the canvas, in the panels, in a session and in the New session form, on three phones, two tablets and a desktop; `links.spec.ts` checks
  that a link in her thread and in the New session form's hint is one box with no mark of ours after it.
- **On a touch screen the letters in a field are 16 px**, in every field, because Safari zooms into one with smaller
  letters and stays there.

## Contrast and cut text

- Text has 4.5:1 against what it lies on, placeholders too
  ([WCAG: contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)). What is disabled is exempt, and a
  plugin's own face answers for itself. The colours are the variables of `kit/tokens.css` and, on
  glass, those of `glass.css`.
- **A field is told by its fill, its label and its placeholder, not by a line around it**, as on Apple's systems. That is less than
  the 3:1 WCAG asks of an edge ([non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)); the
  owner chose it (2026-12-22). Who asks their device for more contrast gets the edge back, on every box.
- What has the focus shows a ring, also the words the keyboard has just opened, and scrolls clear of what stays in place over it.
- **What a yes allows is never cut unsaid**: an approval shows the command with its lines as they are, what cannot be seen in it
  made visible, and its answers come after it. One of over 4,000 characters says how many are missing. Where its place has no
  room for all of a command, a file or a plan, the words scroll by themselves, «3 more lines» stands under them, and **the answers never leave the
  screen**: in the folded sheet, in a session's own panel as it opens, and in hers. In the opened tray, which is a list and
  scrolls, a long one says the same. In a window lower than any phone held upright the panel scrolls to the answers too: a swipe on
  the words goes on to them once these are read to their end.
- **A question of Claude's own is never answered with a yes or a no.** It comes as a permission, but its options are answers that Claude wrote. Its panel, its card in the tray and hers say «asks you to
  choose», show the question with its answers as words, and have two buttons: «Open the terminal», where it is answered, and «Dismiss the question», which sends Esc and chooses nothing; a line over them says both (the folded sheet on a phone leaves such lines out, as of any card). On the map and in the list its session «asks you to choose». In the conversation one that was dismissed is said to be that, not «not allowed».
- **«Approve and stop asking» of a website is never offered without what it allows.** What that yes allows, or that Fleet cannot read
  it, stands by itself between the name and the answers, behind a shield that no words of a question can hold: it does not scroll by itself, and is no part of what is cut and counted (`.asked-lasting`). In hers all
  three answers are in sight with it, and with the whole name, on an upright phone of 320x568 too, also while she drives every worker, with
  names of up to 107 letters; with one of 250, as long as they come, the last button may need a swipe. On a phone on its side, or while a line is being written to her, her question scrolls as a whole: at its end, over that button, the first line of what it allows or the name may have gone up out of
  sight (seen at 568x320 with 84 letters).
- **Of a command, a file or a plan nothing on the page says what that same button allows from then on**: the session's terminal does. The
  node tells the page the words of the option it presses only of a website (`docs/spec.md`, `always`), and to a plan they can be «use auto
  mode», «auto-accept edits» or others, so the button does not guess.
- **Every page holds in letters 15% wider than Segoe UI, Arial or Roboto**, as a Linux desktop's or somebody's own font has them, and local CI draws
  in such a font (`docs/standards/local-ci.md`). A row goes on in a second line, or its least important word gives way whole: the count beside a
  computer's name before a letter of the name, and on a short phone, while Lysica asks, what stands under her switch, for her question and its answers
  come first; on one no higher than 680 px the switch too («Stop driving», at the panel's head while it is on, stays), and where what is said there
  takes a line of its own, the tabs. Beside a yes that stops the asking the line to her gives way on any phone, and on one no higher than 800 px her picture, her name
  and how she is: the panel's title and the question say those. Her buttons stay, for the question may send to her terminal.
- On a card a list shows whole items only, and «and N more» for the rest.
- A name somebody made up wraps in a panel, and in a dialog, whose cross stays in it. On a card, where it has no room, it is cut with «…» and read whole in its
  tooltip and opened. A menu (a `select`) is the one control that cuts its own line, being drawn by the browser: it is
  never wider than its place, and its list shows each name whole.
- A toast stands where nothing is pressed: at the left of the foot, and up to 1000 px under the top bar, and under the notes there. One that says what
  went wrong stays 12 s, the others 5, and any of them as long as it takes to read (60 ms a letter, 30 s at most). Of one that says what went wrong, or leads to what the owner waited for («Open»), that is time the page is looked at, and begins anew as they come back to it: what was said behind their back is there to be read. Any other runs out unseen too: what was so for a moment, or could be undone for one, does not stand there again when it is over. At most four stand. On a phone it covers «Show everything» for that long.

## Glass

The page wears Apple's Liquid Glass and stays Fleet: its night, its coral, Lysica's indigo and her moon are as they were.
The material is `glass.css` and nothing else. Apple's rules (its Human Interface Guidelines as of December 2026:
[materials](https://developer.apple.com/design/human-interface-guidelines/materials),
[colour](https://developer.apple.com/design/human-interface-guidelines/color),
[adopting it](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass)), and what each means here:

- **Glass is for what floats over the page and works it, never for content.** The bars, the notes beside them, the conversation
  with Lysica, the tray, a panel, a dialog, a toast and the first steps are glass. The zones and cards of the
  canvas, and the cards, rows and fields in a panel, are solid or a plain fill.
- **Glass never lies on glass.** A menu or a list of folders that opens out of it is a near solid sheet, and so is a note in
  a panel's bar or an opened tray's head. One thing in a panel is glass because words scroll under it: a session's keys and prompt box, with what it says under it, at the foot of a narrow one.
- **The larger, the less see-through.** Two weights: thin for a small bar, thick for what holds much to read. On a phone a
  panel is the whole screen, with nothing behind it to see: it is solid.
- **What is behind is blurred and dimmed**, so the contrast above holds over the brightest thing Fleet draws, Lysica's hair
  (`glass.spec.ts` measures it). iOS 27 went the same way: more diffusion, a dark line around the glass and a brighter
  light on it ([what changed](https://macdailynews.com/2026/06/12/apples-liquid-glass-fixes-in-ios-27-go-beyond-a-simple-slider/)).
- **A tint says whose it is, and a filled colour what to press.** Indigo is Lysica's, amber needs the owner, coral is the one
  main action. All other glass is the colour of the night.
- **Round, and round inside round.** What is pressed is a capsule; a card in the tray, or a button in a bar, has the corner of
  what holds it less the gap between them.
- **No line under a bar**: what scrolls fades out within the padding.
- **At the rim of a small bar what is behind it bends** (`kit/lens.ts`), which is what makes glass look liquid. Only Chromium
  can: Safari accepts such a filter and then draws no glass
  ([a ladder of fallbacks](https://dev.to/dimonb19a/liquid-glass-needs-a-ladder-394j)), so other browsers, an iPhone's among
  them, get the blur and the bright edge without the bend.
- **Who asks their device for less transparency or more contrast gets solid ground**, and so does a browser without blur.
  Safari, and Firefox unless it is switched on there, do not tell a page about the first
  ([support](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-transparency#browser_compatibility)): on
  an iPhone it is «Increase Contrast» that makes Fleet solid.

## Surfaces and spacing

Measured on Apple's own dark pictures in its Human Interface Guidelines
([alerts](https://developer.apple.com/design/human-interface-guidelines/alerts),
[sheets](https://developer.apple.com/design/human-interface-guidelines/sheets),
[toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars),
[lists](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)). The numbers are `kit/tokens.css` and
the controls `kit/controls.css`; no other sheet, a plugin's included, draws a line, a corner or a scroll bar of its own
(the gate `G-STYLE`).

- **One line per surface: the hairline on the edge of the glass.** A group, a card, a button, a field or what is selected has
  none: it is a shade lighter than what it lies on. A line parts two rows of one group. Dashes mean an empty place or
  something not known, and a zone has a faint line in the colour of its state.
- **What a panel holds stands in groups**, never bare on the glass.
- **16 px at the sides, the same on both**, in a panel and in a group; 12 px between groups; 16 px from the window's edge to
  what floats. A title begins where what is under it does.
- **Four corners:** 6 for a label, 12 for a field, 18 for a group, 28 for a panel; what is pressed is a capsule.
- **A scroll bar is thin, has no track and wakes under the pointer.** It has its place from the start, and the
  same is left free on the other side. A touch screen draws its own, and so does Firefox: where
  such a bar takes room, the right side is wider by its width.
- What closes a panel or a dialog is a disc at its upper right. What is on or off is a switch; a box is for agreeing.

## Motion and effects

- **On the canvas one thing moves by itself: the arc of «working».** It is small and turns in place. Lines between zones are still: travelling motion
  is the most distracting kind ([Bartram et al. 2003](https://www.interruptions.net/literature/Bartram-IJHCS03.pdf)), and work asks nothing of the
  owner. What needs them is told by shape, colour and the tray, never by movement. The one line that moves is the tie of a session that changed
  accounts, which draws itself once in 300 ms ([Heer and Robertson 2007](https://homes.cs.washington.edu/~jheer/files/2007-AnimatedTrans-InfoVis.pdf):
  on charts, a change that is animated is perceived better). Over the canvas, the mark in the top bar turns slowly; in her conversation her state's dot beats until
  Lysica answers (over her line alone a mark turns beside what the owner sent, until she has taken it), and the talk button has a ring while it listens.
- **No blur on the canvas's cards**, which are content («Glass»). They are solid. With 400 cards a `backdrop-filter` on each took the median frame from
  17 ms to 21 ms (our own measurement, in a headless browser); React Flow warns about shadows, gradients and animations
  too ([performance](https://reactflow.dev/learn/advanced-use/performance)).
- UI transitions run 150–300 ms, and the camera about as long; nothing that reports feedback takes longer than about half
  a second. Not every state change animates.
  ([Primer: motion](https://primer.style/accessibility/design-guidance/motion-and-animation),
  [web.dev: animation and motion](https://web.dev/learn/accessibility/motion))
- Sparks mark a completed action (session started, account ready, accounts switched, secret saved, Lysica woken or done).
- Ambient effects (aurora, particle field) are slow, faint and behind everything. Looping animation never moves the box of
  a clickable element.
- `prefers-reduced-motion: reduce` stops it, with the exception in the next point: the arc stands still, the camera
  jumps, the particle field draws one still frame, sparks are skipped, CSS animations and transitions are cut to nothing.
  The particle loop also stops while the tab is hidden.
  ([Smashing: accessible UI animations](https://smashingmagazine.com/2023/11/creating-accessible-ui-animations))
- In Lysica's panel her avatar breathes, blinks and moves its mouth with her voice level; runes orbit while she works, the halo turns teal while she
  listens. Under reduced motion she does not breathe, nothing around her moves, and her moving pictures show their still twins. She does not blink or
  sway either, and the runes stand apart in places of their own; only her mouth follows her voice, because that says who is speaking. Her conversation
  jumps to its end and does not glide.
- The particle field is one canvas and one `requestAnimationFrame` loop, at most 110 dots, device pixel
  ratio capped at 2. This budget is our own choice; the search found no authoritative guidance on it.

## Not covered by the research

- No study was found that shows a canvas beating a list for watching over agents; the products that do it lead with lists
  grouped by state ([Claude Code](https://code.claude.com/docs/en/agent-view.md),
  [Linear](https://linear.app/developers/agent-interaction.md),
  [GitHub](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents)).
  The canvas is a choice, not a finding; the tray and the list are there in case it is wrong.
- Bartram's study measured noticing a signal during another task. Applying it to a canvas opened on purpose is our
  inference.
- NN/g asks for labels that are always visible. The top bar's icons show theirs only under the pointer on a wide screen,
  to leave the room to the canvas.
- That Safari zooms into a field with small letters is known from search excerpts, and not tested here: the browser tests
  run in Chromium. They check the size of the letters, not what Safari does. Nor how far a finger may move on a real phone and still tap: where its browser gives up the tap before 16 px, the line between the canvas and the conversation neither taps nor drags in between, and where one still clicks from further, that click is a drag's and is taken. A finger that slips from the line onto a control that is off (the talk button with no key) brings no click in Chromium, and the line does nothing.
- No source addressed a "needs attention" queue as a named pattern, form defaults specifically, or where a commander
  agent's line should sit beside a fleet (rule 10). Rules 2 and 5 extend the nearest evidence; they are judgment calls and
  should be revisited against real use.
