# What Fleet is for, as use cases Lysica can be measured against

**Of 31 use cases, one works end to end in the tests, 15 exist in part and 15 have nothing yet.** Twelve, the most valuable
among them, wait for two foundations: the event door (E-1) and the decision card (H-9). Four gaps have no roadmap issue; the
worst is that **no card can reach a phone whose page is closed**.

Checked on 2026-12-20 at commit `e8b0e98c`: line numbers are that commit's, and unmerged branches do not count. The free
tests cited passed there in GitHub's CI (run 50560703395: 759 unit, 83 e2e), so «today» means proven with fakes.

**How to read one.** IDs never change; a new use case takes the next number. The heading ends with the state: **works**,
**part** or **nothing yet**. Codes such as E-7 are issues labelled `roadmap`. **Owner** is what only the owner can unblock.
A check costs nothing (`[free]`: fakes or local test sites), real Claude sessions (`[tokens]`), or the owner's device,
account or money (`[owner]`); its numbers are proposals. The order, most screen time saved first, is an opinion: nothing
counts the owner's minutes until H-12 is built.

## 1. Watch my chats and inboxes, so I don't have to
### UC-1 · Work chat, watched · nothing yet
- «Does anything at work need me?» → only the messages that do, each with one line on why.
- **Today:** no package on `main` reads a chat; E-7 records a read-only plugin on a branch. **Missing:** E-1, E-2, E-5, E-7.
  **Owner:** installing the chat app in each workspace.
- **Passes when** `[tokens]` of 40 labelled messages, 10 of which need the owner, she raises at least 9 of the 10 and at
  most 3 of the other 30.

### UC-2 · A reported bug starts its own fix · nothing yet
- Someone reports a bug in the team chat → a session is on it before the owner reads it; one word when it is done.
- **Today:** once asked, she can start a worker with a checked result (`packages/e2e/tests/supervisor.spec.ts:130`); nothing
  starts by itself. **Missing:** E-1, E-2, E-7, U-9, N-7. **Owner:** the chat app, and the rule that allows it.
- **Passes when** `[free]` a signed test event «bug in this repository» starts one session there within a minute, with the
  report fenced as outside text, and the same event sent twice still starts one.

### UC-3 · Invoices reach the right bookkeeper · nothing yet
- An invoice arrives by mail → that company's bookkeeper has it; a card only if the company is unclear.
- **Today:** nothing. **Missing:** E-4, U-1, E-9, H-10, and H-11, since it speaks for the owner. **Owner:** granting each
  mailbox, and saying who keeps whose books.
- **Passes when** `[free]` of three invoices in a fake mailbox, for two made-up companies and one unclear, two are sent once
  each to the right address, one becomes a card, and the audit log names the rule.

## 2. Get it done and keep it moving
### UC-4 · Say it, and it is done · part
- «The integration tests at work are failing, have someone look.» → one sentence now, one when a check says it is done.
- **Today:** her page transcribes the owner's recording and speaks her replies (`packages/e2e/tests/lysica.spec.ts:93`,
  `:151`), her tools start a worker on another computer (`supervisor.spec.ts:102`), and a task is solved only when Fleet
  finds its file. Her choosing to do it is untested: the one live test tells her which tools to call (`live.spec.ts:82`).
  **Missing:** A-3, A-5, A-14 (which folder is «work»); **no issue:** a done-check for code, such as «the change is merged».
- **Passes when** `[tokens]` ten spoken requests each start one worker in the right folder with a done-check she wrote, and
  she asks nothing the request already answered.

### UC-5 · Several long matters at once · part
- «Keep the trip, the claim and the release moving.» → each with its steps and smaller matters; one card when one is stuck.
- **Today:** up to 8 tasks at once, one writer per folder (`packages/hub/src/rules/tasks.ts:14`), and nothing above a task.
  **Missing:** A-21 (it does not say what closing a parent does to its children), V-13, H-13, E-3, U-10.
- **Passes when** `[free]` two workstreams, one with two sub-workstreams, survive a hub restart, and an event for one adds
  to its timeline, starts its next step and leaves the others unchanged.

