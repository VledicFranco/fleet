// What the owner's own decisions about workers say of how they want it (ADR-038, B 10): each answer to a card of Lysica's that names a worker
// and a step, each suggestion of hers they accept or dismiss, and each worker of hers they start again after she ended it. Three the same way
// running, for one kind of step in one domain, and Fleet proposes a preference in words of its own. It counts nothing until they tap it, and
// «Not now» holds for 30 days. What somebody else wrote is never looked at: a decision is a tap, a step and a domain. Three kinds of yes never
// count: to a worker's permission question, whatever it asks; on a card whose act no rule may cover (money, a message, a login, what cannot be
// undone), which only Lysica says, by `act`; and to ending a worker she did not start, which takes a card each time, or a standing rule with its
// limits (ADR-030). A card for another step that does not name its act, and a suggestion that reached its worker, do count, whatever was in
// them: so the words proposed for «go on» say what still takes the owner. Each no counts.
import { DEFAULT_DOMAIN, WORKER_STEPS, type DecisionCard, type FleetEvent, type PreferenceOffer, type WorkerStep } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { startedBy } from './log.ts';

const RUN = 3;
const DECLINED_MS = 30 * 24 * 3_600_000;
/** What the owner decided, by its events. A suggestion counts as it reached its worker: one that did not waits for the same tap again. */
const KINDS = ['audit.card.answer', 'audit.suggestion.delivered', 'audit.suggestion.dismiss', 'audit.start-again'];
const READ_AT_ONCE = 200;
/** The runs, the last event of the log that was looked at, and since when it is counted (ms). Not the first release's names: that one counted yeses that do not, so the count began anew. */
const RUNS = 'idle.decided', SEEN = 'idle.decidedSeen', FROM = 'idle.decidedFrom';

/** How they decided last for one step in one domain, how often running (0: only by what does not count), and since when no proposal of it is wanted. */
interface Run { step: WorkerStep; domain: string; yes: boolean; times: number; /** By the direction. */ declined?: { yes?: number; no?: number }; /** They said yes to it: it is not proposed again while they decide so. */ taken?: true }
function readRun(v: unknown): Run {
  const r = v as Run;
  if (!WORKER_STEPS.includes(r?.step) || typeof r.domain !== 'string' || typeof r.yes !== 'boolean' || !Number.isSafeInteger(r.times)) throw new Error('not how they decided');
  return r;
}

const STILL = 'still ask me for money, messages, logins and what cannot be undone';
/** `yes`: what they are proposed after three yeses. Null: nothing, as none counts. */
const SAYS: Record<WorkerStep, { yes: string | null; no: string }> = {
  'go-on': { yes: `have one go on with its task without asking me first; ${STILL}`, no: 'ask me before you have one that stands still go on' },
  answer: { yes: null, no: 'ask me before you answer a permission question' },
  handoff: { yes: 'move one that is out of usage to another account without asking me first', no: 'ask me before you move one to another account' },
  end: { yes: 'end one you started once it is done, without asking me first; any other takes my yes on a card, or a rule', no: 'ask me before you end one' },
  leave: { yes: 'leave one that stands still where it is, if you see no next step', no: 'do not leave one standing still: decide its next step' },
};
/** `domain`: its name as the owner's file has it; '': the workers that are in none of theirs; null: they have no domains. */
export const decidedWords = (step: WorkerStep, yes: boolean, domain: string | null): string | null => {
  const says = SAYS[step][yes ? 'yes' : 'no'];
  return says && `${domain === null ? 'Workers' : domain ? `Workers in ${domain}` : 'Workers in no domain'}: ${says}.`;
};

export class DecisionRuns {
  constructor(private readonly hub: Hub, private readonly card: (id: string) => DecisionCard | null, private readonly now: () => number) {}

  private get runs() { return this.hub.db.state(RUNS, readRun); }

