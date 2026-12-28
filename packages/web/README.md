# @fleet/web

The page the owner drives everything from (ADR-017): a canvas over the whole screen with Lysica in its middle and, around
her, the computers with their sessions, the cards of the owner's life, her board and the machine itself. Over it stay what
waits for the owner, the fleet's state in counts, the line to talk to her, and the camera. All else is a panel over the
canvas: live terminals, the list, accounts, plugins, the vault, the audit log, and the conversation with Lysica, the
commander the owner talks to by text or voice, with her living avatar, her studio and her stickers (ADR-005). React, React
Flow and xterm.js, bundled with esbuild into `dist/`, which the hub serves. Level 3
([`architecture.md`](../../docs/standards/architecture.md)): it imports `@fleet/protocol` (the browser bundle takes
`@fleet/protocol/browser` at run time and types with `import type`), the types of `@fleet/plugin-kit/web`, and the `./web`
half of each plugin that draws its own card.

## Interface
- `@fleet/web` (`src/index.ts`, Node only): `webDistDir`, the built UI's folder, so the hub can serve it.
- The built bundle (`npm run build:web` → `dist/index.html`, `dist/app.js`, `dist/app.css`, and `dist/<look>/`, one folder per built-in persona's
  look: `dist/lysica/` from `assets/lysica/`, `dist/aurora/` from `assets/aurora/`, built by `scripts/looks/`), entered at `src/main.tsx`. `dist/app.css` is what `src/styles.css` imports,
  in its order (the libraries' stylesheets, the page's own, each view's, the glass (`glass.css`), then `touch.css`, which sizes everything
  that is pressed), then those the plugins' own halves import. The bundle talks to the hub only through `/api/*` and `/ws` (`docs/spec.md`).