### UC-6 · Routines and reminders · nothing yet
- «Check this every Monday, and tell me only if it is off.» → silence, or one card.
- **Today:** nothing starts work at a time; a task runs once. **Missing:** A-12, A-13, E-3. **Owner:** A-12's open question
  (a state-machine library, or the task records).
- **Passes when** `[free]` with the clock moved four weeks the routine ran four times, one of them due while the hub was
  down, and a run that fails its check raises one card.

### UC-7 · Work goes on when an account or a computer stops · works
- An account runs out, or a computer restarts → nothing to do: the same conversation goes on.
- **Today:** `packages/e2e/tests/rotation.spec.ts:34` (an account), `durability.spec.ts:16` (a restart),
  `lysica.spec.ts:211` (Lysica herself). **Missing:** S-10 (two real accounts), S-5 and S-6 (a restart loses the turn in
  progress). **Owner:** a second real account.
- **Passes when** `[free]` those three tests pass; `[owner]` S-10 records one real conversation continuing.

## 3. Ask me once, and only what is mine
### UC-8 · One card, wherever I am · part
- «What do you need from me?» → one card: what, why, options, cost, her advice, how it is undone; one tap.
- **Today:** one tap answers Claude Code's own questions, suggestions and tasks (`packages/e2e/tests/ux.spec.ts:110`), with
  no cost, advice or undo, and she cannot raise one. **Missing:** H-9, V-8; **no issue:** a phone whose page is closed. The
  service worker never listens for a push (`packages/web/src/sw.js:10-23`), and H-9 sends a card «to every open page».
- **Passes when** `[free]` a card made through the API is answered in one tap, its asker reads the answer, and one without
  an undo line is refused; `[owner]` on a locked phone it shows within a minute.

### UC-9 · «Yes, and don't ask me that again» · nothing yet
- That, said to a card → a rule with a limit, taken back in a word.
- **Today:** only two switches: she may drive workers (`lysica.spec.ts:330`), she may release (`release.spec.ts:185`).
  **Missing:** H-10, A-2, H-11 for money, people and the irreversible. **Owner:** letting the gate hold (A-2).
- **Passes when** `[free]` once a rule is granted the same question raises no card and the audit log names the rule, and
  after «take it back» it raises one again.

### UC-10 · Find out, then decide · part
- «Pick one for me.» → the choice, why, the sources and how sure she is.
- **Today:** a web search that returns its sources (`packages/mcp/src/studio.test.ts:141`); nothing makes her look before
  she asks. **Missing:** V-9.
- **Passes when** `[tokens]` on 20 questions with known answers she asks the owner none, gives each a source that opens, and
  is wrong on at most 2.

### UC-11 · Talk while walking · part
- «How is the release going?», phone in the pocket → a sentence or two aloud, then she listens again.
- **Today:** every turn needs a tap to record and one to send (`lysica.spec.ts:151`). **Missing:** H-17, V-12, S-13.
  **Owner:** both phones, and the choice between the page and a native app.
- **Passes when** `[free]` with the fake voice service two exchanges happen with no click between them, each answer at most
  two sentences; `[owner]` the same on a ten-minute walk.

### UC-12 · What is going on, in ten seconds · part
- «How is everything?» → one sentence, or one look at the map.
- **Today:** a map of Lysica, computers and sessions; the path to one that waits turns amber (`ux.spec.ts:137`).
  **Missing:** H-13, H-14, H-15, H-16. **Owner:** a look on a real phone.
- **Passes when** `[free]` with two domains, a workstream and two accounts the map shows each, and a change within a second.

## 4. Do the website for me
### UC-13 · Do it once, then without me or tokens · part
- «Download last month's bill there, and next time do it yourself.» → the file; later the same from a saved script that
  calls the site's own API or drives its page.
- **Today:** a session can have a browser that keeps its logins (`packages/e2e/tests/vault.spec.ts:170`), hers once the
  owner opens that profile (`:283`); every run costs tokens again. **Missing:** W-1, W-2, W-3, E-5. W-3 says «a script» and
  never names calling the site's API.
- **Passes when** `[free]` on a local test site the second run gives the same output and starts no session.

