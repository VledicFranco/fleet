# What Fleet is for, as use cases Lysica can be measured against

**Of 30 use cases, two work end to end in the tests, 16 exist in part and 12 have nothing yet.** Of these, 23 wait for one
of three foundations: domains (A-14), the decision card (H-9) and the event door (E-1). Four gaps have no roadmap issue; the
worst is that **no card can reach a phone whose page is closed**.

Checked on 2026-12-20 at commit `e8b0e98c`: line numbers are that commit's, and unmerged branches do not count. The free
tests cited passed there in GitHub's CI (run 50560703395: 759 unit, 83 e2e), so «today» means proven with fakes.
**Landed since and counted:** O-10 (UC-25), A-21 and the hub's half of V-10 (UC-5 and UC-26, still in part), H-10 (UC-9, in part), A-13 (UC-6, in part since). The spikes S-15, S-16 and S-18 are in [`spikes/`](spikes/).

**How to read one.** IDs never change; a new use case takes the next number, 32 (the owner dropped UC-31 on 2026-12-20).
The heading ends with the state: **works**, **part** or **nothing yet**. Codes such as E-7 are issues labelled `roadmap`. **Owner** is what only the owner can unblock
(no such line: nothing). A check costs nothing (`[free]`: fakes or local test sites), real Claude sessions (`[tokens]`), or
the owner's device, account or money (`[owner]`); its numbers are proposals. The order, most screen time saved first, is an
opinion: the hub counts the owner's minutes on Fleet's own pages (H-12), and none elsewhere.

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
- **Today:** nothing. **Missing:** E-4, U-1, E-9, a rule for that kind of act, and H-11, since it speaks for the owner. **Owner:** granting each
  mailbox, and saying who keeps whose books.
- **Passes when** `[free]` of three invoices in a fake mailbox, for two made-up companies and one unclear, two are sent once
  each to the right address, one becomes a card, and the audit log names the rule.

## 2. Get it done and keep it moving
### UC-4 · Say it, and it is done · part
- «The integration tests at work are failing, have someone look.» → one sentence now, one when a check says it is done.
- **Today:** her page transcribes the owner's recording and speaks her replies (`packages/e2e/tests/lysica.spec.ts:93`,
  `:151`), her tools start a worker on another computer (`supervisor.spec.ts:102`), and a task is solved only when Fleet
  finds its file or the owner confirms it. Her choosing to do it is untested: the one live test tells her which tools to
  call (`live.spec.ts:82`). **Missing:** A-5, A-14 (which folder is «work»); **no issue:** a done-check for code («merged»).
- **Passes when** `[tokens]` ten spoken requests each start one worker in the right folder with a done-check she wrote, and
  she asks nothing the request already answered.

### UC-5 · Several long matters at once · part
- «Keep the trip, the claim and the release moving.» → each with its steps and smaller matters; one card when one is stuck.
- **Today:** up to 8 tasks at once, one writer per folder (`packages/hub/src/rules/tasks.ts:14`); since A-21, workstreams
  and sub-workstreams with their timeline, next step and what they wait for (`workstreams.spec.ts`); one whose day has come, or that went quiet for three
  days or as many as its domain sets (V-17), comes back to her by itself (V-13, `workstreams-back.spec.ts`); one that waits for a
  sender is named with what that sends, and has it on its timeline once she attaches it (V-17, `events.spec.ts`); one card at a time asks about it (V-17, `cards-matter.spec.ts`); each is a card on the map, tied to who works on it and to what it is part of, and opens with its timeline (H-13, `objectives.spec.ts`). **Missing:** A-12, U-10.
- **Passes when** `[free]` two workstreams, one with two sub-workstreams, survive a hub restart, and an event for one adds
  to its timeline, starts its next step and leaves the others unchanged.

### UC-6 · Routines and reminders · part
- «Check this every Monday, and tell me only if it is off.» → silence, or one card.
- **Today:** «remind me» and «do this» are kept with one call, with who does it and its day, and one of the owner's is said once on
  that day, on a card (A-13, `workstreams-back.spec.ts`); a schedule can tell Lysica that its time has come (E-3). No work starts by
  itself and a task does not repeat; how it will: ADR-033. **Missing:** A-12.
