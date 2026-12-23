// The desk of the owner's standing rules (H-10, ADR-030): what a card of Lysica's proposes, what the owner is offered once they answered
// it, their grant by the very words, the acts done under it, and taking it back. The act is the hub's own, from its own records: a
// request names a worker, and nothing else in it counts. Everything is read from the hub's file at the moment it is needed (ADR-016), so
// a rule taken back holds for the next act whichever hub took it. It acts only between `serve` and `standby`. Why: README.md.
import {
  DEFAULT_DOMAIN, type Actor, type AskedCard, type CardAct, type DecisionCard, type DoneUnderRule, type DraftSaid, type FleetEvent, type HeldCredential,
  type HubToBrowser, type NewFleetEvent, type RuleLimit, type RuleOffer, type Rules, type RuleWhy, type SessionInfo, type StandingRule,
} from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noteRefusal, outcome, type Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import { declinedLately, readKept, ruled, RULES, spent, standingFor, stands, usedLately, whyAsk, type Kept, type Proposal } from './rules.ts';
import { ruleWords } from './words.ts';

/** What it asks of the decision cards (parts.ts binds the card desk): it never writes one. */
export interface RulePorts {
  /** The card by this id, or null when none is kept. */
  card(id: string): DecisionCard | null;
  /** Whether a card of this session's own waits, for the owner or for the session to hear. */
  waits(sessionId: string): boolean;
}
export interface RuleDeskOptions { tickMs?: number; now?: () => number }

const about = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });
const nobody = { sessionId: null, nodeId: null, accountId: null };

export class RuleDesk {
  private readonly state: FeatureState<Kept>;
  private readonly now: () => number;
  private readonly pages: (m: HubToBrowser) => void;
  private timer: NodeJS.Timeout | null = null;
  /** What the pages were sent last: they are told when it changes, also by time alone (an offer or a rule that ended). */
  private told = '';
  /** The acts whose computer has not answered yet, each by its rule: taken back meanwhile, it is said that they are on their way. */
  private readonly underWay = new Set<{ rule: string }>();
  private readonly onEvent = (e: FleetEvent): void => { if (e.kind === 'audit.card.answer') this.show(); };

  constructor(private readonly hub: Hub, private readonly port: RulePorts, private readonly o: RuleDeskOptions = {}) {
    this.state = hub.db.state('rules.standing', readKept);
    this.now = o.now ?? Date.now;
    this.pages = hub.browserChannel(() => ({ t: 'rules', ...this.list() }));
  }