### UC-14 · Workflows that repair themselves · nothing yet
- A site changed → one line: it changed, it is repaired, it was tested.
- **Today:** nothing. **Missing:** W-4 (on a failure, and on a schedule such as weekly), W-5.
- **Passes when** `[free]` a renamed button on a test site fails a run and starts one repair, whose script replaces the old
  one only after passing on the replica, and the weekly walk finds a second change before a run fails; `[tokens]` a real
  session writes that repair.

### UC-15 · Practise on a copy · nothing yet
- «Try it on a copy of the tax site first.» → workflows are tested on a replica, never on the real account.
- **Today:** nothing. **Missing:** S-16, W-5. **Owner:** one guided pass through the site, logged in.
- **Passes when** `[free]` a filing workflow finishes on the replica with the real host blocked, and the replica holds none
  of the values typed in the guided pass.

### UC-16 · My logins, used and never shown · part
- «Use my login there.» → it works, codes and passkeys included, with no password in any chat.
- **Today:** an encrypted vault; secrets granted per session, reads audited, closed ones refused (`vault.spec.ts:39`,
  `:141`, `:170`). A session can still print a secret it was granted (ADR-010). **Missing:** S-17, W-7 (passkeys and
  one-time codes). **Owner:** logging in once beside her and granting it.
- **Passes when** `[free]` on a test site a granted session logs in with her passkey, one without the grant is refused and
  logged, and a revoked key fails.

### UC-17 · Book the trip · nothing yet
- «Book the trip in March, inside the budget, when we are both free.» → one priced card, then the booking.
- **Today:** nothing. **Missing:** E-6, U-3, U-8, H-11. **Owner:** granting the calendars.
- **Passes when** `[free]` with two made-up calendars that share one free week and a fake booking site, the card offers that
  week under the budget, and nothing is booked before the tap.

## 5. Look after my money
### UC-18 · What I spent, what I owe, does it fit · nothing yet
- «Can I afford this?» → yes or no, and what is left, from this month's real movements.
- **Today:** nothing. **Missing:** W-3, U-2, U-3. **Owner:** logging in to each account.
- **Passes when** `[free]` on 30 made-up movements each category, the debt and the answer match the sums done by hand, and
  the workflow that reads them can reach no page that moves money.

### UC-19 · Pay through the bank's site · nothing yet
- «Pay the power bill.» → one card with amount and payee, confirmed on the owner's device, and a receipt.
- **Today:** nothing, and none may be built before device proof (`docs/vision.md`, «Proven»). **Missing:** S-12, O-2, H-11,
  W-3, W-5, U-6. **Owner:** a passkey on their phone, and the bank login.
- **Passes when** `[free]` on a replica nothing is paid without proof, and with it exactly one payment of that amount
  reaches that payee, even when the answer is sent twice.

### UC-20 · Many payments, one token · nothing yet
- «Here is the code, do them all.» → one list, one code, and which ones went through.
- **Today:** nothing. **Missing:** W-6, U-6, H-11. **Owner:** the code.
- **Passes when** `[free]` on a replica five payments ask for one code, and when it expires after the third the report says
  three done, two not, none twice.

### UC-21 · My taxes · nothing yet
- «How do I stand with my taxes?» → the status, and each return prepared with the rule behind every deduction.
- **Today:** nothing. **Missing:** W-3, W-5, U-1, U-5, H-11. **Owner:** their signing key, and the yes to file.
- **Passes when** `[free]` on a replica a changed obligation is told once, a return from made-up invoices equals one worked
  by hand, and filing without proof is refused.

## 6. Remember, so I never repeat myself
### UC-22 · My people, papers and plans · part
- «This is the plumber's number, keep it.» Months later: «Who was the plumber?» → the answer.
- **Today:** facts of up to 600 characters, found by words and by meaning (`packages/memory/src/memory.test.ts:88`); hers
  never overwrite the owner's (`packages/hub/src/api/memory.test.ts:37`). **Missing:** A-14, A-16, A-19, A-20, U-7.
  **Owner:** telling her.
- **Passes when** `[free]` a fact kept in one conversation is found from a cleared one with other words; `[tokens]` she
  answers S-15's fifty questions better than at its first measurement.

