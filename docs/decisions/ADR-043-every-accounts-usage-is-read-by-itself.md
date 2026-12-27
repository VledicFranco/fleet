# ADR-043 · Every account's usage is read by itself, every quarter of an hour, by its own computer

- **Status:** Accepted (2026-12-27, by the owner, «Make the account automatically check for usage so that I can see it in the main dashboard»). They left the interval and what happens in each case below to the
  agent that built it, and have not read those choices yet.
- **Date:** 2026-12-27
- **Decided by:** the owner that it is done; an agent how. Changes what an account's card says from mid-way (H-14, AC-1: the fuller of its two limits) to both limits, on the owner's «on mobile I want to see the percentages highlighted».

## Context
- Usage was read in two ways (`packages/claude/src/usage.ts`): a session's statusline, which has figures only once that session got an answer, and `/usage` in a hidden session, only when somebody asked (`AccountBook.probe`). An account nobody worked on said nothing,
  or a figure of hours ago; its five hours are over after five hours, and the page then rightly shows none (`packages/protocol/src/usage.ts`).
- The reading types `/usage`, reads the panel off the screen and closes it (`packages/node/src/daemon/probe.ts`). No prompt is sent, so no token is spent, and no credential is read (P-3): the official `claude` asks for its own account (P-4).
- It takes some seconds and one `claude` process. Each one put about eight events on the timeline.
- A `/usage` panel tells a reset in words, not as a time. Where nothing else told it, an account out of usage is called ready after a guessed hour (`depletedUntil`).

## Decision
1. **The node does it** (`packages/node/src/daemon/usage-clock.ts`, its rules in `packages/node/src/accounts/schedule.ts`), through the reading that was there. The accounts are on its computer, and it goes on while the hub is away: the hub hears of it with the next link.
2. **Every 15 minutes** for each account (`FLEET_USAGE_CHECK_MS`; `0` turns it off), one account at a time on a computer, the longest waiting first. That is a twentieth of the five-hour window: a figure is never far behind. Four accounts cost a computer
   16 short processes an hour. The owner's own «Check usage» counts as one. A node that starts again goes by the account's record.
3. **An account at work is read all the same,** in a session of its own: no session there is touched, typed into or waited for. Its statusline goes on telling in between.
4. **Out of usage, it is read as often.** Still used up, the guessed hour begins anew, so it is not called ready in between. With usage left it is ready at once, but only where its own figures had it used up. One that a notice of Claude Code's stopped below 100%
   may be at a limit no figure is about (a model's own): it waits for its reset time, as before, or for the owner's own check.
5. **Not read:** an account that needs a login, or whose login is not known yet; one with a login open, or with a hidden session of Fleet's own still running, so one that would not end is never joined by a second. Logged in, or logged in as somebody else, it is read within 15 seconds; the figures of the login before are dropped at once, and that they were used up with that reading, or at once where Fleet saw it logged out in between.
6. **A computer that is off reads nothing.** The page keeps the last figure until its window is over, and says when it was read.
7. **A failure** (no network, a panel that does not come, a changed screen) is tried again after 15, 30 and then every 60 minutes. The first of a row is said on the timeline (`account.usage.unread`), and each asks `claude auth status`, so a login that ran out shows as one, which only the owner can mend.
8. **It is on no timeline, and leaves no conversation.** What such a session does is sent as no event. What it finds is: an account out of usage, or back. A transcript that Claude Code kept under its id is deleted, as a reader's is.
9. **It never stands in the owner's way:** an account they remove meanwhile has its reading ended first.

## Alternatives rejected
- **The hub asks each node:** a second clock over the network, that stops with the hub, for something only the node can do.
- **Only accounts without a session at work:** a statusline can repeat an old figure, and says nothing of what the owner used elsewhere.
- **Every five minutes:** three times the processes for a figure that moves by a few percent. **Every hour:** a fifth of the five-hour window can go by unseen.
- **Asking Anthropic's usage address with the account's token:** P-3 and P-4 forbid it.

## Consequences
- With `FLEET_USAGE_CHECK_MS` at its longest, an hour, the guessed hour can end some seconds before the next reading: such an account is then called ready for that moment.
- For some seconds a check takes memory: a computer at the owner's memory limit can refuse a new worker meanwhile, and says it is a short check of Fleet's own. An update of the node waits for it to end.
- A statusline drawn again by an idle session can put an older figure over a newer reading, until the next one: 15 minutes at most.
- The figures depend on Claude Code's `/usage` screen. Where a new version draws it otherwise, the page says the reading is old, and the timeline that it failed.
- Where the panel shows no «Current session», no five-hour figure is made up, and one from before is dropped unless its end is known and still to come: the page shows «—».
- Whether Claude Code also puts `/usage` in the prompt history of the account's folder was not looked at on a real one; Fleet does not touch that file.

**Wrong if:** an automatic check typed anything but `/usage`, or left a transcript in the account's folder, or an account that is logged in on a computer that is on says «read» more than an hour ago with no `account.usage.unread` on the timeline.