  /** Counts what the owner decided since it last looked. Decisions from before there was this count for nothing. */
  read(): void {
    const { db } = this.hub, was = db.setting(SEEN);
    if (was === null) { db.setSetting(FROM, String(this.now())); db.setSetting(SEEN, String(db.recentEvents(1)[0]?.id ?? 0)); return; }
    const events = KINDS.flatMap((kind) => db.eventsAfter(kind, Number(was), READ_AT_ONCE)).filter((e) => e.actor === 'human' || e.kind === 'audit.suggestion.delivered').sort((a, b) => a.id - b.id).slice(0, READ_AT_ONCE);
    if (!events.length) return;
    db.atomic(() => {
      for (const e of events) this.count(e);
      db.setSetting(SEEN, String(events.at(-1)!.id));
    });
  }

  private count(e: FleetEvent): void {
    const d = this.decided(e), s = d && this.hub.sessions.get(d.session);
    if (!d || s?.role !== 'worker') return;
    const domain = s.domain ?? DEFAULT_DOMAIN;
    // Within `read`'s one step, so no other hub comes between.
    const key = `${d.step}.${domain}`, r = this.runs.get(key), more = d.counts ? 1 : 0;
    this.runs.set(key, r?.yes === d.yes ? { ...r, times: r.times + more } : { step: d.step, domain, yes: d.yes, times: more, ...(r?.declined ? { declined: r.declined } : {}) });
  }

  /** `counts`: false where it only ends what they decided otherwise before. */
  private decided(e: FleetEvent): { session: string; step: WorkerStep; yes: boolean; counts: boolean } | null {
    if (e.kind === 'audit.card.answer') {
      const card = this.card(String(e.data.card)), w = card?.worker, yes = e.data.option === w?.option;
      return card?.by === 'supervisor' && w ? { session: w.session, step: w.step, yes, counts: !yes || this.yesCounts(card, w) } : null;
    }
    if (!e.sessionId) return null;
    if (e.kind !== 'audit.start-again') return { session: e.sessionId, step: 'go-on', yes: e.kind === 'audit.suggestion.delivered', counts: true };
    if (e.data.failed !== undefined) return null;
    const ended = this.hub.db.lastOf(e.sessionId, ['audit.kill'], e.id);
    return ended?.actor === 'supervisor' && ended.data.failed === undefined ? { session: e.sessionId, step: 'end', yes: false, counts: true } : null;
  }

  /** A card from before it was counted does not say whether its act is one no rule may cover. */
  private yesCounts(card: DecisionCard, { session, step }: { session: string; step: WorkerStep }): boolean {
    if (step === 'answer' || card.guarded || Date.parse(card.createdAt) < Number(this.hub.db.setting(FROM))) return false;
    return step !== 'end' || startedBy(this.hub.db, session) === 'supervisor';
  }

  /** Null: nothing is proposed for it, or decided in a domain the owner's file has no more. What they decided there is said of no other. */
  private words(r: Pick<Run, 'step' | 'domain'>, yes: boolean): string | null {
    const all = this.hub.domains.brief(), at = all.find((d) => d.id === r.domain);
    if (!at && r.domain !== DEFAULT_DOMAIN) return null;
    return decidedWords(r.step, yes, at?.name ?? (all.length ? '' : null));
  }

  /** What they are proposed now; `standing`: the words that count already. */
  offers(standing: readonly string[]): PreferenceOffer[] {
    return [...this.runs.all()].flatMap(([id, r]): PreferenceOffer[] => {
      const text = this.words(r, r.yes);
      if (text === null || r.times < RUN || r.taken || Math.abs(this.now() - (r.declined?.[r.yes ? 'yes' : 'no'] ?? 0)) < DECLINED_MS || standing.includes(text)) return [];
      const other = this.words(r, !r.yes);
      return [{ id, text, from: 'decisions', ...(other !== null && standing.includes(other) ? { instead: other } : {}) }];
    });
  }

  taken(id: string): void { this.runs.update(id, (r) => r && { ...r, taken: true }); }
  declined(id: string): void { this.runs.update(id, (r) => r && { ...r, times: 0, declined: { ...r.declined, [r.yes ? 'yes' : 'no']: this.now() } }); }
}