### UC-23 · Carry on after a reset · part
- Her conversation is cleared or compacted → «carry on» is enough.
- **Today:** a crash or a change of account keeps her conversation (`lysica.spec.ts:166`, `:211`). After a fresh start the
  hub hands her none of it; her charter says to read her facts (`packages/hub/src/lysica/persona.ts`). **Missing:** S-15,
  A-17.
- **Passes when** `[free]` with three open tasks, a waiting card and one decision, a cleared conversation starts with all
  five in a fixed size; `[tokens]` asked «where were we?», she names them.

### UC-24 · What we learned last time · part
- «How did we fix that before?» → the note, its source and its date.
- **Today:** a search over every session's prompts and replies, 180 days back, each with its source
  (`packages/hub/src/memory/memory.test.ts:39`); nothing turns finished work into notes. **Missing:** S-15, A-18, A-7, A-11.
- **Passes when** `[free]` a note from a finished task is found with other words and its source, a contradicted one is
  marked replaced, and one of another domain is not returned.

## 7. Look after yourself, and my computer
### UC-25 · She knows what changed in her · part
- «What is new in you?» → the last release in a sentence, and she already uses it.
- **Today:** she can read which commit runs (`packages/mcp/src/tools.ts:49`), a release gives her its new charter in the
  same conversation (`packages/hub/src/fleet/keeper-release.test.ts:19`), and a bad one goes back by itself
  (`release.spec.ts:135`). Nobody tells her what changed. **Missing:** O-10.
- **Passes when** `[free]` a release of two commits sends her one message naming both, and a rollback one with the reason.

### UC-26 · Who she is · part
- «Be called something else, and be less formal.» → that name, voice, look and manner everywhere.
- **Today:** her voice and model are settings (`packages/hub/src/main.ts:64`); her name and character are code
  (`persona.ts`), and 32 of the page's source files name her. **Missing:** V-10, V-11, which start from a file or pictures,
  not from talking to her.
- **Passes when** `[free]` a hub started with another persona file shows and speaks only that name, and one without a file
  uses a neutral default.

### UC-27 · Give me my computer back · part
- «Why is this computer slow?» → what each session takes, and they shrink while the owner needs it.
- **Today:** limits by count: 8 sessions per computer by default (`packages/node/src/daemon/daemon.ts:320`), a cap per
  account (`packages/hub/src/api/caps.test.ts:24`). Nothing in `packages/` reads a session's memory or CPU. **Missing:**
  S-4, S-18, O-12, E-11, O-13. **Owner:** S-4 spends tokens.
- **Passes when** `[free]` a test process holding 500 MB under a session shows on it within 10 %, past the limit a new
  session is refused with the reason, and a listed program starting parks idle sessions that later return whole.

### UC-28 · My lives stay apart · part
- «Nobody working for one job sees the other.» → refusals, logged.
- **Today:** secrets and browser profiles are granted per session (`packages/hub/src/api/vault.test.ts:97`, `:202`), but a
  session can read any file its computer's user can (`docs/spec.md`, «Session lifecycle»). **Missing:** A-14, A-15, H-16. No
  check of A-15 stops a session's shell from reading another domain's folder; S-18 may.
- **Passes when** `[free]` a session of one made-up domain, its shell included, fails to read a file, a secret and an
  account of another.

### UC-29 · She gets better by herself · nothing yet
- «What did you improve this week?» → a few lines: what changed, and which number moved.
- **Today:** the hub keeps an audit log, and none of her 29 tools reads it (`supervisor.spec.ts:40`). **Missing:** H-12,
  O-4, V-5, A-9, V-14, A-10. **Owner:** what the table below lists.
- **Passes when** `[free]` after a scripted day in which one question was asked three times, the review proposes the rule
  for it, and a change followed by a worse number is undone.

## 8. My own ventures
### UC-30 · An idea becomes a running app · nothing yet
- «Build me an app that does this.» → its address, after cards only for money and for what is public.
- **Today:** sessions build in repositories that exist. **Missing:** O-11, U-9. **Owner:** where apps run, and the spending.
- **Passes when** `[owner]` a small idea said aloud answers at an address, and the owner touched nothing but cards.

