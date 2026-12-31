// The event door's inside (ADR-020): it takes what the sources bring, keeps each event once, pushes back when too many
// wait, and records what is decided about each. The log of what Fleet did gets a line when one is kept and when one is
// decided, with ids and states only: that log goes to every page and to the memory. Everything runs between `serve` and
// `standby` (api/feature.ts): a hub on trial, or one that was replaced, shares the database with the one that has the port
// (ADR-006), so its sources are stopped and it writes nothing.
import crypto from 'node:crypto';
import { EVENT_LIMITS, EVENT_TURNED_AWAY, EventOrigin, EventSourceName, NewOutsideEvent, TriagedEvent, type Actor, type CardState, type EventState, type EventTriage, type OutsideEvent, type OutsideEventList, type WholeOutsideEvent } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { COMES_BACK, SOURCE, Workstreams } from '../workstreams/index.ts';
import type { EventDoor, EventOriginInfo, EventSource, Offered } from './port.ts';
import { domainKept, isFull, keptOf, keyKept, mayDecide } from './rules.ts';

const DAY_MS = 86_400_000;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface EventDeskOptions {
  now?: () => Date;
  /** How the decision card by this id stands, null when the hub keeps none (cards/, wired in parts.ts). Without it there is none to be carded to. */
  cardState?: (id: string) => CardState | null;
}

export class EventDesk {
  /** Forgets what is old once a day; null while another hub has the port. */
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => Date;

  constructor(private readonly hub: Pick<Hub, 'db' | 'event' | 'audit' | 'handingOver'>, private readonly sources: readonly EventSource[], private readonly o: EventDeskOptions = {}) {
    this.now = o.now ?? (() => new Date());
    for (const s of sources) if (!EventSourceName.safeParse(s.name).success) throw new Error(`an event source cannot be named ${JSON.stringify(s.name)}`);
    if (new Set(sources.map((s) => s.name)).size !== sources.length) throw new Error('two event sources have the same name');
  }

  // ------------------------------------------------------------------ the sources
  /** This hub has the port: every source starts, with its door. One that fails is logged and holds up no other. */
  serve(): void {
    if (this.timer) return;
    this.prune();
    this.timer = setInterval(() => this.prune(), DAY_MS).unref();
    for (const s of this.sources) this.safely(s, 'start', () => s.start?.(this.doorOf(s)));
  }

  /** Another hub has the port, or this one stops: the door is closed first, so what a source still has in hand is not kept. */
  standby(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    for (const s of [...this.sources].reverse()) this.safely(s, 'stop', () => s.stop?.());
  }

  /** The name is the hub's to join, so no component speaks in another's. */
  private doorOf(s: EventSource): EventDoor {
    return { offer: (origin, event) => this.take(s, origin, event) };
  }

  private safely<T>(s: EventSource, what: string, run: () => T): T | undefined {
    try { return run(); } catch (e) { console.error(`[fleet-hub] the event source ${s.name} could not ${what}: ${said(e)}`); return undefined; }
  }

  private originsOf(s: EventSource): EventOriginInfo[] {
    return (this.safely(s, 'say where its events come from', () => s.origins()) ?? []).filter((o) => EventOrigin.safeParse(o.id).success);
  }

  private take(s: EventSource, origin: string, offered: NewOutsideEvent): Offered {
    if (!this.timer) return 'standby';
    const from = this.originsOf(s).find((o) => o.id === origin);
    if (!from) throw new Error(`${JSON.stringify(origin)} is not an origin of the event source ${s.name}`);
    const source = `${s.name}.${origin}`;
    const now = this.now().toISOString();
    const e = NewOutsideEvent.parse(offered);
    const store = this.hub.db.outside;
    // Only one that is kept is cleaned: a sender tries again as often as it likes.
    if (store.has(source, keyKept(e.key))) return 'seen';
    if (isFull(store.waiting(), source)) {
      this.turnedAway(source, domainKept(from.domain), now);
      return 'full';
    }
    const id = store.add(keptOf(source, from.domain, e, now));
    if (id === null) return 'seen'; // the other hub of a release kept it in between
    this.logKept(id, source);
    return 'kept';
  }

  /** The fact that some were turned away outlives them: one event of the hub's own for the source, counting until it is decided. */
  private turnedAway(source: string, domain: string | undefined, now: string): void {
    const store = this.hub.db.outside;
    if (store.countTurnedAway(source, now)) return;
    const id = store.add({ source, key: `${EVENT_TURNED_AWAY}:${crypto.randomUUID()}`, kind: EVENT_TURNED_AWAY, domain, at: now, receivedAt: now, summary: 'Too many events wait: what this source brought since then was turned away', payload: null, payloadBytes: 0 });
    store.countTurnedAway(source, now);
    if (id !== null) this.logKept(id, source);
  }

  private logKept(id: number, source: string): void {
    this.hub.event({ kind: 'event.kept', actor: 'system', nodeId: null, sessionId: null, accountId: null, data: { event: id, source } });
  }