  serve(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.o.tickMs ?? 60_000).unref();
    this.hub.bus.on('event', this.onEvent);
  }

  standby(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.hub.bus.off('event', this.onEvent);
  }

  /** Forgets what is spent, and tells the pages what time alone changed. Never throws. */
  tick(): void {
    if (!this.serving()) return;
    try {
      for (const [id, k] of this.state.all()) if (spent(k, this.now(), this.port.card(id)?.state === 'open')) this.state.delete(id);
      this.show();
    } catch (e) { console.error(`[fleet-hub] standing rules: ${e instanceof Error ? e.message : String(e)}`); }
  }

  // ================================================================== what stands, and what is offered
  list(): Rules {
    const all = this.state.all(), now = this.now();
    const rules = [...all].filter(([, k]) => stands(k, now)).map(([id, k]): StandingRule => {
      const problem = !k.limit ? 'no-limit' : this.words(k, k.limit) !== k.words ? 'changed' : undefined;
      return { id, kind: k.kind, domain: k.domain, words: k.words ?? '', limit: k.limit, grantedAt: k.grantedAt ?? '', endsAt: k.endsAt ?? '', used: usedLately(all, k, now), ...(problem ? { problem } : {}) };
    });
    // The newest answer's draft, for each kind of act and domain: the owner is offered a rule once, however many cards asked the same.
    const offers = new Map<string, RuleOffer>();
    for (const [id, k] of [...all].sort(([, a], [, b]) => a.at.localeCompare(b.at))) {
      const offer = this.offer(id, k, all);
      if (offer) offers.set(`${k.kind} ${k.domain}`, offer);
    }
    return { rules: rules.sort((a, b) => a.grantedAt.localeCompare(b.grantedAt)), offers: [...offers.values()] };
  }

  /** The rule this record offers the owner now, or null: they chose the act on its card less than a day ago, and nothing stands or was declined for it. */
  private offer(id: string, k: Kept, all: ReadonlyMap<string, Kept>): RuleOffer | null {
    const now = this.now();
    if (k.state !== 'draft' || !k.limit || standingFor(all, k, now) || declinedLately(all, k, now)) return null;
    const card = this.port.card(id);
    if (card?.state !== 'answered' || card.answer?.by !== 'human' || card.answer.option !== k.option) return null;
    const until = Date.parse(card.answer.at) + RULES.offeredMs;
    const words = this.words(k, k.limit);
    return until > now && words !== null ? { id, words, until: new Date(until).toISOString() } : null;
  }

  private words(k: Pick<Kept, 'kind' | 'domain'>, limit: RuleLimit): string | null { return ruleWords(k.kind, k.domain, limit, this.hub.domains.brief()); }

  private show(): void {
    const all = this.list(), said = JSON.stringify(all);
    if (said === this.told) return;
    this.told = said;
    this.pages({ t: 'rules', ...all });
  }

  // ================================================================== Lysica's side: an act, and the rule she drafts
  /**
   * Does the act at once where a rule of the owner's covers it; else says why one that stands does not (`uncovered`), or nothing, and it is
   * asked. `allow` is the route's own say on her act, as on `fleet_kill`: it throws, and then nothing is done and nothing asked. A rule
   * spares the question and gives no power. From the last look to the send nothing waits, so a rule taken back a moment before holds.
   */
  async act(act: CardAct, credential: HeldCredential, allow: (s: SessionInfo) => void): Promise<DoneUnderRule | { uncovered?: RuleWhy }> {
    this.mustServe();
    if (!ruled(act)) return {};
    const s = this.worker(act.session);
    const all = this.state.all();
    const found = standingFor(all, { kind: act.kind, domain: domainOf(s) }, this.now());
    if (!found) return {};
    const [rule, k] = found;
    const why = this.whyAsk(k, s, all);
    if (why) {
      this.hub.event({ kind: 'rule.refused', actor: 'system', ...about(s), data: { rule, why } });
      return { uncovered: why };
    }
    allow(s);
    const counted = this.count(rule, s, credential);
    if (!counted) return {};
    const { record, used, perDay } = counted;
    const way = { rule };
    this.underWay.add(way);
    try {
      this.hub.announce(record);
      this.show();
      await outcome(record, () => this.hub.rpc(s.nodeId, 'session.kill', { sessionId: s.id }));
    } catch (e) {
      // It stays counted: a limit is the most that is tried.
      const unsure = !(e instanceof HttpError && e.unsent);
      this.hub.event({ kind: 'rule.failed', actor: 'system', ...about(s), data: { rule, error: e instanceof Error ? e.message : String(e), ...(unsure ? { unsure } : {}) } });
      throw e;
    } finally { this.underWay.delete(way); }
    return { done: true, rule, session: s.id, used, perDay };
  }

  /** The use and its audit, written together before anything is sent, or null when the rule no longer covers it: another hub shares this file (ADR-006). */
  private count(rule: string, s: SessionInfo, credential: HeldCredential): { record: FleetEvent; used: number; perDay: number } | null {
    return this.hub.db.atomic(() => {
      const all = this.state.all(), now = this.now(), k = all.get(rule);
      if (!k?.limit || !stands(k, now)) return null;
      const used = usedLately(all, k, now) + 1, { perDay } = k.limit;
      if (used > perDay) return null;
      const at = new Date(now).toISOString();
      this.state.set(rule, { ...k, uses: [...k.uses, { at, session: s.id }] });
      const record = this.log({ kind: 'audit.rule.act', actor: 'supervisor', ...about(s), data: { rule, credential, act: k.kind, domain: k.domain, used, perDay } });
      return { record, used, perDay };
    });
  }

  private whyAsk(k: Kept, s: SessionInfo, all: ReadonlyMap<string, Kept>): RuleWhy | null {
    const takes = this.hub.resources.latest().find((n) => n.nodeId === s.nodeId)?.sessions.find((x) => x.sessionId === s.id);
    // Lysica's cards about this worker: one that waits is the owner's to answer, and one they answered otherwise is their no.
    const cards = [...all].filter(([, r]) => r.session === s.id).map(([id, r]) => ({ r, card: this.port.card(id) }));
    return whyAsk(k, {
      now: this.now(), words: k.limit && this.words(k, k.limit), used: usedLately(all, k, this.now()), state: s.state, stateAt: s.stateAt,
      hindered: noteRefusal(this.hub, s) !== null, tasked: this.hub.db.tasks.bySession(s.id) !== null,
      asked: this.port.waits(s.id) || cards.some(({ r, card }) => card?.state === 'open' || (card?.state === 'answered' && card.answer?.option !== r.option)),
      cpuPct: takes?.cpuPct,
    });
  }

  /** What becomes of the rule she drafted on this card, which was just asked: kept until the owner answers it. */
  drafted(card: AskedCard, p: Proposal): { rule?: DraftSaid } {
    if (!('limit' in p)) return p.drafted ? { rule: 'refused' } : {};
    if (card.already) return p.limit ? { rule: 'not-taken' } : {};
    const s = this.hub.sessions.get(p.act.session), all = this.state.all(), now = this.now();
    if (!s) return {};
    const what = { kind: p.act.kind, domain: domainOf(s) };
    const rule: DraftSaid = standingFor(all, what, now) ? 'standing' : declinedLately(all, what, now) ? 'declined' : 'offered';
    this.state.set(card.id, { ...what, option: p.act.option, session: s.id, at: new Date(now).toISOString(), state: p.limit && rule === 'offered' ? 'draft' : 'asked', limit: p.limit, uses: [] });
    return p.limit ? { rule } : {};
  }

  /** The worker an act names: a session of the owner's work, never Lysica's own nor one Fleet opened for itself. */
  private worker(id: string): SessionInfo {
    const s = this.hub.sessions.get(id);
    if (!s) throw new HttpError(404, 'no such session');
    if (s.role !== 'worker') throw new HttpError(400, `a ${s.role} session is no worker: no rule covers it`);
    if (s.state === 'exited') throw new HttpError(409, 'that worker has ended already');
    return s;
  }

  // ================================================================== the owner's side
  /**
   * The owner's yes to the rule this card offers, by the words they read: other words than it has now are refused (409), so nobody's yes
   * goes to a rule they did not read. The same yes again changes nothing. The route is the owner's alone; said here too.
   */
  grant(id: string, words: unknown, credential: HeldCredential): Rules {
    this.mayDecide(credential);
    const record = this.hub.db.atomic(() => {
      const all = this.state.all(), k = all.get(id), now = this.now();
      if (k && stands(k, now) && k.words === words) return null;
      const offer = k && this.offer(id, k, all);
      if (!k?.limit || !offer) throw new HttpError(409, this.notOffered(k));
      if (offer.words !== words) throw new HttpError(409, 'the rule reads otherwise now: read it again');
      const at = new Date(now).toISOString(), endsAt = new Date(now + k.limit.days * 86_400_000).toISOString();
      this.state.set(id, { ...k, state: 'standing', words: offer.words, grantedAt: at, endsAt, by: credential });
      return this.log({ kind: 'audit.rule.grant', actor: 'human', ...nobody, data: { rule: id, credential, act: k.kind, domain: k.domain, limit: k.limit, words: offer.words, endsAt } });
    });
    return this.changed(record);
  }

  /** «Not now»: no rule of this kind and domain is offered for a month. */
  decline(id: string, credential: HeldCredential): Rules {
    this.mayDecide(credential);
    const record = this.hub.db.atomic(() => {
      const all = this.state.all(), k = all.get(id);
      if (k?.state === 'declined') return null;
      if (!k || !this.offer(id, k, all)) throw new HttpError(409, this.notOffered(k));
      this.state.set(id, { ...k, state: 'declined', over: new Date(this.now()).toISOString() });
      return this.log({ kind: 'audit.rule.decline', actor: 'human', ...nobody, data: { rule: id, credential, act: k.kind, domain: k.domain } });
    });
    return this.changed(record);
  }

  /**
   * Taken back by the owner, or by Lysica on their word or her own: that only narrows. It holds for every act not sent yet; `underWay` is how
   * many were, and no computer has answered for. Again, it changes nothing.
   */
  takeBack(id: string, actor: Actor, credential: HeldCredential): { rule: string; takenBack: true; underWay: number } {
    this.mustServe();
    const record = this.hub.db.atomic(() => {
      const k = this.state.get(id);
      if (!k || (k.state !== 'standing' && k.state !== 'ended')) throw new HttpError(404, 'no such rule');
      if (k.state === 'ended') return null;
      this.state.set(id, { ...k, state: 'ended', over: new Date(this.now()).toISOString() });
      return this.log({ kind: 'audit.rule.take-back', actor, ...nobody, data: { rule: id, credential, act: k.kind, domain: k.domain } });
    });
    this.changed(record);
    return { rule: id, takenBack: true, underWay: [...this.underWay].filter((w) => w.rule === id).length };
  }

  private notOffered(k: Kept | undefined): string {
    if (k?.state === 'ended') return 'that rule was taken back: Lysica drafts it again on her next card';
    return k?.state === 'declined' ? 'you said not now to that rule' : 'no rule is offered on this card';
  }

  private mayDecide(credential: HeldCredential): void {
    if (credential === 'api-token') throw new HttpError(403, 'only the owner grants a rule');
    this.mustServe();
  }

  /** An event in the file, to be announced once what it is written with is there. */
  private log(e: Omit<NewFleetEvent, 'at'>): FleetEvent { return this.hub.db.addEvent({ ...e, at: new Date().toISOString() }); }

  private changed(record: FleetEvent | null): Rules {
    if (record) this.hub.announce(record);
    this.show();
    return this.list();
  }

  private serving(): boolean { return this.timer !== null && !this.hub.handingOver; }
  private mustServe(): void { if (!this.serving()) throw new HttpError(503, 'another hub serves now: ask again'); }
}

const domainOf = (s: SessionInfo): string => s.domain ?? DEFAULT_DOMAIN;