- Its addresses (`kit/route.ts`): `#/` is the canvas, and every panel has one of its own, so Back closes it, and closing it
  (`closePanel`) goes back rather than on. Every move to a page goes through `navigate` and every link to one is a
  `PageLink`, never a plain `#/` link (`kit/route.test.ts` reads the source for one): a step back on its way lands first,
  and what came meanwhile waits for it rather than being undone. A page put in the place of the one that asks
  (`navigate(path, instead)`, `instead` that page's own address: a connection's card in its form's place) is that page's
  own doing: not on show by its turn (closed, left, or put in another's place already), nothing happens; while a dialog
  stands over it, it waits for the dialog to close; of those asked meanwhile, the last comes. The page is known by its
  address: one closed and opened again there before the turn comes is the one replaced (`kit/route-replace.test.ts`).
  `/oauth` is where a provider sends the owner back after a login: the page takes the code out of the address before it
  draws anything (`plugins/login.ts`).
- The app install surface: `dist/manifest.webmanifest` (from `src/manifest.webmanifest`), `dist/icons/` (from
  `assets/icons/`: the `Logo` planet and moons drawn in `icon.svg`, rendered to 192, 512 and 180 px PNGs by
  `npm --workspace @fleet/web run icons`, which records the SVG's hash in `rendered-from.sha256`) and `dist/sw.js`
  (from `src/sw.js`, stamped with a hash of `app.js` so each build installs a fresh worker), registered by `main.tsx`.
  `dist/index.html` names its bundle by content (`/app.js?v=<hash>`, `/app.css?v=<hash>`). The build's id, its code
  by content, is written into `app.js` itself (the page knows it as `PAGE_BUILD`, `data/build.ts`, and shows it as
  `<html data-build>`) and into `dist/build.json` for the hub.
- `webBuildId(dir?)` (Node, `src/index.ts`): the id in `dist/build.json`, or null; the hub sends it to pages as `hub.web`.

## Boundary
Runs in the browser with the owner's cookie and nothing else: no token, no node, no PTY. Everything it shows comes from
the hub's `FleetState`, the plugins' cards (`PluginState`) and terminal frames; everything it does is a REST call or a
key typed into a terminal. The hub audits the calls that change something, but for what the page only remembers there
(`data/saved.ts`, the owner's time zone). A card's words may be anyone's: they are drawn as plain text, never as markup, and
its links open in a tab of their own and say the host they go to (`kit/host.tsx`). A plugin's face is told when the hub is
out of reach (`lost`), and then of its buttons only the links work. One that throws is replaced by the card's blocks, and
a page or the canvas that throws by a word about it (`kit/safe.tsx`): the rest of the page goes on.

## Ports
`data/` is the port to the hub: `api.ts` (REST, cookie auth, 401 handling), `ws.ts` (the one WebSocket: fleet state, the
plugins' cards, the hub's decision cards, the owner's standing rules (each gone with a hub that greets without it), whether the hub has said all that waits (`greeted`: on a new page the first two, or 3 s; each time the page is seen again, its answer to what it was asked since, for which a connection that says nothing more has 5 s from the first time it did not answer; `returns` counts those times, and `glanced` says that the last was within a minute), terminal streams, reconnect and re-attach; at once when a new release of the hub takes over, 1012; one that
has gone quiet is checked, one that does not open in 4 s is given up for a new one, which has twice as long, and so on up to 16 s, and at once when the page is looked at again; while the hub is away `asOf` says when the
state was last true; `type` takes the keys of a terminal and says whether they went: once some may not have arrived, `keysLost` names their session, and none follow before `goOn`),
`views.ts` (the browsers the page watches, W-2: `views`, made by `ws.ts` over that socket; who watches a session is counted, so the hub hears `view.attach` of the first and `view.detach` of the last, and again on each new socket; of the pictures the newest of a session wins and one nobody here watches is dropped; the owner's hand goes back as `view.input`, the hold over `POST /api/sessions/:id/browser/hold`),
`sent.ts` (a message to a session: it has a mark, by which it goes in once, and is sent until it has an answer, kept in this browser meanwhile and taken up by the next page as it starts (`takeUp`); back in its box only when it was refused or nobody can tell,
which is said under it for as long as they stand there (`Returned` in `store.ts`, drawn by the kit's `WhyBack`) or, where nobody draws that box, in a toast;
`docs/spec.md`, «A message sent twice»), `answer.ts` (the answer to what is asked, given once by a mark of its own however often the browser sends it (`give`), and whether it counted when no answer came back: what the hub and the session's
computer say is still asked, `stillAsked`, once that computer is there, whatever is drawn meanwhile; `notCounted` says so wherever it was given, `notAnswered` names it where the page cannot look), `lysica.ts` (her routes, her
speech as audio bytes, the art manifest), `plugins.ts` (connecting, changing and removing a plugin's accounts, logins, a
card's buttons), `connections.ts` (the owner's accounts as one list, and those in a browser added, changed and removed; E-5), `vault.ts` (the vault and browser profiles: names and notes, one value at a time, on a deliberate Reveal;
ADR-010), `saved.ts` (what the page keeps on the hub for every device, the places of the zones among it; ADR-016), `measure.ts` (how long this page was looked at, and the week's numbers; H-12), `resources.ts` (what each
session and computer takes, asked once every 10 s for the whole page, while it is looked at; O-12),
`store.ts` (UI-only state, and the one draft of each prompt box and of what a form keeps), `persona.ts` (who commands, from the hub), `name.ts`
(the name she goes by: `named` for Fleet's own sentences, `sessionName` and `isHerSession` for her session, which keeps the
name Lysica) and `build.ts` (which build this page is, whether the hub serves another, and Reload). Views never
call `fetch` or open a socket. The browser's microphone and Web Audio are
Lysica's own ports (`lysica/voice.ts`).

## Domain
The six states everything is in, each with its own shape (`kit/tone.tsx`), what a session needs the owner for
(`kit/attention.ts`: nothing, while its computer is offline; a decision card it waits on, `askedBy`, and why the answer has not reached it, `answerWaits`), a session's domain in words (`kit/domains.tsx`, ADR-021: by the
name in the owner's file once there are domains, «No domain» for the built-in one, the id of one the page does not know,
and nothing without domains), what a session or a computer takes in words (`kit/takes.tsx`), which of the plugins' items wait and the one button that mends a connection (`kit/plugins.ts`), events
in plain words (`kit/events.ts`, releases, updates and every event of a decision card and of a standing rule included), all that waits for the owner as decision cards
(`decisions/decide.ts`), what is on the canvas (`mission/scene.ts`: zones of cards, each with its state, and which session is tied to which account), how much of an account
is used, never by a figure that is over (`kit/usage.ts`: its card, the accounts page and New session), which session just moved to another account (`mission/moves.ts`, H-14), and where it all stands
(`mission/layout.ts`, in three shapes: wide, tall, and low for a phone on its side. Until the owner looks elsewhere or
presses «Show everything» a card keeps its slot and a zone its largest size, so a session that starts or ends moves
something else only when its zone outgrows that size; then the holes of what ended are closed), what Fleet runs and the «Release» button with its
rollout (`computers/Computers.tsx`, ADR-006), Lysica's conversation built from her session's hook events, and from the hub's record of what came of a question of hers, a card or an act under a standing rule (`lysica/asked.ts`; who sent a prompt by the hub's record, `sentBy`, never by its
words: the owner's bubble only for `human` (or an older hub's event without `sentBy` and without `[Fleet] `), a note of Fleet's for `system`,
hers for `supervisor`, nobody's for any other; a message waits as «sending…» until her session took those words after it was sent (after the newest event the page had then, of any session, so also while her history loads; or, where the hub's log went back since, after the last event both have), alone or with others sent while she was busy, one per line, whoever is recorded (a note of Fleet's takes none: a message whose words stand as whole lines of one is shown «She read this inside a note of Fleet's, not as yours», with «Send as yours», which sends it again in its place, and no later prompt is made of it: the hub took its words with the note; any other send is an entry of its own, the same words too, and one that fails takes back only itself; one refused with nothing typed shows in her conversation as not sent, and why, also once the page that sent it is gone, and on her page that sent it only in its toast: the hub's record that its 409 names, `refusedEvent`, is left out there, no other), read as the hub reads who sent them: `promptMadeOf` of `@fleet/protocol/browser`, a long paste's marks and what prints as nothing aside, the longest first, each once), which reply nobody asked for (`unasked`: to Fleet's note that outside events wait, so it is not said aloud), and her code-picked
mood and stickers (`lysica/chat.ts`, `lysica/mood.ts`), the still twin each moving picture shows under reduced motion
(`lysica/still.ts`), that the owner is writing or speaking to her, which the hub is told (`lysica/writing.ts`, E-12), and the design rules in [`UX.md`](UX.md).

## Inside
Each folder is a component behind its `index.ts`, and they depend in one direction: `data` ← `kit` ← `browser` ← `lysica`, `decisions`,
`plugins`, `accounts`, `computers`, `audit`, `vault`, `new-session` and `measure` ← `session`, `list` (which session is hers is `data`'s
`isHerSession`, that `lysica` calls `isLysica`) ← `mission` ← `app` ← `main.tsx`.
- `kit`: the shared pieces (every measure and control of the look, `tokens.css` and `controls.css`; format, events, attention, the six states and their badge, the plugins' rules, the host of a
  link, the boundary round what may fail to draw, when what asks takes no tap (a button that came, changed or
  moved: `moved.ts`, worn by `AnswerButton`) and what keeps its place in a list, the question a panel asks
  (`question.ts`) and what a yes to it allows, cut where all can see it is (`asked.tsx`), routing, icons, widgets (`AnswerButton`, `TrustButton`: the yes to a folder, given once, `PageLink` for a link to a page of Fleet, a dialog, and how a dialog or a panel holds the keyboard), what a key is meant for (`keys.ts`: written in a field, for a field the focus is off, or a shortcut), why words are back in a prompt box (`WhyBack`, for a session's box and the line to Lysica), particles, the bend at the rim of a small bar of glass (`lens.ts`), which account can take a session on, until when one is used up, whether it has usage again (by its figures and by what its other sessions were told) and what helps where none can (`usage.ts`, the rule of the hub's own pick), the vault's
  name and spawn rules, the browsers that keep logins (`browsers.ts`: the owner's accounts in one, the session that has it, and its switch, for
  the Vault and the Plugins page), a session's domain, `DomainTag`, which its card, its row and its panel show beside its account, and
  `sessionAbout`, what the pointer shows over its card or its row, and a session's own git worktree: the one Remove both
  buttons call, what it says became of the copy, and the line that stays (`worktree.ts`, N-7), with the command to remove one by hand and its button (`CopyCommand`), and what a session or a computer takes (`takes.tsx`, O-12)).
- `browser`: a session's browser, watched and taken over (W-2, ADR-040). `words.ts` (the address as a site and the rest, the one state of the view, the map's line, the chip) and `input.ts` (a pointer as a share of the page, the keys, a finger's tap and drag, one move per drawing), both pure ← `useView.ts` (it watches only while its view is in sight and the tab in front) ← `BrowserView.tsx` (the picture on a canvas, the newest only, with its bar; «Take over» and «Hand back») ← `Pane.tsx` (the chip on a session's page, whether the view is open there, which this device remembers, whether it stands in the place of the chat or the terminal (`Pane.over`, on a narrow page), the way from the map's mark, and Lysica's in two parts: `HerBrowserButton`, which asks no room of her page, and `HerBrowserView`, the dialog it opens, which her page draws apart from the tab the button is behind). Its sheet is `browser.css`.
- `mission`: the canvas. `scene.ts` and `layout.ts` (pure), and `moves.ts` ← `cards.tsx` (one card, drawn both as a name with its
  state and whole; the stylesheet shows the one for the distance), `Ties.tsx` (the line between a session and its account, for a look or a move) and `takes.tsx` (what a computer's sessions take, on its zone's head) ← `Canvas.tsx` (React Flow, `@xyflow/react`, and the
  camera) ← `Mission.tsx`, which lays the tray, the counts and the camera's buttons (`Status.tsx`) and the first steps
  (`Setup.tsx`) over it, keeps the canvas clear of a phone's sheet and tells the shell what the question in that sheet lacks for its answers, so that the conversation under it gives way to that one (`sheet.ts`; `app/split.ts`, `capped`), and takes a task's card to its question in the
  tray (`ask.ts`). On small screens: `packages/e2e/tests/mission-room.spec.ts`.
- `measure`: when a page is looked at, told to the hub, and the week's line at the canvas's foot (H-12; [README](src/measure/README.md)).
- `app`: `App.tsx` (the cookie, the keys, and which panel an address opens), `Panel.tsx` (its bar holds the notes the canvas
  can no longer show: a new build, Lysica's switch, the hub out of reach), `TopBar.tsx`. The canvas stays mounted under
  every panel.
- `plugins`: a card's inside, on the canvas or opened (`Body.tsx`: the face `registry.ts` names for its plugin, else the common
  `Blocks.tsx`), the form that connects an account, drawn from the fields the plugin declares, and the owner's accounts by domain, a
  plugin's and those used in a browser (`place.ts`, pure: where each is shown and how one in a browser stands; E-5).
- `decisions`: the tray. `decide.ts` (pure) builds its cards, the hub's decision cards first (H-9, `StoreState.cards` from the `cards` and `card`
  messages), and `Decisions.tsx` sends their answers (a decision card's to the owner-only `POST /api/cards/:id/answer`; the rule offered after one, H-10, last and counted by nothing, to `POST /api/cards/:id/rule` with the words it shows); `AskedHere` draws the ones a session asked for that session's own panel, Lysica's page for hers, one at a time and also while she sleeps, which covers the tray, and the rule that an answer given there offers, until the panel is closed (which of hers stands in her conversation `App.tsx` decides once, with `useHerAsked`, for her conversation and the canvas's tray in the same drawing: `HerAsked`); a plugin's buttons are
  handed to it, so it knows nothing of `plugins`.
- `lysica`: her conversation (`LysicaView.tsx`, which `app/Chat.tsx` keeps beside the canvas on every page, at a width or height the owner drags: `app/split.ts`) and her face on the canvas, with one voice and one microphone (`talk.ts`). What
  the page has of her conversation (`her.ts` `History`) is kept beside the store's `events`, which are every session's newest 500 and begin anew with each connection. Her
  status line (`her.ts` `herStatus`, under her face and in her conversation) counts a decision card of hers as the map
  counts a worker's. Who she is (V-10) is chosen in `Personas.tsx`, over `data/persona.ts`: the first step that asks, and the
  dialog that chooses, makes or changes a persona. How the owner wants workers managed (`Workers.tsx`, ADR-038) is folded there too, with how many proposals wait on its line and on her tab. What she does without asking (`Rules.tsx`, H-10) is folded under her switch, each rule with
  the button that takes it back; one whose reply was lost says so only where the rule still stands. `elements/` is the library of chat elements: `parse.ts` (pure) reads a fenced block of a reply tagged `ui-<kind>` into typed data, or leaves it the code block it is, `View.tsx` draws that data (`ElementView`; a choice sends exactly its words through `AnswerButton`, and is no button without `onSay`), `elements.css` is their look; `chat.ts` makes a block of each that stands on lines of its own (`blocks`), plain lines for her answer over her line (`plainText`), says which answer's choices can be pressed (`answerable`: the newest, to the owner's own words) and where in it (`offers`: its last block, in a reply that quotes nothing) and says aloud only a verdict and a callout (`speechText`). A new kind is a line in `parse.ts`'s table, a case in `View.tsx` and a line in what her MCP server teaches her (`packages/mcp/src/showing.ts`). `sight.ts` keeps the line that is written in, or listens, or another field of her conversation that is written in (behind her own tab too), in sight as what she asks over it changes (`AskedHere` tells what stands there, and of each answer the owner gives there), keeps the conversation where it is for who reads on under that, wherever the browser cuts a conversation that got shorter, or shows the next question from its beginning.
- `session` shows a worker as a conversation (`Chat.tsx`), built from its hook events by `turns.ts` (pure: prompts, runs of steps, answers; a tool's end names no call, so it never guesses which one
  ended or failed; `reused` keeps a turn that did not change the same object, so that it is not drawn again), with what `lysica` shares through its door: `Rich`, the history of a session's events (`useHistory`) and where a conversation stands while it is read (`useReading`). `ViewSwitch.tsx` is the page's one switch (chat, terminal, and the browser where there is room for one of them) and decides once, as the page opens, whether
  that or the terminal is shown; the owner's last choice is kept in the browser (`fleet.session.view`). It has no words of Claude's before a turn ends and no result of a step, and of older long words the beginning ([`UX.md`](UX.md)).
- `session` also owns the xterm.js terminal (`Terminal.tsx`; `follow.ts` keeps it at its end), which the keyboard enters with Enter and leaves with F6, and what a
  session asks above it (`Asks.tsx`), the first task it never had, to be put in its prompt box (`FirstPrompt.tsx`), what Claude said last beside it (`LastAnswer.tsx`), what is left to do once it ended, to start a worker again and to take it off the list (`Ended.tsx`), whether its prompt box has a use
  (`box.ts`: not once it ended, unless words stand in it or are on their way), the page a login asks to open
  (`link.ts` reads it from the terminal, `LoginLink.tsx` offers it), the end of a login (`login.ts`), and under it the keys for a hand
  without a keyboard (`KeyBar.tsx`) and the prompt box (`Composer.tsx`), on which stands what became of keys that may be lost
  (`KeysLost.tsx`). `list` is the canvas as rows, with the finished sessions and the
  running tasks (`Tasks.tsx`; RFC 002 A-4).

## Verification
`npm --workspace @fleet/web test`: the pure rules (`kit/kit.test.ts`: no event the hub's code logs for a decision card or a standing rule shows as its raw name, `kit/plugins.test.ts`, `kit/vault.test.ts`, `kit/format.test.ts`, `kit/keys.test.ts`,
`kit/worktree.test.ts`: a Remove that always says what became of a session's own worktree, in a toast that stays long enough and a line that says all of it with the command to copy, and a New session that never means the shared folder instead,
`accounts/accounts.test.ts`: a new account's name, and no figure of usage that is over, `lysica/lysica.test.ts`, `lysica/voice.test.ts`: the microphone is never left open, `decisions/decide.test.ts` (the hub's decision cards first, the other kinds as before), `decisions/compact.test.ts` (why a card is asked: two lines on a phone's closed sheet, opened by a tap that answers nothing, whole where one line alone would hide and while the card's words would scroll with it cut), `decisions/rule.test.ts` and `lysica/rules.test.ts` (a rule offered, granted by its words, listed and taken back), `plugins/plugins.test.ts`: a connection's
form, an opened card whose list moves or changes, and what an answer to a card that failed says; `plugins/accounts.test.ts` and `vault/profiles.test.ts`: the owner's accounts, and what is asked and said when a browser with some in it is opened to Lysica, closed, or its account removed; `mission/scene.test.ts` and `mission/layout.test.ts`: what is on the canvas, that nothing overlaps and nothing moves, and that a tie crosses no card where Fleet placed the zones;
`mission/ties.test.ts` and `mission/moves.test.ts`: which account a session's card says and what an account's says of its usage, and for how long a move shows;
`mission/cards.test.ts`: which lines a session's card has room for; `mission/browsing.test.ts`: the mark and the line of an open browser on it, and where the mark leads;
`data/views.test.ts`: who watches a session's browser, counted, told again on a new socket, and that the newest picture wins; `browser/input.test.ts`, `browser/words.test.ts`, `browser/view.test.ts` and `browser/view-touch.test.ts` (both draw with `browser/view.testkit.ts`): the owner's hand as the page is told it, the view's states in words, that it watches only in sight, take over and hand back, and under a finger the picture made larger in its place; `new-session/browser.test.ts`: which browser a new session works in; `mission/Mission.test.ts`: the tray follows the clock while the hub says nothing;
`kit/usage.test.ts`: which account can take a session on, until when one is used up and whether it has usage again, never a guess told as known, and what helps where none can;
`kit/takes.test.ts` and `mission/takes.test.ts`: what sessions take, in words, following each reading, and nothing where it is not known;
`kit/timeline.test.ts`: a session's timeline says each thing once;
`session/turns.test.ts` and `session/chat.test.ts`: a worker's conversation from its events, in any order and twice, with nothing made up, which view its page opens on, and which one it goes back to from its browser; `session/covered.test.ts`: where a conversation stands once its browser no longer covers it;
`kit/asked.test.ts`: a command too long for its place never looks whole, at any height;
`mission/domains.test.ts`: a session's domain on its card, under the pointer over it and on its row, and nothing of domains without them; `mission/sheet.test.ts`: the room kept for a phone's sheet, and a page that stands while the window's height changes;
`measure/measure.test.ts`: when a page counts as looked at, what is kept while the hub is away, and the week's line;
`data/data.test.ts`: reconnect delays, when a page is stale, a reveal without a password, a 401 asking for a new cookie, which failures leave unknown whether it was done,
whose saved value wins; `data/sent.test.ts`: whether a prompt holds a message, and the order of words that come back; `data/ws.test.ts`: a socket that died or never opens, a network on which one takes up to 15 s to, keys that went nowhere, a suggestion's place, the domains, that the hub's log went back, when a new page, a restarted one or one seen again has been told all that waits); what a second tap, a busy fleet or a half-typed line does over time, on a page without a browser
(`page.testkit.ts`, which also lets a test import the canvas's cards, whose plugin faces import stylesheets: `kit/moved.test.ts`, `kit/route.test.ts` (the history as the page walks it), `app/panel.test.ts` (Escape is an open dialog's before it is the panel's), `decisions/tray.test.ts`, `decisions/choose.test.ts` (a question of Claude's own), `decisions/lost.test.ts` (an answer no reply came to), `decisions/asked-here.test.ts`, `session/asks.test.ts`, `session/composer.test.ts` (words that a move to another account cut are back in the box), `session/lost.test.ts` (a message whose answer was lost, by a hub that dies, is replaced or is an older one, a slow network, and keys that may be lost), `session/left.test.ts` (one whose page was left, thrown away or asleep before its answer: what is said of it, and where), `session/keys.test.ts`, `session/ended.test.ts`, `session/last-answer.test.ts`, `session/link.test.ts` (which addresses are a login's), `kit/dialog.test.ts` (the press that opened a dialog does not close it), `vault/reveal.test.ts`, `kit/question.test.ts`, `list/ListView.test.ts`, `new-session/NewSession.test.ts` (a refused start brought into view), `new-session/form.test.ts` (what it remembers, and why it cannot start), `new-session/leave.test.ts`, `accounts/leave.test.ts` and `lysica/persona-form.test.ts` (a form that was left: its words, and what ends later), `new-session/start.test.ts` (a start nobody answered: its session known by its id alone, whenever it comes, also once Start was pressed again), `audit/audit.test.ts`, and `thread`, `pane` (her conversation beside the canvas: messages on their way, what she asks there on every tab, why she cannot wake), `said` (her answer over her line, one nobody saw as the page opens, a page that shuts the microphone, which answer's choices are pressed), `sight` (the line, the conversation or the next question, as what she asks there changes), `chat-elements` (a reply's fenced blocks as elements, fences paired as markdown pairs them, where a choice is a button), `lost` (one whose reply was lost, and why words are back in her line), `history` (what she said stays on her page, whatever the fleet does and while the hub is away, with the owner's messages on their way then; and what an older log of the hub's changes) and `composer.test.ts` in
`lysica/`); with another commander chosen through
`commander.testkit.ts`, Fleet's own words say her name and follow a switch while what they quote keeps its words, the word
"Lysica" in it too and her session, which keeps the name Lysica, is shown by hers (`words.test.ts` in `decisions/`, `mission/`, `list/`, `vault/`,
`computers/`, `audit/`, and `kit/commander.test.ts`); the install surface against
Chrome's criteria and the build id the hub reads (`pwa.test.ts`), and the real `sw.js` run in a fake worker scope
(`sw.test.ts`: the cached shell on a hung or 502 response, also for the content-named bundle, no timeout outside the shell, the API untouched). The views are verified in a real browser by the e2e suite
(`packages/e2e/tests/mission.spec.ts`: the canvas and its camera in eight window sizes, that everything is large enough to
press, how panels close, a computer and the hub away; `mission-edge.spec.ts`: scrolled or dragged as far as one likes, the map stays in view; `network.spec.ts`: keys and messages as the network goes, or the hub or the computer is killed; `keys.spec.ts`: what is written is never a shortcut; `measure.spec.ts`: a page looked at for a known time, in the hub's total; `resources.spec.ts`: what sessions take, on the map, in the list and in the panels, on a phone too; `tray.spec.ts`: a tap on a sheet that her words moved, what was asked while the phone was away and without a network in front as it is seen again, a command too long for the sheet or a session's panel, which says so at every height, and a window whose height changes as the hub tells of a session; `compact-card.spec.ts`: why a decision card is asked, two lines on three phones' closed sheets that a finger opens in place without answering, whole while a conversation raised under it leaves its words no room, and cut again once it is lowered or has given way to the answers; `low-window.spec.ts`: a phone on its side or two apps on one screen, where nothing of hers takes room from an answer; `line-off.spec.ts`: her line on small screens while she waits at a question in her terminal; `websites.spec.ts`: a website's whole name over its answers, and what the yes that stops the asking allows, in the tray, a session's panel and hers, where nothing lies over her own buttons; `forms.spec.ts`: forms on the smallest phone, and a login from it; `glass.spec.ts`: what is glass and what is not, that words on it read over something bright, and solid ground for who asks for it; `rotation.spec.ts`: the ties between sessions and accounts in four window sizes, and a move, from far too; `cards.spec.ts`: a decision card answered in the tray, or in Lysica's conversation, on a phone and beside a tray that loses it, and heard by its session; `her-question.spec.ts`: one question of hers takes another's place in her conversation while the owner writes, to her or how workers should be managed, answers or reads on a phone, one stands there while she waits for a permission, and a command of hers too long for her conversation says so at every height, on a phone, in a low window and on a laptop; `rules.spec.ts`: a rule made of that answer, the next act done without a card, the rule taken back on a phone, its offer behind every question on her page and in the tray at six sizes, and an ended worker started again; `domains.spec.ts`: a session's domain on its card, row and panel, which name of a card's line gives way first, with or without domains, a letter and a whole «…» of each it cuts, every card's line as it is seen, and what the pointer shows over a row, and a session's own names (its name, folder, account and domain) whole and wrapping inside their cards on a phone, in its panel and in the list; `connections.spec.ts`: the owner's accounts by domain on a phone, one added, opened to Lysica and removed; `plugins.spec.ts`, `sessions.spec.ts`, `ux.spec.ts`,
`lysica.spec.ts`, `vault.spec.ts`, …), which also takes screenshots for review.

## Observability
`window.__fleetTerm` exposes the attached terminal's screen for tests; a call the hub refuses is a toast, and an error it
sends over the socket or a plugin's face that failed is logged to the console.

## Documentation
[`UX.md`](UX.md) (why the UI is shaped this way, with sources), [`docs/spec.md`](../../docs/spec.md) «Browser WebSocket»
and «REST API». A new panel: a folder with its `index.ts`, built from `data` and `kit`, its address in `kit/route.ts`, its place
in `app/App.tsx` and `app/TopBar.tsx`, its stylesheet in `src/styles.css` (made of `kit/tokens.css` and `kit/controls.css`, which `G-STYLE` holds it to; glass is `src/glass.css` alone: `UX.md`, «Glass» and «Surfaces and spacing»), and an e2e test that drives it. A plugin's own
card: one line in `plugins/registry.ts` ([`packages/plugin-kit`](../plugin-kit/README.md)).
