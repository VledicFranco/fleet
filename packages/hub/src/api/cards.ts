// The decision cards' routes (H-9, docs/spec.md «Decision cards»): a card is made and answered with the owner's credential
// only; who else may make one is task V-8's to decide. Anyone with a credential reads one back, the supervisor with whether it
// was asked for her (`forYou`).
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
    return desk().ask(card, c.actor, sessionId === undefined ? undefined : str(sessionId, 'sessionId'));
  }, true);
  r.route('GET', '/api/cards', () => ({ cards: desk().list() }));
  r.route('GET', '/api/cards/:id', (c) => desk().read(c.params[0], c.actor));
  r.route('POST', '/api/cards/:id/answer', (c) => desk().answer(c.params[0], c.body.option, c.actor), true);
}
