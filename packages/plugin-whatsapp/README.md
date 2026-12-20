# @fleet/plugin-whatsapp

Who waits for the owner in WhatsApp, one card per number: people who wrote last, and groups where the owner was named or
answered. Read only, as one more linked device of the owner's phone.

## Interface
- `@fleet/plugin-whatsapp`: `manifest`, data only, with the risk the owner has to accept.
- `@fleet/plugin-whatsapp/hub`: the plugin. Lysica's tools are `whatsapp_digest` and `whatsapp_summarise`; the owner's
  buttons are «Seen», «All seen» and «Summarise» (all the chat kit's). A direct chat opens in WhatsApp through `wa.me`, when
  WhatsApp has told its number.

## Boundary
- **It is against WhatsApp's terms.** There is no official way to read one's own chats, so this is an unofficial client
  (Baileys) linked as WhatsApp Web is. WhatsApp can limit or ban the number for it. Nothing is linked before the owner
  ticks that they accept this.
- **It never writes.** No tool, button or line of the adapter sends a message, reacts, marks a chat as read, shows the owner
  on line or changes a chat, and a test holds it to that. What the protocol itself needs still goes out: that a message
  was delivered, keys, and requests to the owner's own phone. One thing the library does by itself: when it learns the
  owner's name, just after linking, it tells WhatsApp, which may take that for being on line. Once the last days are in,
  the connection is opened again, saying that nobody looks.
- **What its keys could do beyond that: everything.** WhatsApp has no read-only device. Whoever holds the keys of this one can
  read what arrives and write in the owner's name until it is unlinked. They lie in `fleet.db`, sealed with a key that is in
  the vault and closed to agents; the device's process holds them in memory only.
- The owner ends it by removing the connection, which takes Fleet off the phone's linked devices (best effort), or on the
  phone, under Linked devices. WhatsApp itself unlinks it when the phone has been off line for about two weeks.
- No picture, voice message or file is fetched: a word stands for them. Statuses, channels and bots are
  not opened at all. What somebody sends to a broadcast list waits in the direct chat with them, as on the phone.

## Ports
- `@fleet/plugin-kit`'s context: `state` for the keys and for what was said, which WhatsApp sends once; `child` for the
  device. No host, no secret field.
- **`src/adapter/`**, run by `ctx.child` as a process of its own, reaches WhatsApp. The context cannot: the link is a socket
  that stays open, with a cipher whose keys change at every message, and `ctx.fetch` makes single requests. The process has
  none of the hub's settings or secrets, and Node lets it read this release's code and nothing else. Node also runs it without
  tsx, so the adapter is TypeScript that can be erased (no parameter properties, no enums), and what it takes from
  `src/wire.ts` is types only.

## Domain
- **Linking.** Not linked, the card waits for the owner with a code to scan, new every twenty seconds or so, or with one to
  type on the phone, for an owner who has Fleet open on that very phone. After three rounds that nobody takes it stops and
  asks to be reconnected. Nothing is kept of a device before a phone accepts it.
- **Then the phone sends the last days**, which takes some minutes. Until they are in, the card says so and Lysica's tools say
  that the account was not read: neither says that nobody waits. The same after linking again. If nothing more of them
  comes for four minutes, what came is taken for all.
- **Who waits** is the chat kit's rule. In a direct chat: whoever wrote last, unless the owner reacted. In a group: who named
  the owner or answered them; `@all` does not count. A silenced or archived chat counts as a group does. What was written
  before «Seen» and came only after it (a computer asleep, a lost connection) still waits.
- **What is kept**: seven days, the newest sixty messages of each chat, cut at 600 characters; while it runs, what is older is
  forgotten within half an hour. On the card each chat may hold fewer, its newest, when there are more than two thousand
  in all. Of a group only what is the owner's or meant for them: the rest, and who said it, is dropped in the device's
  process. Names, and which two ids are one person, are kept for everybody the phone tells of.
- **Names** are the ones the owner saved. `~Name` is what a person calls themselves, as in WhatsApp, also where a message names
  them, so a stranger called «Mum» is not taken for her. A username is not shown.
- WhatsApp knows a person by a number and by a hidden id (`@lid`). Both are one conversation from the moment it says so, and
  what the owner had seen stays seen.
- **Whose words.** An edit or a message taken back counts when its own writer did it, or the owner; what a group's admin takes
  back stays. A message's id is its writer's to choose, so one that somebody else used already is left out. The library
  joins messages by id alone while it gathers them: the adapter hears them before that.
- A message of a group that names the owner only since it was edited waits from the edit on.
- After a restart WhatsApp's encrypted edits of older messages cannot be opened: the card keeps the first wording, and one that
  names the owner only since such an edit is not seen.
- **Keys.** The device says a key is kept only when the hub has it on disk, so a message WhatsApp was told had arrived can
  always be opened. What was said goes at most once a second; asked to close, the device first hands over what
  it still has, so only a hub that is killed can lose the last second of messages.
- **When the link ends.** Lost: it comes back by itself, later each time, about five minutes apart at most. Unlinked from the
  phone: its keys are dropped and the owner is asked to link again. Only WhatsApp's own word counts for that: a proxy or a
  hotel's portal that refuses the connection is a lost connection. Taken over by another process with the same keys: tried again
  later. Number limited, or this client no longer taken: said so, and left alone.

## Inside
- `src/wire.ts`: all that the two halves say to each other.
- `src/hub/`: `link.ts` (starts the device, keeps its keys), `keep.ts` (what is on disk, many small things to a row),
  `book.ts` (who is who and what was said; pure), `cards.ts` (the pairing card and the chat's; pure), `index.ts` (the plugin).
- `src/adapter/`: `link.ts` (the process, and the only file that touches the library), `session.ts` (a device's life),
  `rejoin.ts` (what each end means; pure), `keys.ts` (the key store over messages), `ear.ts` (events into news), `read.ts`
  and `ids.ts` (one message, one id; pure), `outbox.ts` (at most one batch a second).

## Verification
`src/hub/*.test.ts`: the kit's suite, linking, keys, stopping, hostile words, unlinking. `src/adapter/*.test.ts`: each part
against a device without the library; `link.test.ts` runs the real process under the hub's flags against ports of this
computer where nobody listens, or somebody refuses, and the library's own event buffer. The stand-in, `whatsapp` in
`@fleet/fake-providers`, links itself after four seconds.
**No test reaches WhatsApp**, so linking a real phone is checked by hand, by the owner.

## Observability
The hub logs `linked`, `news` with how many messages, keys that could not be kept, something the device said that is not one
of its messages, and whether the phone was told to let go of the link when the connection was removed. Never a number, a
name, a code or a word of a message; what the library prints is dropped.

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md).
