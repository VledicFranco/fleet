# ADR-058 · A plan that Claude Code refuses is an account out of usage with no end, and only the owner can mend it

- **Status:** Accepted 2026-12-31 by Lysica, on the owner's word of 2026-12-22 to take the product decisions for them. It amends
  [ADR-047](ADR-047-every-accounts-usage-is-read-by-itself.md) (4): there is one more thing that makes an account unusable, and its own readings end that too.
- **Date:** 2026-12-31
- **Decided by:** an agent, on a defect seen on the live page that day.

## Context
- Seen live: four turns in a row of Lysica's each came back with `Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)`.
  Her line said «Ready for orders», her account was `ready`, its last figures were seven days old, two other accounts on her computer had more than half their week left, and Fleet went on typing notes that each came back.
- Fleet knew two things that stop an account: no login, and no usage left. This is neither: it is logged in, and no hour ends it.
- The installed program (2.1.356 to 2.1.358, its strings read, never run for this) has two more such refusals: of an organization's plan or a seat in it, and of a plan without Claude Code. All three stand whole before a ` · `, with an address of Claude's behind it.
- What `/usage` draws for such an account was not seen, nor which `error` its `StopFailure` has.

## Decision
1. **One kind of «cannot be used now», with its reason.** The account is `depleted` with `depletedUntil: null`, and the words of the refusal are its `depletedReason`; the session that was told is `limited`, with those words. There is no new state and no new field. Who needs the difference asks one rule, `accountRefused` or `planRefused` (`packages/protocol/src/plan.ts`).
   Rotation, the pick of an account, Lysica's start, the session caps and what is typed into a session therefore treat it as they treat every account out of usage, and an older hub, node or page shows it as one without a time.
2. **Only the `StopFailure` hook tells it, and only by its whole words.** The screen does not: what a tool printed and what somebody pasted can stand exactly where Claude Code draws a refusal, and a false one would take an account away with no hour that gives it back. (A limit notice is still read off the screen: that one ends by itself.)
3. **No end is made up.** It is over once a reading of `/usage` brings figures (its own too, as every account is read, ADR-047), once a turn that began on that account after the refusal ends well, or once somebody else logs in there. A reading that brings no figures, whatever its screen says, the same login again and a status line change nothing.
   A second refusal of an account that is refused is not told again. What a reading does with such an account, and with any other (ADR-047, 7; `packages/node/src/daemon/probe.ts`):

   | The page has | not refused | refused for its plan |
   |---|---|---|
   | figures of now | they are taken | they are taken, and it is `ready`; at 100 % it is out of usage |
   | older figures alone, whether it still asks for newer ones or could not refresh them | none is taken; the reading says which it was | the same, and it stays refused |
   | that it is told to wait, with older figures or without | it says so and until when, and is asked by nobody before that | the same, and it stays refused |
   | nothing: no page, no figure on it, its first still loading | the reading says which it was | «Claude Code shows no usage for this account, whose plan it refused. A payment can take a few minutes to count: check again then»; it stays refused |

4. **It waits for the owner, once per account.** Its card on the map is amber and says «plan ended or unpaid»; the tray counts it as one thing, with a link to Claude's own billing page. Sessions that stopped on it are not counted beside it, as what mends one mends all. Fleet opens no such page and pays nothing. The link is one of three that are in the code: no address is taken from what a session brought.
5. **Lysica does not say that she is ready** where her account is refused and no other on her computer can take her on: her line says why. Where another can, she moves there and nothing about her is amber.
   One case it does not see: where the owner caps an account's sessions (`FLEET_MAX_SESSIONS_PER_ACCOUNT`, off by default), the hub leaves out the accounts that are full too, and the page is not told which are. If each other one with usage left is full, her line says that she is ready until an order comes back.
6. **Nothing is typed into a session that would be refused,** also one at rest whose account another session found refused, unless another account could take it on: there the note goes in, comes back once, and moves a session that changes accounts by itself. Any other then waits there for a hand, as one out of usage does, and the tray offers the move.
   That is about notes alone. It is nothing on its way into the session: a standing rule of the owner's (ADR-030) ends an idle worker there as on any account.

## Alternatives rejected
- **A status of its own (`refused`):** every place that asks for `ready` or `depleted`, in three packages and in older releases of each, would have to learn it, for what one rule on the reason tells.
- **A field `planEnded` on the account:** the reason says it already, and two that can disagree are worse than one.
- **An hour after which it is tried again:** a guess, and each try is a turn of the owner's that comes back.
- **To read it off the screen as the limit is:** above (2).
- **A card for each session that stopped there:** the live tray would have asked the same thing as often as there were sessions.

## Consequences
- An account that was paid for is back at the next reading that works. Readings that fail are apart by up to an hour (ADR-047, 7): «Check usage» does it at once, and where it brings no figures, as Claude's own words expect just after a payment, it says to check again in a few minutes. Where its page was told to wait nobody can ask it before that time (ADR-047, 7), half a day at most, the owner neither: a turn of theirs on it that goes through ends the refusal before that.
- A computer that goes back to a release from before this while an account is refused calls it out of usage, with no time, and its own readings do not take it back unless its last figures were at 100 %: once it is paid for, press «Check usage» on it.
- A session that stopped where no other account was free is not started again by itself when one is: as out of usage today, somebody has it go on.
- Should `/usage` draw figures for an ended plan, each reading makes the account `ready`, and the next turn there refuses it anew. Then the rule of (3) must ask more of a reading.
- Claude Code in other words, or in another language, is told as any failed turn, as before this.
- A session at rest on a refused account keeps her line open: a turn that goes through is one of the things that end it.

**Wrong if:** an account is called refused though no `StopFailure` brought one of those refusals whole; or a refused one is picked for a session while another there is ready; or the tray counts one refused account twice; or Lysica's line says «Ready for orders» while her account is refused and none there can take her on, the cap of (5) aside; or a standing rule spares an idle worker only because its account is refused.
