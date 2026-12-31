# ADR-047 · Every account's usage is read by itself, every quarter of an hour, by its own computer

- **Status:** Accepted (2026-12-27, by the owner, «Make the account automatically check for usage so that I can see it in the main dashboard»). They left the interval and what happens in each case below to the
  agent that built it, and have not read those choices yet.
- **Date:** 2026-12-27; 2, 5, 7 to 10 and the consequences as they stand since 2026-12-31, when it was joined with `main` and looked at again.
- **Decided by:** the owner that it is done; an agent how. Changes what an account's card says from mid-way (H-14, AC-1: the fuller of its two limits) to both limits, on the owner's «on mobile I want to see the percentages highlighted».

## Context
- Usage was read in two ways (`packages/claude/src/usage.ts`): a session's statusline, which has figures only once that session got an answer, and `/usage` in a hidden session, only when somebody asked (`AccountBook.probe`). An account nobody worked on said nothing,
  or a figure of hours ago; its five hours are over after five hours, and the page then rightly shows none (`packages/protocol/src/usage.ts`).
- The reading types `/usage`, reads the panel off the screen and closes it (`packages/node/src/daemon/probe.ts`). No prompt is sent, so no token is spent, and no credential is read (P-3): the official `claude` asks for its own account (P-4).
- It takes some seconds and one `claude` process. Each one put about eight events on the timeline.
- A `/usage` panel tells a reset in words, not as a time. Where nothing else told it, an account out of usage is called ready after a guessed hour (`depletedUntil`).

## Decision
1. **The node does it** (`packages/node/src/daemon/usage-clock.ts`, its rules in `packages/node/src/accounts/schedule.ts`), through the reading that was there. The accounts are on its computer, and it goes on while the hub is away: the hub hears of it with the next link.
2. **Every 15 minutes** for each account (`FLEET_USAGE_CHECK_MS`; `0` turns it off), the longest waiting first. That is a twentieth of the five-hour window: a figure is never far behind. Four accounts cost a computer
   16 short processes an hour. The owner's own «Check usage» counts as one. A node that starts again goes by the account's record. An interval under 3 seconds is refused in the log, and the 15 minutes hold: `15` would start one `claude` after another.
   **One reading at a time on a computer,** whoever asks: a check the owner or Lysica asks for has its turn after the one that runs. Fleet's own are apart by its looks, every 15 seconds: in between the memory is back and an update of the node finds a quiet moment.
