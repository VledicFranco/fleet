# @fleet/plugin-github

What waits for the owner on GitHub, one card per account: reviews asked of them, their own pull requests that are stuck or
ready to merge, and the issues assigned to them.

## Interface
- `@fleet/plugin-github`: `manifest`, data only.
- `@fleet/plugin-github/hub`: the plugin. Lysica's tool is `github_waiting`; the owner's buttons are «Not now» on what waits
  and «Wait for me again» on what they quieted. Every line opens the thing itself on github.com.

## Boundary
- It only reads: one constant GraphQL query, with no mutation in the package (a test holds this). It cannot comment,
  approve, merge or assign.
- **What the token could do beyond that** is the owner's choice on GitHub. The form's link asks for a fine-grained token with
  *Pull requests*, *Issues* and *Commit statuses* at read-only (*Metadata* comes by itself): it can change nothing, but it
  could also read every comment and description in the repositories it covers, and in every public one, as any such token
  does. A fine-grained token covers one owner (the account or one organization), so each owner is a connection. A classic
  token would cover them all, but the scope it needs for private repositories (`repo`) also writes code and merges.
- Removing the connection forgets the token here. It stays valid at GitHub until the owner deletes it there or it runs out.
- It does not see notifications, mentions, discussions or code.

## Ports
The context of `@fleet/plugin-kit` only: `fetch` to `api.github.com`, the secret `token`, and `state('not-now')` with what
the owner quieted, which GitHub could not give again.

## Domain
Every three minutes it asks for open things in repositories that are not archived, at most 200 of each kind. What is waiting
is decided by code, from GitHub's own states:

| It waits (`needs-you`) | It does not |
|---|---|
| a review that names the owner | a review asked of a team of theirs (quiet; on their own work, left out) |
| their pull request has conflicts, failed checks or changes requested | its checks are running, or GitHub has not yet said whether it merges (working) |
| it is approved or needs no approval, merges, and its checks passed or it has none: «Ready to merge» | it is a draft, or it is not approved, and a branch rule asks for that, or somebody was asked to review it or did (quiet) |
| it is approved and its checks could not be read: said so, and never «ready» | it needs no approval and its checks could not be read: said so (quiet), and the card is «not known» |
| | it is approved in a project where the owner may not merge: «for them to merge» (quiet) |
| | another card of the same login has it already (quiet): two tokens both read what is public |

- Where no branch rule decides on reviews, GitHub gives no decision: the reviews of people who can write there decide. Where
  nobody was asked for one or gave one, with comments alone too (a program's does not count), **no approval is needed**: nobody can approve their own pull request, so in a
  repository of the owner's alone it waits for the owner and for no one else.
- While GitHub works out whether a pull request merges, what it last said stands.
- **«Not now»** lasts until the item changes: a push, a comment or a new reason brings it back. What GitHub would not say for
  one read is no change. Pressed on a card older than the last read, it quiets nothing: the reason may be a new one. A choice
  about something that is gone is forgotten after 60 days.
- **A part GitHub refuses is said, never shown as nothing.** It answers 200 with what it can give and a list of errors: the
  card's coverage names what is missing, and with nothing waiting the card is «not known», not quiet. Lysica's tool says
  `whole: false`, and also, with why, of an account whose login ended or that does not answer. So it is when a list
  is longer than was read, checks were not shown, or an organization was left out for want of single sign-on. A repository
  the token does not cover is no error there, only absent: so the coverage begins with «What this token reaches».
- A refused token asks the owner for a new one. A limit (a 403, a 429, or a 200 with a rate-limit error) waits for as long as
  GitHub says, or a minute.

## Inside
`src/hub/api.ts` (the query, its answers and refusals), `src/hub/model.ts` (what is kept, and who waits; pure),
`src/hub/cards.ts` (the card and the tool's answer; pure) and `src/hub/index.ts` (the plugin, «Not now»).

## Verification
`src/hub/hub.test.ts`: the kit's suite with hostile titles, names and repositories, and a test for each rule above. The
stand-in, `github` in `@fleet/fake-providers`, reads the query as GitHub does and has its own test.

## Observability
Each request logs `read` with its page, what it cost, how much of the hour's limit is left and how many errors came with it.

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md). GitHub's own:
[limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api),
[fine-grained tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