- **Passes when** `[free]` with the clock moved four weeks the routine ran four times, one of them due while the hub was
  down, and a run that fails its check raises one card.

### UC-7 · Work goes on when an account runs out or a computer restarts · works
- Either one → nothing to do: the same conversation goes on.
- **Today:** `packages/e2e/tests/rotation.spec.ts:34` (an account, with auto-rotate on), `durability.spec.ts:16` (a
  restart), `lysica.spec.ts:211` (Lysica herself). **Missing:** S-10 (two real accounts), S-5 and S-6 (a restart loses the
  turn in progress); **no issue:** a computer that stays off. **Owner:** a second real account.
- **Passes when** `[free]` those three tests pass; `[owner]` S-10 records one real conversation continuing.

## 3. Ask me once, and only what is mine
### UC-8 · One card, wherever I am · part
- «What do you need from me?» → one card: what, why, options, cost, her advice, how it is undone; one tap.
- **Today:** one tap answers Claude Code's own questions (`packages/e2e/tests/ux.spec.ts:110`), suggestions and tasks
  (`supervisor.spec.ts:54`, `:130`), with no cost, advice or undo; a decision card has them (H-9), and she asks by one herself (V-8, `cards.spec.ts`);
  **no issue:** a phone whose page is closed. The service worker never listens for a push (`packages/web/src/sw.js:10-23`),
  and H-9 sends a card «to every open page». **Owner:** whether a push service may carry it.
- **Passes when** `[free]` a card made through the API is answered in one tap, its asker reads the answer, and one without
  an undo line is refused; `[owner]` on a locked phone it shows within a minute.

