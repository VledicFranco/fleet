// The decision cards' routes (H-9, docs/spec.md «Decision cards»): a card is made with the owner's credential, for whom
// they name, or with the supervisor's, and then it is Lysica's own (V-8): whose it is the credential says, never the request. Only
// the owner answers one. Anyone with a credential reads one back, the supervisor with whether it is hers (`forYou`). A card of hers does
// not pass the provenance gate: what the gate would do is ask the owner, which is what a card does.
import type { CardDesk } from '../cards/index.ts';
import { HttpError } from '../errors.ts';
import { str } from './common.ts';
import type { Router } from './router.ts';

export function cardRoutes(r: Router, cards: CardDesk | null): void {
  const desk = (): CardDesk => {
    if (!cards) throw new HttpError(503, 'decision cards are not running on this hub');
    return cards;
  };
  r.route('POST', '/api/cards', (c) => {
    const { sessionId, ...card } = c.body;
    if (c.actor === 'supervisor') {
      if (sessionId !== undefined) throw new HttpError(403, 'a card of yours is asked for yourself: only the owner asks one for another session');
      return desk().askAsLysica(card);
    }
    return desk().ask(card, c.actor, sessionId === undefined ? undefined : str(sessionId, 'sessionId'));
  });
  r.route('GET', '/api/cards', () => ({ cards: desk().list() }));
  r.route('GET', '/api/cards/:id', (c) => desk().read(c.params[0], c.actor));
  r.route('POST', '/api/cards/:id/answer', (c) => desk().answer(c.params[0], c.body.option, c.actor), true);
}
