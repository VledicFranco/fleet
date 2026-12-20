# @fleet/plugin-board

Lysica's board: the cards she pins on the owner's canvas (a result, a plan, figures, a list with links), so that what is
worth seeing again has a place and not only a sentence in the chat.

## Interface
- `.`: `manifest`, data only.
- `./hub` (`@fleet/plugin-board/hub`): the plugin. Her tools are `board_pin` (the same id replaces), `board_unpin` and
  `board_list`; the owner's button on every card is «Take off».

## Boundary
- It reads nothing from outside: no host, no secret, no setting. It is one connection that is always there.
- A line's link may go to any https address (the manifest's `links` is `*`): Lysica chose it. Another is left out of its
  line, and `board_pin` answers with which lines those were (`linksLeftOut`).
- A card cannot say `needs-you` by itself: a line of it must (`needsOwner`), so it shows in the tray as well.
- Everything on the board was written by a model. The page marks a card's text block so, not its title, figures or lines. It
  cannot show a QR or a pairing code (the kit's `checkCards` refuses them here).

## Ports
`@fleet/plugin-kit`'s context only: `state('cards')` holds the cards, because nobody could give them again.

## Domain
A pinned card has an id of her choosing, a state (quiet, working, done or broken), and at most a text, six figures, a progress
bar and fifty lines. Words that are too long are cut; an icon or a date that does not fit is left out. At most 30 cards: past
that, only replacing one works. With `days` (1 to 365) it takes itself off: from then on it is not drawn, listed or counted.

## Inside
`src/hub/pinned.ts` (what she may send, how it is kept and drawn; pure) and `src/hub/index.ts` (the plugin).

## Verification
`src/hub/hub.test.ts`: the kit's suite, and pinning, replacing, running out, the limit.

## Observability
The hub audits each call of her tools by its name (`audit.plugin.tool`) and each «Take off» (`audit.plugin.act`), without the
card's id or a word of it.

## Documentation
[ADR-017](../../docs/decisions/ADR-017-mission-control-and-plugins.md).
