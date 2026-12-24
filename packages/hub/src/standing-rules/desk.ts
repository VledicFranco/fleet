// The desk of the owner's standing rules (H-10): what a card of Lysica's proposes, what the owner is offered once they answered
// it, their grant by the very words, the acts done under it, and taking it back. The act is the hub's own, from its own records: a
// request names a worker, and nothing else in it counts. Everything is read from the hub's file at the moment it is needed (ADR-016), so
// a rule taken back holds for the next act whichever hub took it. It acts only between `serve` and `standby`. Why: README.md.
import {
  DEFAULT_DOMAIN, RULES_PER_DAY, type Actor, type AskedCard, type CardAct, type DecisionCard, type DoneUnderRule, type DraftSaid, type FleetEvent, type HeldCredential,
  type HubToBrowser, type NewFleetEvent, type RuleKind, type RuleLimit, type RuleOffer, type Rules, type RuleWhy, type SessionInfo, type StandingRule,
} from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noteRefusal, outcome, replacedSessions, type Hub } from '../fleet/index.ts';
import { findLysica } from '../lysica/index.ts';
import { arbitrate, DRIVE_ALL } from '../rules/index.ts';
import type { FeatureState } from '../store/index.ts';
import { bars, endOf, holdsBack, keyOf, NO_BAR, offeredUntil, readKept, ruled, RULES, spent, standingFor, stands, usedLately, whyAsk, type Bar, type Kept, type Proposal } from './rules.ts';
import { ruleWords } from './words.ts';

/** What it asks of others (rule-ports.ts binds them): it writes no card, and knows neither tasks nor cut work. */
export interface RulePorts {
  /** The card by this id, or null when none is kept. */
  card(id: string): DecisionCard | null;
  /** Whether something about this session is not settled: a card of its own waits, for the owner or for the session to hear, a prompt for it waits for the owner's yes, or what becomes of work that a restart cut there (cuts/). */
  waits(sessionId: string): boolean;
  /** Whether a message of the owner's is on its way into this session, for however long, or may wait in its prompt box: nobody has said yet what became of it, nobody can tell, or it was not taken (fleet/messages.ts). */
  coming(sessionId: string): boolean;
  /** Has its computer end this session, as whoever presses Stop does (tasks/ `stopSession`). It is sent before this returns. */
  stop(s: SessionInfo): Promise<unknown>;
}
export interface RuleDeskOptions { tickMs?: number; now?: () => number }

type All = ReadonlyMap<string, Kept>;
type Asked = Pick<Kept, 'kind' | 'domain' | 'at' | 'about' | 'uses'>;
/** What changes what a page shows of the rules: an answer to a card, and the switch that says whether she may end workers at all. */
const TURNS: readonly string[] = ['audit.card.answer', 'audit.lysica.drive'];

const about = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });
const nobody = { sessionId: null, nodeId: null, accountId: null };

export class RuleDesk {
  private readonly state: FeatureState<Kept>;
  private readonly now: () => number;
  private readonly pages: (m: HubToBrowser) => void;
  private timer: NodeJS.Timeout | null = null;
  /** What the pages were sent last: they are told when it changes, also by time alone (an offer or a rule that ended). */
  private told = '';
  /** The acts whose computer has not answered yet: taken back meanwhile, it is said that they are on their way, and no worker is ended twice. */
  private readonly underWay = new Set<{ rule: string; session: string }>();
  private readonly onEvent = (e: FleetEvent): void => { if (TURNS.includes(e.kind)) this.tick(); };
  /** The domains of the workers granted to her one by one, as they were last looked at: no event says when that changed. */
  private granted = '';
  private readonly onChanged = (): void => {
    const now = this.grantedIn().join('\n');
    if (now === this.granted) return;
    this.granted = now;
    this.tick();
  };

  constructor(private readonly hub: Hub, private readonly port: RulePorts, private readonly o: RuleDeskOptions = {}) {
    this.state = hub.db.state('rules.standing', readKept);
    this.now = o.now ?? Date.now;
    this.pages = hub.browserChannel(() => ({ t: 'rules', ...this.list() }));
  }