3. **An account at work is read all the same,** in a session of its own: no session there is touched, typed into or waited for. Its statusline goes on telling in between.
4. **Out of usage, it is read as often.** Still used up, the guessed hour begins anew, so it is not called ready in between. With usage left it is ready at once, but only where its own figures had it used up. One that a notice of Claude Code's stopped below 100%
   may be at a limit no figure is about (a model's own): it waits for its reset time, as before, or for the owner's own check.
5. **Not read:** an account that needs a login, or whose login is not known yet; one with a login open; any while another hidden session of Fleet's own runs on that computer, or while it has less memory free than the owner wants (E-11). One that would not end keeps only its own account waiting. A login that is opened ends the
   reading that runs on its account, and nobody's own check begins there before its page is closed: it would read whoever was logged in before. Figures read while somebody else logged in are dropped, and it is read again. Logged in, or logged in as somebody else, it is read within 15 seconds; the figures of the login before are dropped at once, and that they were used up with that reading, or at once where Fleet saw it logged out in between.
6. **A computer that is off reads nothing.** The page keeps the last figure until its window is over, and says when it was read. From 75 minutes on, longer than any wait between two readings but one that its usage page was told (7), the figure stands without its level's colour: how near its limit the account is now, nobody knows.
7. **A failure** (no network, a panel that does not come, a changed screen) is tried again after 15, 30 and then every 60 minutes. The first of a row is in that computer's log, and none is on the timeline, where a day without a network would be a row of them: the page says since when nothing was read. Each
   asks `claude auth status`, so a login that ran out shows as one, which only the owner can mend.
   *Since 2026-12-31, by the agent that mended it:* a usage page that says until when it is rate limited is no such failure. That account is asked by nobody before that time, the owner included, who is told so in words; by an hour from then where the time cannot be read. A page that says it could not refresh its figures, and shows those from before, is a failure: none of them is taken, for each would count as read now (10). What a node remembers of its checks (2: before, only the account's record) is kept over its restart: one that started again asked at once every account whose last check had failed or whose last figure a status line had told. The log names which it was: told to wait, or what kind of failure.
8. **It is on no timeline, and leaves nothing behind.** What such a session does is sent as no event. What it finds is: an account out of usage, or back. Claude Code is told to keep no transcript and no prompt history (`CLAUDE_CODE_SKIP_PROMPT_HISTORY`), to begin no update of itself, which would be cut each time (`DISABLE_AUTOUPDATER`), and to
   start none of the MCP servers the account has (`--strict-mcp-config`). A transcript that one which does not know the first wrote under its id is deleted, as a reader's is. Of a check that a node was killed over, the next start deletes the folder. A limit notice on a check's
   own screen counts for nothing: its panel says how the account stands.
9. **It never stands in the owner's way:** an account they remove meanwhile has its reading ended first. It takes no place of a session, and types in none but its own.
10. **An old figure sends no work anywhere.** Where nobody said when an account is back, its own figures having had it used up, the next reading says it and not the guessed hour: after a sleep that hour has passed for each. The hour decides where none can be had: they are turned off, held for memory or a login, or failed twice in a row, or its usage page was told to wait (7).
   A status line repeats what its session was told last, so one that speaks of a window that is over, or of less than was known to be used, changes nothing; one that says nothing new does not make a figure look read just now. The hub picks the account a session moves to, or a new one starts on, by figures whose window still runs.
   One that was read as used up last, and is ready only because the guessed hour passed, comes after every other there: the hour is a guess, and a session sent there may stop at once. Lysica, started again after her session ended, leaves such an account of hers for one with usage left,
   and the hub answers there whether to trust a folder the owner let her into before (ADR-008). A task's worker does not start on such an account of the task's either, the one it was filed with or its worker before was started on, while another there has usage left.

## Alternatives rejected
- **The hub asks each node:** a second clock over the network, that stops with the hub, for something only the node can do.
- **Only accounts without a session at work:** a statusline can repeat an old figure, and says nothing of what the owner used elsewhere.
- **Every five minutes:** three times the processes for a figure that moves by a few percent. **Every hour:** a fifth of the five-hour window can go by unseen.
- **Asking Anthropic's usage address with the account's token:** P-3 and P-4 forbid it.

## Consequences
- For some seconds a check takes memory: a computer at the owner's memory limit can refuse a new worker meanwhile, and says it is a short check of Fleet's own. An update of the node waits for it to end.
- An account's own hooks and plugins run with each check, a `SessionStart` or `SessionEnd` hook of an adopted account up to 96 times a day: only its MCP servers are kept out. Whether Claude Code can leave those out too, and keep Fleet's own hooks, was not looked into.
- Where a plan is changed or a limit given back within its window, a status line that says less is taken for an old one: the next check has it, 15 minutes later at most, or with those turned off the owner's own.
- After a login by somebody else, a session at rest that was begun under the login before can still draw that one's figures. The next check rights it.
- Several checks asked for at once have their turns, some seconds each: the last of many can come after the hub stopped waiting for its answer (90 s). Its figures are on the page all the same.
- The figures depend on Claude Code's `/usage` screen, which is known by its row of tabs, its label for the week and that week's «% used». Where a new version draws these otherwise, the page says the reading is old, and the computer's log that it failed.
- Where the panel shows no «Current session», no five-hour figure is made up, and one from before is dropped unless its end is known and still to come: the page shows «—».
- On a real Claude Code (2.1.341 on Linux, without a login and without a network), `/usage` alone wrote no transcript but a line in the account's `history.jsonl`; told to keep none, it wrote neither, and its panel opened as before.

**Wrong if:** an automatic check typed anything but `/usage`, or left a transcript or a line of its prompt history in the account's folder; or two checks ran on one computer at once, or one beside a login of its account; or an event of one is on the timeline; or Fleet puts a session that it moves or starts anew, or Lysica's that it starts again, on an account last read as used up while another
that is ready there, and not at its session cap, was read with usage left; or an account that is logged in on a computer that is on says «read» more than 75 minutes ago with no line in that computer's log that its usage could not be read, and nothing holds the readings back that
no log tells: less memory free there than the owner wants, a login page of that account left open, a check of the owner's own that was told to wait, or `FLEET_USAGE_CHECK_MS=0`.
