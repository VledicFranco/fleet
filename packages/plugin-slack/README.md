# @fleet/plugin-slack

Who waits for the owner's answer in their Slack workspaces: direct messages, mentions and the threads they are in, on one
card for each workspace, without opening Slack.

## Interface
- `.`: `manifest`, data only, with the Slack app the owner creates for it (a link that opens Slack's form filled in).
- `./hub` (`@fleet/plugin-slack/hub`): the plugin. One connection per workspace, with one secret: the user token of that app.
  The card, «Seen», «Summarise», `slack_digest` and `slack_summarise` are the ones every chat plugin has
  (`@fleet/plugin-kit/chat`).

## Boundary
- It only reads. The app asks for ten user scopes, all `:read` or `:history`, so its token cannot post, react, mark as read
  or change anything. The one exception is its own end: removing the connection revokes the token (`auth.revoke`).
- **What the token could do beyond what this reads:** it reads as the owner. Whoever held it could read every direct message,
  private channel and public channel of the workspace the owner can open, back to the beginning, and everybody's profile
  (without addresses). It does not expire by itself. It stays in the vault, closed to agents.
- The app is made in the workspace it reads. Slack lets an app used outside its own workspace read one history a minute, which
  is not enough; so each workspace has its own app. A workspace may want an administrator to approve it.
- It keeps the messages that say who waits, the owner's last answer in each place and what came after it, for seven days at
  most. What apps say, and what others in a channel say to each other, is read and dropped. One line a reader wrote about who
  waits is kept for a month.

## Ports
`@fleet/plugin-kit`'s context only: `fetch` to `slack.com`, the secret `token`, and, beside the kit's two for «Seen» and the
summaries, five collections of state: `account` (who the token stands for, with a fingerprint of the token), `places` (how far
each conversation was read, and what of it was not), `threads` (the ones followed), `people` (names, asked again after a week,
forgotten after a month) and `groups` (the user groups, asked once a day).

## Domain
Somebody **waits** when the last word in a direct chat is theirs; or when, in a group or a channel, they named the owner or a
user group they are in, or answered in a thread the owner started or wrote in. `@here`, `@channel` and `@everyone` name
nobody. An answer, a reaction or «Seen» ends it. Apps never wait; a person who writes through an app does.

In a group or a channel every message in the open is the first of a thread of its own, also before anybody answers it: two who
ask wait apart, and what was seen or answered stays so when others go on in its thread. In one thread each person waits apart
too: somebody's «+1» never hides another's question. What the owner says in a thread answers all in it, and what they say in
the open all that was asked in the open before. «Seen» reaches the last message the card shows; what is read only later waits,
however long ago it was written.

Slack has no «what is new» for an app, so a **round** (every three minutes) asks each conversation in turn, with about 40
calls for conversations, 20 for threads and 40 for names:
- the never read first, then the direct ones, then the channels; where they do not fit they take turns, more often where
  somebody waits or something was said lately. A workspace of 150 is read whole within a quarter of an hour; after that a
  lively direct chat is read about every six minutes, a lively channel within a quarter of an hour, a silent one within the
  hour. With 500 that is three to four times as long.
- from a day before the last message seen, since only a thread's first message tells of new replies; once an hour from a week
  ago, since the owner may join a thread that is days old; and from the first message that waits, since a reaction or a
  deletion shows only on the message itself. At most 600 messages in one go: what is left is read in the next rounds.
- the threads the owner is in, was named in or follows, and those of which Slack does not say; each also by itself, for two
  weeks after its last reply, as is what the owner wrote in a channel, whose first answer may come days later. At most 1000,
  those with a reply to read or where somebody waits before the rest. Those two kinds and those nothing is known of take
  turns, so none keeps the others out.

The card says how many conversations a round read, and what is not known yet: those still to read (also after three hours
without a read, as in the morning), read only in part or refused, and threads still to read. While there are any it never says
that nobody waits, only that nobody does in what was read, and Lysica's digest says `whole: false`; so it does, with why, once
the login ended or Slack does not answer. A round Slack cuts short keeps what it read, and the next begins
with the rest; one conversation Slack refuses, or whose answer is too large, does not stop the others.

What it cannot see, or sees late: a thread the owner joined, or was first named in, when it was more than a day old, is found
within the hour (in three or four with 500 conversations); where its first message is more than a week or 600 messages back, not at all. Where more than 600 messages
came after one that waits, not that it was answered by a reaction or in its thread («Seen» ends it).

## Inside
`src/hub/`: `api.ts` (Slack's calls, errors and shapes), `text.ts` (its markup as plain words), `plan.ts` (what a round reads;
pure), `model.ts` (its messages as the kit's; pure), `memory.ts` (what is remembered between rounds), `round.ts` (one round),
`cards.ts` (the card and what it says was read; pure), `index.ts` (the plugin).

## Verification
`npm test` here: the kit's suite and the rules above, against a small Slack of the tests' own (`src/hub/workspace.testkit.ts`);
and `truth.test.ts`, weeks made up at random in which who waits must be exactly who waits in the whole workspace.
The canvas and the end-to-end suite use the stand-in in `packages/fake-providers/src/slack.ts`. Neither has met the real Slack.

## Observability
One line a round in the hub's log, counts only: conversations read and in all, what is still to read, refusals, chats with apps,
messages kept. A failure is logged by its name and Slack's own code.

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md). Slack's own:
[users.conversations](https://docs.slack.dev/reference/methods/users.conversations),
[conversations.history](https://docs.slack.dev/reference/methods/conversations.history),
[conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies),
[rate limits](https://docs.slack.dev/apis/web-api/rate-limits).