  // ------------------------------------------------------------------ the queue
  list(q: { state?: EventState; source?: string; limit?: number } = {}): OutsideEventList {
    const store = this.hub.db.outside;
    const waiting = store.waiting();
    const registered = this.sources.flatMap((s) => this.originsOf(s).map((o) => ({ ...o, id: `${s.name}.${o.id}` })));
    const known = new Set(registered.map((o) => o.id));
    // A source that is gone while its events wait is still listed, or the sum would not add up.
    const gone = [...waiting.keys()].filter((id) => !known.has(id)).map((id) => ({ id, domain: undefined, problem: 'no longer set up: it brings nothing new' }));
    const limit = Math.min(q.limit ?? EVENT_LIMITS.list, EVENT_LIMITS.list);
    return {
      waiting: [...waiting.values()].reduce((n, x) => n + x.waiting, 0),
      sources: [...registered, ...gone].map((o) => ({ id: o.id, ...(o.domain ? { domain: o.domain } : {}), waiting: waiting.get(o.id)?.waiting ?? 0, ...(o.problem ? { problem: o.problem } : {}) })),
      events: limit > 0 ? this.named(store.list({ state: q.state ?? 'waiting', source: q.source, limit })) : [],
    };
  }

  get(id: number): WholeOutsideEvent { return this.named([this.kept(id)])[0]; }

  /** The sources a workstream may wait for: those set up now, but not the one by which a workstream comes back itself, nor one that only says a problem. */
  brings(): string[] {
    return this.sources.filter((s) => s.name !== COMES_BACK).flatMap((s) => this.originsOf(s).filter((o) => !o.standIn).map((o) => `${s.name}.${o.id}`));
  }

  private kept(id: number): WholeOutsideEvent {
    const e = this.hub.db.outside.get(id);
    if (!e) throw new HttpError(404, `there is no event ${id}`);
    return e;
  }

  /** Each that waits with the open workstreams that wait for its source (V-17), looked up now: one set to wait after it came is named too. The mark of those turned away is news of the hub's own, and nobody waits for that. */
  private named<E extends OutsideEvent>(events: E[]): E[] {
    if (!events.some((e) => e.state === 'waiting')) return events;
    const awaited = new Workstreams(this.hub.db).awaited();
    return events.map((e) => {
      const ids = e.state === 'waiting' && e.kind !== EVENT_TURNED_AWAY ? awaited.get(SOURCE + e.source) : undefined;
      return ids ? { ...e, workstreams: [...ids] } : e;
    });
  }

  /**
   * Records what became of an event. `actor` is the credential's; a decision can be changed, and each change is in the log. One attached to a workstream is written on its timeline (V-17), both or neither: one
   * whose timeline is full is refused and goes on waiting. An entry stays when the decision is changed: it happened, and a timeline is never rewritten.
   */
  triage(id: number, t: EventTriage, actor: Actor): TriagedEvent {
    if (this.hub.handingOver) throw new HttpError(503, 'another hub has taken over: ask again');
    const was = this.kept(id);
    if (!mayDecide(actor, was)) throw new HttpError(409, 'the owner decided this event');
    // The same decision by the same hand again (an answer that was lost) changes nothing, also once its workstream ended.
    if (was.state !== t.outcome || was.decided?.by !== actor || was.decided.ref !== t.ref) {
      const workstream = this.checkRef(t);
      const written = this.hub.db.atomic(() => {
        const wrote = workstream !== undefined && new Workstreams(this.hub.db, () => this.now().getTime()).attach(workstream, was);
        this.hub.db.outside.decide(id, { state: t.outcome, by: actor, at: this.now().toISOString(), ref: t.ref });
        return wrote;
      });
      this.hub.audit(actor, 'event.triage', {}, { event: id, source: was.source, outcome: t.outcome, ...(t.ref ? { ref: t.ref } : {}) });
      if (written) this.hub.audit(actor, 'workstream.entry', {}, { workstream, kind: 'event', outside: true, task: null, event: id });
      this.prune();
    }
    return TriagedEvent.parse(this.kept(id));
  }

  /**
   * Refuses a place that cannot take the event. A workstream and a decision card are the hub's own, so one must be there:
   * an event carded to a card nobody made, or to one that waits for the owner no more, would leave the queue with the owner
   * never asked. Tasks, sessions and board cards are taken as they are said (ADR-020 §4). Returns the workstream it is attached to.
   */
  private checkRef({ outcome, ref = '' }: EventTriage): number | undefined {
    const attached = outcome === 'attached';
    const card = attached ? undefined : /^card:(.+)$/.exec(ref)?.[1];
    if (card !== undefined) {
      const stands = this.o.cardState?.(card) ?? null;
      if (stands === null) throw new HttpError(404, `there is no decision card ${card}`);
      if (stands !== 'open') throw new HttpError(409, `decision card ${card} waits for the owner no more (${stands}): carded to it, the owner would never be asked`);
    }
    if (!attached && !ref.startsWith('workstream:')) return;
    const id = /^workstream:([1-9]\d*)$/.exec(ref)?.[1];
    if (!id) throw new HttpError(400, 'a workstream is written with its number, such as workstream:3');
    const { closed } = new Workstreams(this.hub.db).get(Number(id));
    if (attached && closed) throw new HttpError(409, `workstream ${id} is closed`);
    return attached ? Number(id) : undefined;
  }

  private prune(): void {
    try {
      this.hub.db.outside.prune(new Date(this.now().getTime() - EVENT_LIMITS.decidedDays * DAY_MS).toISOString(), EVENT_LIMITS.decided);
    } catch (e) { console.error(`[fleet-hub] old events could not be forgotten: ${said(e)}`); }
  }
}