### UC-31 · Digital influencers · nothing yet
- The owner named this and wrote nothing more; no issue covers it. **Owner:** what it is, what she would do, what they get
  back. Until then it has no check.

## What no issue covers
1. **A card on a phone whose page is closed** (UC-8). Every «tells me once» rests on it. An installed page can receive
   pushes, on iOS since 16.4 and through Apple's service
   ([WebKit, 2023-02-16](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)), so what may pass through
   an outside party is the owner's decision.
2. **A done-check for code** (UC-4). ADR-007 left out running commands on purpose; reading a change's state from the code
   host runs none. Without it, code ends at «a file exists» or at the owner's tap.
3. **Digital influencers** (UC-31).
4. **This list as the test set** (UC-29). V-5 scores scripted scenarios and V-14 numbers of her own; neither names this list
   or keeps a score per use case.

Four issues say less than their use case needs: W-3 (UC-13), A-15 (UC-28), A-21 (UC-5) and V-10 (UC-26).

## How Lysica uses this list to improve herself
**Score,** at three levels; a use case is as good as its lowest:
- **Fleet's half, no tokens:** the `[free]` checks, in `npm test` and `npm run e2e`. They never prove her judgement:
  fake-claude echoes a prompt and calls none of her tools (`packages/fake-claude/src/tui/flows.mjs`), so a plain client
  plays her.
- **Her half, real sessions:** the `[tokens]` checks. V-5 gives her rate of success and of false actions, and A-9 repeats
  each case. The live suite runs only when the owner starts it.
- **What really happened, no tokens to count:** permission questions, tasks sent back and her acts are events already (the
  last 100,000, `packages/hub/src/store/db.ts:57`). Most of her refused calls are not (a refused release is): a session's
  routes write the audit line once the act succeeded (`packages/hub/src/api/sessions.ts`), so O-4 must count refusals before
  V-5 can see a false try. V-14 reviews all of it daily.

**Improve,** daily (V-14): take the use case that cost the owner most, change one thing, score again, undo it if it got
worse.

| | By herself | With the owner |
|---|---|---|
| Today | the facts she keeps, how she briefs and checks workers, a fix on a branch with its test | rules, the gate, her switches; pushing to `main` (the lane is off); any issue (ADR-009) |
| With V-14 | routines, saved workflows and proposals, where a rule allows | her charter, this list, runs that spend tokens, accounts, money |

**She must not hold the pen on her own exam; with the lane on, she could.** Its classifier answers `autonomous` for a
ten-line change to this file and to her charter (`classify()` in `tools/ops/autonomy.mjs`, run here with the switch, CI and
fast-forward set to pass). The [lane's page](standards/autonomous-lane.md) means the charter to be the owner's, but guards
only `packages/hub/src/api/`, and the charter now lives in `packages/hub/src/lysica/persona.ts`.

## Recommendations
1. **Build E-1 and H-9 first.** Twelve use cases (1, 2, 3, 5, 6, 8, 9, 17, 19, 20, 21, 27) name one of them, or an issue
   built on one. **Wrong if:** H-12's first month shows most of the owner's minutes on something those twelve do not touch.
2. **Open an issue for the closed-phone card, beside H-9.** **Wrong if:** a card raised with the page closed shows on a
   locked phone today.
3. **Make this file, her charter and V-5's scenarios owner-only in the lane before switching it on.** **Wrong if:** the
   classifier already answers `owner` for them.
4. **Turn the `[free]` checks into tests as each issue is built** (26 use cases have one). **Wrong if:** they pass and the
   owner still does the work.

## Not checked
- No e2e test or real session was run for this page, the owner's live Fleet was not looked at, and unmerged branches were
  listed, not read.
- `G-DOCS-SYNC` does not read this file, so a path cited here can go stale unseen; each was checked by hand for this commit.
- Whether one token may cover several payments (UC-20). Some banks may tie a code to one amount and payee: a guess W-6
  should settle first.
- Android with the page closed, and whether a push can avoid an outside service.
