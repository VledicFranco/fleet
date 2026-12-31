// The decision cards' routes (H-9, docs/spec.md «Decision cards»): a card is made with the owner's credential, for whom
// they name, or with the supervisor's, and then it is Lysica's own (V-8): whose it is the credential says, never the request. Only
// the owner answers one. Anyone with a credential reads one back, the supervisor with whether it is hers (`forYou`). A card of hers does
// not pass the provenance gate: what the gate would do is ask the owner, which is what a card does. One that says which act it asks leave
// for (`act`, H-10) may not be asked at all: where a standing rule of the owner's covers it, the act is done, and that passes the gate.
import { CARD_LIMITS, CardAct, type AskedCard, type DoneUnderRule, type NewDecisionCard } from '@fleet/protocol';
import type { CardDesk } from '../cards/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { readProposal, ruled, type RuleDesk } from '../standing-rules/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { guard, str } from './common.ts';
import type { Ctx, Router } from './router.ts';
import { held, rulesOf } from './rules.ts';

export function cardRoutes(r: Router, hub: Hub, cards: CardDesk | null, rules: RuleDesk | null): void {
  const desk = (): CardDesk => {
    if (!cards) throw new HttpError(503, 'decision cards are not running on this hub');
    return cards;
  };

  const TWO = '"worker" says something else than "act": the same session, the step "end" and the same option';
  /** The worker a new card of hers says it is about is one that runs, and no other than its act names: the owner reads it on the card, and Fleet learns from the answer (ADR-038). */
  const aboutOne = (worker: unknown, act: unknown): void => {
    const w = worker as NewDecisionCard['worker'], a = act as { kind?: unknown; session?: unknown; option?: unknown } | undefined;
    if (typeof w !== 'object' || w === null || typeof w.session !== 'string') return; // the card's own check says what is wrong
    const s = hub.sessions.get(w.session);
    if (s?.role !== 'worker' || s.state === 'exited') throw new HttpError(404, '"worker.session" names no worker that runs');
    if (a?.kind === 'session.stop' && (a.session !== w.session || w.step !== 'end' || a.option !== w.option)) throw new HttpError(400, TWO);
  };

  /**
   * Each workstream a card is written as about is there and open (V-17): of one that is over nothing is left to decide, and a number nobody has yet would hold back the first card about the one that gets it. Asked
   * where they would be written alone (`places`): a card she asks already is given back, also once its workstream is closed. All that is wrong is said at once.
   */
  const aboutOpen = (ids: unknown): void => {
    if (!Array.isArray(ids) || ids.length > CARD_LIMITS.workstreams || !ids.every((n) => Number.isSafeInteger(n) && n > 0)) return; // the card's own check says what is wrong
    const { closed, missing } = new Workstreams(hub.db).notOpen([...new Set(ids as number[])]);
    const said = [...missing.map((n) => `there is no workstream ${n}`), ...closed.map((n) => `workstream ${n} is closed`)];
    if (said.length) throw new HttpError(missing.length ? 404 : 409, said.join('; '));
  };

  /**
   * A card that asks leave to end one worker is about that worker, also where she did not say so (ADR-042): the owner then reads on it what the yes is to, and the hub asks no question of its own
   * about that worker beside it. Taken from what she sent, for an option the card has, and it is what her request is compared by: their yes to ending one worker is no yes to ending
   * another, though the words be the same. But a card she asks already that names no worker stands as she asked it: there they read no worker, and no second card asks them the same.
   * Whether that session is a worker that runs, the rule desk says before a card is made, in its own words (standing-rules/); a session of blanks is no name a card could carry. All
   * else is left as she asked it, and refused or asked as before.
   */
  const named = (card: Record<string, unknown>, act: unknown): Record<string, unknown> => {
    const a = CardAct.safeParse(act);
    if (card.worker !== undefined || !a.success || a.data.kind !== 'session.stop') return card;
    const { session, option } = a.data, options = Array.isArray(card.options) ? card.options as Array<{ id?: unknown } | null> : [];
    if (!session.trim() || !options.some((o) => o?.id === option)) return card;
    const { asked, names } = desk().lookUp(card);
    return asked && !names ? card : { ...card, worker: { session, step: 'end', option } };
  };

  /** A card of hers that names its act: done under a rule that covers it and where she may do it, else asked, with the rule she drafted from it. */
  const askOrAct = async (c: Ctx, asked: Record<string, unknown>, act: unknown, rule: unknown): Promise<AskedCard | DoneUnderRule> => {
    const p = readProposal(act, rule);
    // An act that moves money makes it a card that does, whatever the card says: refused as one (H-11).
    const card = p.act.kind === 'money' ? { ...asked, money: true } : asked;
    const { options, asked: already, answered } = desk().lookUp(card);
    const yes = options.find((o) => o.id === p.act.option);
    if (!yes) throw new HttpError(400, `not an act: "act.option" must be one of ${options.map((o) => o.id).join(', ')}`);
    // Beside a card she asks already too, her word about one worker never stands with an act that ends another: their yes there is to ending the one it names (ADR-042).
    const about = asked.worker as { session?: unknown } | null | undefined;
    if (already && p.act.kind === 'session.stop' && typeof about?.session === 'string' && about.session !== p.act.session) throw new HttpError(400, TWO);
    // What the owner said to this very question comes before any rule: a no to it is one about the worker she names now too.
    if (answered) rulesOf(rules).heed(answered, p.act, yes.label);
    // What she asks already is the owner's to answer, or answered: no rule goes past them.
    const went = already ? {} : await rulesOf(rules).act(p.act, held(c), (s) => { guard(hub, c, s, 'act', 'kill'); });
    if ('done' in went) return went;
    const made = desk().askAsLysica(card, !ruled(p.act));
    return { ...made, ...rulesOf(rules).drafted(made, p), ...went };
  };

  r.route('POST', '/api/cards', (c) => {
    const { sessionId, act, rule, ...asked } = c.body;
    if (c.actor === 'supervisor') {
      if (sessionId !== undefined) throw new HttpError(403, 'a card of yours is asked for yourself: only the owner asks one for another session');
      const card = named(asked, act);
      // One she asks already stands as it is, also where its worker ended since: so she gets its answer (two workers named beside it: askOrAct). What she said of the worker herself is
      // checked here; what the hub took from the act, by the rule desk.
      const { asked: already, places } = desk().lookUp(card);
      if (!already) aboutOne(asked.worker, act);
      if (places) aboutOpen(asked.workstreams);
      return act === undefined && rule === undefined ? desk().askAsLysica(card) : askOrAct(c, card, act, rule);
    }
    if (act !== undefined || rule !== undefined) throw new HttpError(400, 'only a card of Lysica\'s names an act or drafts a rule');
    aboutOpen(asked.workstreams);
    return desk().ask(asked, c.actor, sessionId === undefined ? undefined : str(sessionId, 'sessionId'));
  });
  r.route('GET', '/api/cards', () => ({ cards: desk().list() }));
  r.route('GET', '/api/cards/:id', (c) => desk().read(c.params[0], c.actor));
  r.route('POST', '/api/cards/:id/answer', (c) => desk().answer(c.params[0], c.body.option, c.actor), true);
}