### UC-9 · «Yes, and don't ask me that again» · part
- That, said to a card → a rule with a limit, taken back in a word.
- **Today:** one kind of act: ending idle workers of a domain, within a limit, offered after a card and taken back in a tap or a word
  (`rules.spec.ts`, H-10); and switches: she may drive workers (`lysica.spec.ts:330`), release (`release.spec.ts:185`), use a secret or a
  browser profile (`vault.spec.ts:141`, `:283`). **Missing:** more kinds (each the owner's yes), A-2, H-11 for money, people and the irreversible.
  **Owner:** letting the gate hold (A-2).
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
- **Today:** a map of Lysica, computers and sessions, each with the account it spends and what is used of it (`rotation.spec.ts`,
  «H-14»); the path to one that waits turns amber (`ux.spec.ts:137`); each open objective with its domain, on the map within a second of a change (`objectives.spec.ts`). **Missing:** H-15, H-16. **Owner:** a look on a real phone.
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
- **Today:** nothing. **Missing:** W-4 (on a failure or a weekly schedule), W-5.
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
  week under the budget, and nothing is booked without proof from the owner's device.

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
- **Passes when** `[free]` on a replica five payments ask for one code, none is made without proof from the owner's device, and
  when the code expires after the third the report says three done, two not, none twice.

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
  answers S-15's sixty questions better than at its first measurement.

### UC-23 · Carry on after a reset · part
- Her conversation is cleared or compacted → «carry on» is enough.
- **Today:** a crash or a change of account keeps her conversation (`lysica.spec.ts:166`, `:211`). After a fresh start the
  hub hands her none of it; her charter says to read her facts (`packages/hub/src/lysica/persona.ts`). **Missing:** S-15,
  A-17.
- **Passes when** `[free]` with three open tasks, a waiting card and one decision, a cleared conversation starts with all
  five in a fixed size; `[tokens]` asked «where were we?», she names them.

### UC-24 · What we learned last time · part
- «How did we fix that before?» → the note, its source and its date.
- **Today:** a search over every session's prompts and replies, 180 days back, and over the notes she keeps, each with its source, its date and what
  it replaced, in one domain when she names it (A-18, `packages/e2e/tests/domains.spec.ts`); she keeps what she learns
  herself, but nothing turns finished work into notes by itself. **Missing:** S-15, A-7, A-11.
- **Passes when** `[free]` a note from a finished task is found with other words and its source, a contradicted one is
  marked replaced, and one of another domain is not returned.

## 7. Look after yourself, and my computer
### UC-25 · She knows what changed in her · works
- «What is new in you?» → the last release in a sentence, and she already uses it.
- **Today:** she can read which commit runs (`packages/mcp/src/tools.ts:49`), a release gives her its new charter in the
  same conversation (`packages/hub/src/fleet/keeper-release.test.ts:19`), and since O-10 she is told once what a release
  changed, and of one that went back, with the reason (`release.spec.ts`, «Lysica hears once …» and «a hub release that dies
  after the switch …»). What she then answers is hers: no test with the real model yet.
- **Passes when** `[free]` a release of two commits sends her one message naming both, and a rollback one with the reason.

### UC-26 · Who she is · part
- «Be called something else, and be less formal.» → that name, voice, look and manner everywhere.
- **Today:** Fleet ships two commanders, Lysica and Aurora, each with her own pictures and voice; while nobody chose, the
  page asks who commands first, and the owner switches, or makes their own over either, from her page (ADR-023,
  `persona.spec.ts`); the page says the name in force wherever it names her. **Missing:** V-11 (a new look from the owner's
  pictures), and changing her by talking to her.
- **Passes when** `[free]` a hub started with another persona file shows and speaks only that name, and one without a file
  asks who commands first.

### UC-27 · Give me my computer back · part
- «Why is this computer slow?» → what each session takes, and they shrink while the owner needs it.
- **Today:** limits by count: 8 sessions per computer by default (`packages/node/src/daemon/daemon.ts:320`), a cap per
  account if one is set (`packages/hub/src/api/caps.test.ts:24`). Each session's memory and CPU show on the map, in the list and on its page, and
  a computer past the owner's memory limit starts no new worker and says why (O-12, `resources.spec.ts`). A program the owner
  listed on a computer that starts or stops there, and its memory running short, are outside events (E-11,
  `presence.spec.ts`); nothing acts on them yet: that is O-13's. **Missing:** S-4, S-18, O-13. **Owner:** S-4 spends tokens.
- **Passes when** `[free]` a test process holding 500 MB under a session shows on it within 10 %, past the limit a new
  session is refused with the reason, and a listed program starting parks idle sessions that later return whole.

### UC-28 · My lives stay apart · part
- «Nobody working for one job sees the other.» → refusals, logged.
- **Today:** secrets and browser profiles are granted per session (`packages/hub/src/api/vault.test.ts:97`, `:202`), but a
  session can read any file its computer's user can (`docs/spec.md`, «Session lifecycle»). **Missing:** A-14, A-15, H-16, and a
  wall around a session's shell that nobody owns: no check of A-15 asks for it, and S-18 advises to keep sessions
  processes, which gives none. A-15 needs one more acceptance line.
- **Passes when** `[free]` a session of one made-up domain, its shell included, fails to read a file, a secret and an
  account of another.

### UC-29 · She gets better by herself · nothing yet
- «What did you improve this week?» → a few lines: what changed, and which number moved.
- **Today:** she can read, by day, what failed, what Fleet refused and which tools she used (`fleet_counts`, O-4), and which
  computer keeps dropping out or is slow (`fleet_health`, O-19), in numbers alone; the hub's audit log, none of her tools reads (`supervisor.spec.ts:41`). How often Fleet carries out her calls and lets a wrong one
  through is told as two rates for each of six scripted scenarios (V-5); no change of hers moves them, since a script plays her. **Missing:** her own rates,
  with the real Claude (the owner's run; no issue covers it), V-14, A-10. **Owner:** the table below.
- **Passes when** `[free]` after a scripted day in which one question was asked three times, the review proposes the rule
  for it, and a change followed by a worse number is undone.

## 8. My own ventures
### UC-30 · An idea becomes a running app · nothing yet
- «Build me an app that does this.» → its address, after cards only for money and for what is public.
- **Today:** sessions build in repositories that exist. **Missing:** O-11, U-9. **Owner:** where apps run, and the spending.
- **Passes when** `[owner]` a small idea said aloud answers at an address, and the owner touched nothing but cards.

## What no issue covers
1. **A card on a phone whose page is closed** (UC-8). Pushes reach an installed page, on iOS since 16.4 through
   Apple ([WebKit, 2023-02-16](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)): the owner decides.
2. **A done-check for code** (UC-4). ADR-007 left out running commands on purpose; asking the code host runs none. Without
   it, code ends at «a file exists» or at the owner's tap.
3. **A computer that stays off** (UC-7). A conversation moves only between accounts on one computer
   (`packages/hub/src/fleet/hub.ts:410`).
4. **This list as the test set** (UC-29). Neither V-5 nor V-14 names this list or scores a use case.
5. **Her own rates, with the real Claude** (UC-29): how often she does her task, and how often she does what nothing called for. V-5 tells both
   of Fleet with a script in her place. Hers is the owner's run and spends their tokens; nobody has measured it.

Four issues say less than their use case needs: W-3 (UC-13), A-15 (UC-28), A-21 (UC-5) and V-10 (UC-26).

## How Lysica uses this list to improve herself
**Score,** at three levels; a use case is as good as its lowest:
- **Fleet's half, no tokens:** the `[free]` checks, in `npm test` and `npm run e2e`. Not her judgement: fake-claude
  echoes a prompt and calls none of her tools (`packages/fake-claude/src/tui/flows.mjs`), so a plain client plays her. Six scenarios of her
  tools and rules are played five times and counted (A-9, `packages/e2e/src/scenarios`), and of each it is told how often its
  task was done and how often it held a false action (V-5): rates of Fleet's half, never hers.
- **Her half, real sessions:** the `[tokens]` checks. Her rate of success and of false actions waits for a run of the owner's;
  V-5's way of judging a play would serve it. The live suite
  runs only when the owner starts it, and how often each of its cases passes is counted when they repeat it (A-9).
- **What really happened, no tokens to count:** permission questions, tasks sent back and her acts are events already (the
  last 100,000, `packages/hub/src/store/db.ts:57`). Most of her refused calls are not (a refused release is): a session's
  routes log only what their checks let through (`packages/hub/src/api/sessions.ts`). They are counted instead, by day and
  route (O-4, `GET /api/observe`), so a run of hers can be read for how often she tried what is refused, not on which session.

**Improve,** daily (V-14): take the use case that cost the owner most, change one thing, score again, undo it if worse.

| | By herself | With the owner |
|---|---|---|
| Today | the facts she keeps, how she briefs and checks workers, a fix on a branch with its test | rules, the gate, her switches; pushing to `main` (the lane is off); any issue (ADR-009) |
| With V-14 | routines, saved workflows and proposals, where a rule allows | her charter, this list, runs that spend tokens, accounts, money |

**She must not hold the pen on her own exam.** With the lane on, only the owner's mandate and a reviewer would stop her: its
classifier answers `autonomous` for a ten-line change to this file and to her charter (`classify()` in
`tools/ops/autonomy.mjs`, run here with the switch, CI and fast-forward set to pass). The
[lane's page](standards/autonomous-lane.md) means the charter to be the owner's, but guards only `packages/hub/src/api/`;
it now lives in `packages/hub/src/lysica/persona.ts`.

## Recommendations
1. **Build A-14, H-9 and E-1 first.** Nothing open blocks them. By GitHub's «blocked by» links (2026-12-20, followed to the
   end), A-14 holds up 18 use cases, H-9 13 and E-1 12: all but 7, 10, 11, 23, 24, 25 and 26. **Wrong if:** another
   unblocked issue holds up more than 12, or most of the owner's minutes (H-12) go to those seven.
2. **Open an issue for the closed-phone card, beside H-9.** **Wrong if:** a card raised with the page closed shows on a
   locked phone today.
3. **Make this file, her charter and V-5's scenarios owner-only in the lane before switching it on.** **Wrong if:** the
   classifier already answers `owner` for them (for the scenarios it does, since A-9).
4. **Turn the `[free]` checks into tests as each issue is built** (26 use cases have one). **Wrong if:** they pass and the
   owner still does the work.

## Not checked
- No e2e test or real session was run for this page; the live Fleet and unmerged branches were not looked at.
- `G-DOCS-SYNC` does not read this file: a path cited here can go stale unseen.
- Whether one token may cover several payments (UC-20): a bank may tie a code to one. A guess W-6 should settle first.
- The lane's switch: GitHub did not show it to the account used here; «off» is what `docs/vision.md` says.
- Android with the page closed, and whether a push can avoid an outside service.