  serve(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.o.tickMs ?? 60_000).unref();
    this.hub.bus.on('event', this.onEvent);
    this.hub.bus.on('changed', this.onChanged);
  }

  standby(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.hub.bus.off('event', this.onEvent);
    this.hub.bus.off('changed', this.onChanged);
  }

  /** Writes down how each card ended, forgets what is spent, and tells the pages what changed, also by time alone. Never throws. */
  tick(): void {
    if (!this.serving()) return;
    try {
      const kept = this.state.all(), now = this.now();
      for (const [id, k] of this.all(kept)) {
        if (spent(k, now, this.port.card(id)?.state === 'open' || k.about.some((w) => this.onRecord(w)))) this.state.delete(id);
        // Only that is written, over what the file holds by then: another hub may have granted this very rule meanwhile (ADR-006).
        else if (k.said && !kept.get(id)?.said) this.state.update(id, (v) => (v && !v.said ? { ...v, said: k.said } : v));
      }
      this.show();
    } catch (e) { console.error(`[fleet-hub] standing rules: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** Every record, each with how its card ended: as it was written down here, else as the desk of cards says now. */
  private all(kept = this.state.all()): Map<string, Kept> {
    const all = new Map(kept);
    for (const [id, k] of kept) {
      const card = k.said ? null : this.port.card(id), said = card && endOf(card);
      if (said) all.set(id, { ...k, said });
    }
    return all;
  }

  /** A worker is gone only by the word of its computer, once that has reported to this hub; one that this hub cannot read is there. */
  private onRecord({ session, node }: { session: string; node: string }): boolean { return !this.hub.gone(node, session); }

  // ================================================================== what stands, and what is offered
  list(): Rules {
    const all = this.all(), now = this.now(), barred = this.bars(all);
    const rules = [...all].filter(([, k]) => stands(k, now)).map(([id, k]): StandingRule => {
      const problem = !k.limit ? 'no-limit' : !this.covers(k) ? 'changed' : !this.mayEnd(k.domain) ? 'not-allowed' : undefined;
      return { id, kind: k.kind, domain: k.domain, words: k.words ?? '', limit: k.limit, grantedAt: k.grantedAt ?? '', endsAt: k.endsAt ?? '', used: usedLately(all, k, now), ...(problem ? { problem } : {}) };
    });
    // The newest draft for each kind of act and domain: the owner is offered a rule once, however many cards asked the same.
    const offers = new Map<string, RuleOffer>();
    for (const [id, k] of [...all].filter(([, k]) => offeredUntil(k, now)).sort(([, a], [, b]) => a.at.localeCompare(b.at))) {
      const offer = this.offer(id, k, barred);
      if (offer) offers.set(keyOf(k), offer);
    }
    return { rules: rules.sort((a, b) => a.grantedAt.localeCompare(b.grantedAt)), offers: [...offers.values()] };
  }

  /** The rule this record offers the owner now, or null: they chose the act on its card less than a day ago, and nothing bars it. */
  private offer(id: string, k: Kept, barred: ReadonlyMap<string, Bar>): RuleOffer | null {
    const until = offeredUntil(k, this.now()), bar = barred.get(keyOf(k)) ?? NO_BAR;
    if (!until || !k.limit || bar.standing || bar.declined || bar.ended > k.at || !this.mayEnd(k.domain)) return null;
    const words = this.words(k, k.limit);
    return words === null ? null : { id, words, until: new Date(until).toISOString() };
  }

  private words(k: Pick<Kept, 'kind' | 'domain'>, limit: RuleLimit): string | null { return ruleWords(k.kind, k.domain, limit, this.hub.domains.brief()); }

  /** Whether a rule that stands can cover anything: it has its limit, and reads as the owner granted it. */
  private covers(k: Kept): boolean { return k.limit !== null && this.words(k, k.limit) === k.words; }

  private bars(all: All): Map<string, Bar> { return bars(all.values(), this.now(), (k) => this.covers(k)); }

  /**
   * Whether she may end any worker of this domain (rules/arbitration.ts): by the owner's switch, or one they granted her. Where she may not, a rule
   * would do nothing: none is offered, and one that stands says so. Each act is allowed by the route all the same (`allow`).
   */
  private mayEnd(domain: string): boolean {
    return mayAct({ role: 'worker', grant: 'observe' }, this.hub.db.setting(DRIVE_ALL) === 'true') || this.grantedIn().includes(domain);
  }

  /** The domains where a worker runs that the owner granted her by itself. */
  private grantedIn(): string[] {
    return [...new Set([...this.hub.sessions.values()].filter((s) => s.role === 'worker' && s.state !== 'exited' && mayAct(s, false)).map(domainOf))].sort();
  }

  private show(): void {
    const all = this.list(), said = JSON.stringify(all);
    if (said === this.told) return;
    this.told = said;
    this.pages({ t: 'rules', ...all });
  }

  // ================================================================== Lysica's side: an act, and the rule she drafts
  /**
   * Does the act at once where a rule of the owner's covers it; else says why one that stands does not (`uncovered`), or nothing, and it is
   * asked. `allow` is the route's own say on her act, as on `fleet_kill`: it throws, and nothing is done. That she may not do it (403) is one more
   * reason to ask; the owner typing there (409) is refused as it is. A rule spares the question and gives no power. From the last look to
   * the send nothing waits, so a rule taken back a moment before holds.
   */
  async act(act: CardAct, credential: HeldCredential, allow: (s: SessionInfo) => void): Promise<DoneUnderRule | { uncovered?: RuleWhy }> {
    this.mustServe();
    if (!ruled(act)) return {};
    const s = this.worker(act.session);
    const all = this.all();
    const found = standingFor(all, { kind: act.kind, domain: domainOf(s) }, this.now());
    if (!found) return {};
    const [rule, k] = found;
    const why = this.whyAsk(k, s, all) ?? mayNot(() => allow(s));
    if (why) {
      this.hub.event({ kind: 'rule.refused', actor: 'system', ...about(s), data: { rule, why } });
      return { uncovered: why };
    }
    const counted = this.count(rule, s, credential);
    if (!counted) return {};
    const { record, used, perDay } = counted;
    const way = { rule, session: s.id }, her = findLysica(this.hub.sessions.values(), undefined, replacedSessions(this.hub));
    this.underWay.add(way);
    try {
      this.hub.announce(record);
      this.show();
      await outcome(record, () => this.port.stop(s));
    } catch (e) {
      // It stays counted: a limit is the most that is tried.
      const unsure = !(e instanceof HttpError && e.unsent);
      this.hub.event({ kind: 'rule.failed', actor: 'system', ...about(s), data: { rule, error: e instanceof Error ? e.message : String(e), ...(unsure ? { unsure } : {}) } });
      this.onHers(her, rule, s, { failed: true, ...(unsure ? { unsure } : {}) });
      throw e;
    } finally { this.underWay.delete(way); }
    this.onHers(her, rule, s);
    return { done: true, rule, session: s.id, used, perDay };
  }

  /** What came of it, on record on her own session too: her conversation is made of that one's events alone. What was done is told as done also where this cannot be written down. */
  private onHers(her: SessionInfo | null, rule: string, s: SessionInfo, went: { failed?: true; unsure?: true } = {}): void {
    if (!her) return;
    try { this.hub.event({ kind: 'rule.used', actor: 'supervisor', ...about(her), data: { rule, worker: s.id, name: s.name, ...went } }); } catch (e) {
      console.error(`[fleet-hub] what came of an act under a standing rule could not be written down: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The use and its audit, written together before anything is sent, or null when the rule no longer covers it: another hub shares this file (ADR-006). */
  private count(rule: string, s: SessionInfo, credential: HeldCredential): { record: FleetEvent; used: number; perDay: number } | null {
    return this.hub.db.atomic(() => {
      const all = this.all(), now = this.now(), k = all.get(rule);
      if (!k?.limit || !stands(k, now)) return null;
      const used = usedLately(all, k, now) + 1, { perDay } = k.limit;
      if (used > perDay || usedLately(all, null, now) >= RULES_PER_DAY) return null;
      const at = new Date(now).toISOString();
      this.state.set(rule, { ...k, uses: [...k.uses, { at, session: s.id }] });
      const record = this.log({ kind: 'audit.rule.act', actor: 'supervisor', ...about(s), data: { rule, credential, act: k.kind, domain: k.domain, used, perDay } });
      return { record, used, perDay };
    });
  }

  private whyAsk(k: Kept, s: SessionInfo, all: All): RuleWhy | null {
    const reading = this.hub.resources.latest().find((n) => n.nodeId === s.nodeId);
    return whyAsk(k, {
      now: this.now(), words: k.limit && this.words(k, k.limit), used: usedLately(all, k, this.now()), usedByAll: usedLately(all, null, this.now()),
      state: this.hub.unread.since(s) ? undefined : s.state, stateAt: s.stateAt, readAt: reading?.at,
      hindered: noteRefusal(this.hub, s) !== null || this.port.coming(s.id), moving: this.moving(s), tasked: this.hub.db.tasks.bySession(s.id) !== null,
      asked: this.port.waits(s.id) || [...all.values()].some((r) => holdsBack(r) && r.about.some((w) => w.session === s.id)),
      cpuPct: reading?.sessions.find((x) => x.sessionId === s.id)?.cpuPct,
    });
  }

  /** Whether a move was asked for a moment ago, on this hub or on another of a release: until its computer says that it starts there, it reads as idle for as long as before. The log's times are of now. */
  private moving(s: SessionInfo): boolean {
    const moved = this.hub.db.lastOf(s.id, ['audit.handoff']);
    return moved !== null && Date.now() - Date.parse(moved.at) < RULES.movingMs;
  }

  /**
   * `card`: the last one with the very question she asks now that the owner answered. Where that was no yes to this act, it holds for the worker she
   * names now too, for as long as every no does, and `act` then finds it. The card's own record says which option was the yes; where there is none (it
   * named no act, or its record was spent) the one they chose must read as the yes does now (`yes`, its label): the label is what they read, an id is not.
   */
  heed(card: DecisionCard, act: CardAct, yes: string): void {
    this.mustServe();
    if (!ruled(act)) return;
    const s = this.hub.sessions.get(act.session), k = this.all().get(card.id);
    if (s?.role !== 'worker') return; // `act` says so
    if (k ? holdsBack(k) : card.options.find((o) => o.id === card.answer?.option)?.label !== yes) this.aboutToo(card.id, this.asked(s, act.kind), '');
  }

  /** What the owner answers to that card is about this worker too. `option`: the one that is its yes, where no record of it says; '' when nobody can say. */
  private aboutToo(card: string, asked: Asked, option: string): void {
    const [worker] = asked.about;
    this.state.update(card, (k) => (!k ? { ...asked, option, state: 'asked', limit: null } : k.about.some((w) => w.session === worker.session) ? k : { ...k, about: [...k.about, worker] }));
  }

  /** A new record's part that is the same whatever becomes of it. */
  private asked(s: SessionInfo, kind: RuleKind): Asked {
    return { kind, domain: domainOf(s), at: new Date(this.now()).toISOString(), about: [{ session: s.id, node: s.nodeId }], uses: [] };
  }

  /** What becomes of the rule she drafted on this card, which was just asked: kept until the owner answers it. */
  drafted(card: AskedCard, p: Proposal): { rule?: DraftSaid } {
    if (!('limit' in p)) return p.drafted ? { rule: 'refused' } : {};
    const s = this.hub.sessions.get(p.act.session);
    if (!s) return {};
    const asked = this.asked(s, p.act.kind);
    if (card.already) {
      // Whatever she named when she asked it first; and where its options are others than those she named now, nobody can say which is the yes.
      this.aboutToo(card.id, asked, card.differs?.includes('options') ? '' : p.act.option);
      return p.limit ? { rule: 'not-taken' } : {};
    }
    const bar = this.bars(this.all()).get(keyOf(asked)) ?? NO_BAR;
    const rule: DraftSaid = bar.standing ? 'standing' : bar.declined ? 'declined' : this.mayEnd(asked.domain) ? 'offered' : 'not-allowed';
    this.state.set(card.id, { ...asked, option: p.act.option, state: p.limit && !bar.standing && !bar.declined ? 'draft' : 'asked', limit: p.limit });
    return p.limit ? { rule } : {};
  }

  /** The worker an act names: a session of the owner's work, never Lysica's own nor one Fleet opened for itself. */
  private worker(id: string): SessionInfo {
    const s = this.hub.sessions.get(id);
    if (!s) throw new HttpError(404, 'no such session');
    if (s.role !== 'worker') throw new HttpError(400, `a ${s.role} session is no worker: no rule covers it`);
    if (s.state === 'exited') throw new HttpError(409, 'that worker has ended already');
    if ([...this.underWay].some((w) => w.session === id)) throw new HttpError(409, 'that worker is being ended already, under a rule of the owner\'s');
    return s;
  }

  // ================================================================== the owner's side
  /**
   * The owner's yes to the rule this card offers, by the words they read: other words than it has now are refused (409), so nobody's yes
   * goes to a rule they did not read. The same yes again changes nothing. One that stands and can cover nothing any more ends with it, so
   * there is never more than one. The route is the owner's alone; said here too.
   */
  grant(id: string, words: unknown, credential: HeldCredential): Rules {
    this.mayDecide(credential);
    const record = this.hub.db.atomic(() => {
      const all = this.all(), k = all.get(id), now = this.now();
      if (k && stands(k, now) && k.words === words) return null;
      const offer = k && this.offer(id, k, this.bars(all));
      if (!k?.limit || !offer) throw new HttpError(409, this.notOffered(k));
      if (offer.words !== words) throw new HttpError(409, 'the rule reads otherwise now: read it again');
      const at = new Date(now).toISOString(), endsAt = new Date(now + k.limit.days * 86_400_000).toISOString();
      const [replaces, was] = standingFor(all, k, now) ?? [];
      if (replaces && was) this.state.set(replaces, { ...was, state: 'ended', over: at });
      this.state.set(id, { ...k, state: 'standing', words: offer.words, grantedAt: at, endsAt, by: credential });
      return this.log({ kind: 'audit.rule.grant', actor: 'human', ...nobody, data: { rule: id, credential, act: k.kind, domain: k.domain, limit: k.limit, words: offer.words, endsAt, ...(replaces ? { replaces } : {}) } });
    });
    return this.changed(record);
  }

  /** «Not now»: no rule of this kind and domain is offered for a month. */
  decline(id: string, credential: HeldCredential): Rules {
    this.mayDecide(credential);
    const record = this.hub.db.atomic(() => {
      const all = this.all(), k = all.get(id);
      if (k?.state === 'declined') return null;
      if (!k || !this.offer(id, k, this.bars(all))) throw new HttpError(409, this.notOffered(k));
      this.state.set(id, { ...k, state: 'declined', over: new Date(this.now()).toISOString() });
      return this.log({ kind: 'audit.rule.decline', actor: 'human', ...nobody, data: { rule: id, credential, act: k.kind, domain: k.domain } });
    });
    return this.changed(record);
  }

  /**
   * Taken back by the owner, or by Lysica on their word or her own: that only narrows. It holds for every act not sent yet; `underWay` is how
   * many were, and no computer has answered for. Again, it changes nothing, so any hub says it then.
   */
  takeBack(id: string, actor: Actor, credential: HeldCredential): { rule: string; takenBack: true; underWay: number } {
    if (this.state.get(id)?.state !== 'ended') this.mustServe();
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
  /** Throws where another hub of a release serves by now, or this one does not yet: what the owner says here is that one's to take. */
  mustServe(): void { if (!this.serving()) throw new HttpError(503, 'another hub serves now: ask again'); }
}

/** Whether arbitration lets the supervisor act on such a session, nobody typing there. */
const mayAct = (s: Pick<SessionInfo, 'role' | 'grant'>, driveAll: boolean): boolean => arbitrate('supervisor', s, false, 'act', driveAll).verdict === 'ok';

/** Null, or that she may not do the act at all, by the route's own say. Any other refusal of the route's stays one. */
function mayNot(allow: () => void): RuleWhy | null {
  try { allow(); return null; } catch (e) {
    if (e instanceof HttpError && e.status === 403) return 'not-allowed';
    throw e;
  }
}

const domainOf = (s: SessionInfo): string => s.domain ?? DEFAULT_DOMAIN;
