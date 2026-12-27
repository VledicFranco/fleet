// The decision cards' routes (H-9, docs/spec.md «Decision cards»): a card is made with the owner's credential, for whom
// they name, or with the supervisor's, and then it is Lysica's own (V-8): whose it is the credential says, never the request. Only
// the owner answers one. Anyone with a credential reads one back, the supervisor with whether it is hers (`forYou`). A card of hers does
// not pass the provenance gate: what the gate would do is ask the owner, which is what a card does. One that says which act it asks leave
// for (`act`, H-10) may not be asked at all: where a standing rule of the owner's covers it, the act is done, and that passes the gate.
import type { AskedCard, DoneUnderRule, NewDecisionCard } from '@fleet/protocol';
import type { CardDesk } from '../cards/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { readProposal, ruled, type RuleDesk } from '../standing-rules/index.ts';
import { guard, str } from './common.ts';
import type { Ctx, Router } from './router.ts';
import { held, rulesOf } from './rules.ts';

export function cardRoutes(r: Router, hub: Hub, cards: CardDesk | null, rules: RuleDesk | null): void {
  const desk = (): CardDesk => {
    if (!cards) throw new HttpError(503, 'decision cards are not running on this hub');
    return cards;
  };

  /** The worker a card of hers says it is about is one that runs, and no other than its act names: the owner reads it on the card, and Fleet learns from the answer (ADR-038). */
  const aboutOne = (worker: unknown, act: unknown): void => {
    const w = worker as NewDecisionCard['worker'], a = act as { kind?: unknown; session?: unknown; option?: unknown } | undefined;
    if (typeof w !== 'object' || w === null || typeof w.session !== 'string') return; // the card's own check says what is wrong
    const s = hub.sessions.get(w.session);
    if (s?.role !== 'worker' || s.state === 'exited') throw new HttpError(404, '"worker.session" names no worker that runs');
    if (a?.kind === 'session.stop' && (a.session !== w.session || w.step !== 'end' || a.option !== w.option)) throw new HttpError(400, '"worker" says something else than "act": the same session, the step "end" and the same option');
  };

  /** A card of hers that names its act: done under a rule that covers it and where she may do it, else asked, with the rule she drafted from it. */
  const askOrAct = async (c: Ctx, asked: Record<string, unknown>, act: unknown, rule: unknown): Promise<AskedCard | DoneUnderRule> => {
    const p = readProposal(act, rule);
    // An act that moves money makes it a card that does, whatever the card says: refused as one (H-11).
    const card = p.act.kind === 'money' ? { ...asked, money: true } : asked;
    const { options, asked: already, answered } = desk().lookUp(card);
    const yes = options.find((o) => o.id === p.act.option);
    if (!yes) throw new HttpError(400, `not an act: "act.option" must be one of ${options.map((o) => o.id).join(', ')}`);
    // What the owner said to this very question comes before any rule: a no to it is one about the worker she names now too.
    if (answered) rulesOf(rules).heed(answered, p.act, yes.label);
    // What she asks already is the owner's to answer, or answered: no rule goes past them.
    const went = already ? {} : await rulesOf(rules).act(p.act, held(c), (s) => { guard(hub, c, s, 'act', 'kill'); });
    if ('done' in went) return went;
    const made = desk().askAsLysica(card, !ruled(p.act));
    return { ...made, ...rulesOf(rules).drafted(made, p), ...went };
  };

  r.route('POST', '/api/cards', (c) => {
    const { sessionId, act, rule, ...card } = c.body;
    if (c.actor === 'supervisor') {
      if (sessionId !== undefined) throw new HttpError(403, 'a card of yours is asked for yourself: only the owner asks one for another session');
      // One she asks already stands as it is, also where its worker ended since: so she gets its answer.
      if (!desk().lookUp(card).asked) aboutOne(card.worker, act);
      return act === undefined && rule === undefined ? desk().askAsLysica(card) : askOrAct(c, card, act, rule);
    }
    if (act !== undefined || rule !== undefined) throw new HttpError(400, 'only a card of Lysica\'s names an act or drafts a rule');
    return desk().ask(card, c.actor, sessionId === undefined ? undefined : str(sessionId, 'sessionId'));
  });
  r.route('GET', '/api/cards', () => ({ cards: desk().list() }));
  r.route('GET', '/api/cards/:id', (c) => desk().read(c.params[0], c.actor));
  r.route('POST', '/api/cards/:id/answer', (c) => desk().answer(c.params[0], c.body.option, c.actor), true);
}
