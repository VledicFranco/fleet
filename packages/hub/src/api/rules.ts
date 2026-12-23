// The standing rules' routes (H-10, ADR-030, docs/spec.md «Standing rules»): what stands and what is offered, the owner's yes or «Not
// now» to one offered on a card, and taking one back. Who grants the credential decides: the supervisor drafts a rule on a card of hers
// (cards.ts) and takes one back, and never grants, widens or renews one.
import type { HeldCredential } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { RuleDesk } from '../standing-rules/index.ts';
import type { Ctx, Router } from './router.ts';

export const rulesOf = (rules: RuleDesk | null): RuleDesk => {
  if (!rules) throw new HttpError(503, 'standing rules are not running on this hub');
  return rules;
};

/** What the caller holds, for the log of a rule. */
export function held(c: Pick<Ctx, 'credential'>): HeldCredential {
  if (!c.credential) throw new HttpError(401, 'not logged in');
  return c.credential;
}

export function ruleRoutes(r: Router, rules: RuleDesk | null): void {
  r.route('GET', '/api/rules', () => rulesOf(rules).list());
  r.route('POST', '/api/cards/:id/rule', (c) => {
    if (typeof c.body.grant !== 'boolean') throw new HttpError(400, 'grant must be true or false');
    return c.body.grant ? rulesOf(rules).grant(c.params[0], c.body.words, held(c)) : rulesOf(rules).decline(c.params[0], held(c));
  }, true);
  r.route('POST', '/api/rules/:id/take-back', (c) => rulesOf(rules).takeBack(c.params[0], c.actor, held(c)));
}
