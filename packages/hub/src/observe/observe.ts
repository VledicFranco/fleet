// Counts what fails, what is refused and which tools the supervisor uses (O-4), and how the owner's computers hold up (O-19), by
// the owner's day, in the hub's file (ADR-016). A count waits in memory for the next write, a few seconds later. During a release
// two hubs count, each what it answers and hears, and add it to the same days. Nothing here ever throws into who was counted.
import { COUNTED_DAYS, COUNTED_NONE, countedName, type Actor, type Counted, type FleetEvent, type FleetHealth } from '@fleet/protocol';
import { addDays, dayIn } from '../days.ts';
import type { Hub, KeyWay } from '../fleet/index.ts';
import { NOTHING, plus, reached, readDay, shown, type Day } from './counts.ts';
import { Gone, healthOf, linkSaid, NO_KEYS, oneKey } from './health.ts';

/** How often what was counted is written: a hub that is killed loses no more. */
const WRITE_MS = 10_000;
/** How long a computer has to answer a ping before it counts as silent. */
const ANSWER_MS = 2000;

/** A call of the API as it ended. No feature or route: its address is no route. No caller: it held no credential the hub takes. */
export interface Answered { feature?: string; route?: string; caller?: Actor; status: number }

export class Observe {
  /** Counted and not written yet, by day: a few seconds of it, or, while the file takes no write, all since it did. */
  private readonly unwritten = new Map<string, Day>();
  private timer: NodeJS.Timeout | null = null;
  private failing = false;
  /** The hub is stopping: it ends every link itself. */
  private stopping = false;

  /** `zone`: the time zone the owner is in. */
  constructor(private readonly hub: Pick<Hub, 'db' | 'bus' | 'sessions' | 'announce' | 'nodes' | 'respondingNodes'>, private readonly o: { zone: () => string; now?: () => number }) {}

  private get days() { return this.hub.db.state('observe.days', readDay); }
  /** The computers that are away, by id. Written down at once: the hub that sees one come back may be another. */
  private get gone() { return this.hub.db.state('observe.gone', (v) => Gone.parse(v)); }
  private now(): number { return (this.o.now ?? Date.now)(); }
  private get today(): string { return dayIn(this.o.zone())(this.now()); }

  // ================================================================== what is counted
  /** A 503 is a refusal: the hub answers it for a part that is off, a computer that is away and a release under way. */
  answered({ feature = COUNTED_NONE, route = COUNTED_NONE, caller, status }: Answered): void {
    if (status < 400) return;
    const failed = status >= 500 && status !== 503;
    this.count({ calls: [{ feature, route, caller: caller ?? 'nobody', refused: failed ? 0 : 1, failed: failed ? 1 : 0 }] });
  }

  private readonly heard = (e: FleetEvent): void => {
    if (e.kind.endsWith('.failed')) this.count({ failures: [{ kind: countedName('kind', e.kind), times: 1 }] });
    if (e.kind === 'hook.PostToolUse' || e.kind === 'hook.PostToolUseFailure') this.used(e, e.kind === 'hook.PostToolUse');
    if (e.nodeId && e.kind.startsWith('node.') && !this.stopping) this.linked(e.nodeId, e);
  };

  /** A computer's link ended, or it is back (health.ts). The time it was away counts on the day it went. */
  private linked(nodeId: string, e: FleetEvent): void {
    this.safely(() => {
      const now = this.now(), said = linkSaid(e, this.gone.get(nodeId), now);
      if (!said) return;
      if (said.drops) this.count({ computers: [{ nodeId, drops: said.drops, awayMs: 0 }] }, now);
      if (said.away) this.count({ computers: [{ nodeId, drops: 0, awayMs: said.away.ms }] }, said.away.at);
      if (said.gone) this.gone.set(nodeId, said.gone); else this.gone.delete(nodeId);
    });
  }

  private readonly typed = ({ sessionId, nodeId, way, ms }: KeyWay): void => {
    this.count({ keys: [{ sessionId, nodeId, toComputer: [...NO_KEYS], toPage: [...NO_KEYS], [way]: oneKey(ms) }] });
  };

  /** Only the computer that reports her session is heard; whoever holds the node token can report one (threat model T-2). */
  private used(e: FleetEvent, done: boolean): void {
    const s = e.sessionId ? this.hub.sessions.get(e.sessionId) : undefined;
    if (s?.role === 'supervisor' && s.nodeId === e.nodeId) this.count({ tools: [{ tool: countedName('tool', e.data.tool), done: done ? 1 : 0, failed: done ? 0 : 1 }] });
  }

  /** `at`: when it happened. */
  private count(more: Partial<Day>, at = this.now()): void {
    this.safely(() => { const day = dayIn(this.o.zone())(at); this.unwritten.set(day, plus(this.unwritten.get(day) ?? null, { ...NOTHING, ...more })); });
  }

  // ================================================================== the hub's life
  /** Counts from here to `close`, also what this hub still answers once another has the port, or as it stops. */
  start(): void {
    // A computer that linked after it was noted as away: a hub from before this served then, and cleared no note.
    this.safely(() => { for (const [id, { at }] of this.gone.all()) if (Date.parse(this.hub.nodes.get(id)?.connectedAt ?? '') > at) this.gone.delete(id); });
    this.hub.bus.on('event', this.heard);
    this.hub.bus.on('key.took', this.typed);
    this.timer = setInterval(() => this.write(), WRITE_MS);
    this.timer.unref();
  }

  /** The hub is stopping: a link that ends from here on is no drop. */
  stop(): void {
    this.stopping = true;
    this.write();
  }

  close(): void {
    this.hub.bus.off('event', this.heard);
    this.hub.bus.off('key.took', this.typed);
    if (this.timer) clearInterval(this.timer);
    this.write();
  }

  /** Adds what was counted to the days in the file, and tells what failed often in one now. Both or neither: a write that fails is tried again whole. */
  write(): void {
    for (const [day, more] of this.unwritten) this.safely(() => {
      const told = this.hub.db.atomic(() => {
        const was = this.days.get(day), now = plus(was, more);
        this.days.set(day, now);
        if (!was) for (const old of this.days.all().keys()) if (old < addDays(this.today, -COUNTED_DAYS)) this.days.delete(old);
        return reached(was, now).map((often) => this.hub.db.addEvent({ at: new Date(this.now()).toISOString(), kind: 'observe.errors', actor: 'system', data: { day, ...often } }));
      });
      this.unwritten.delete(day);
      this.failing = false;
      for (const e of told) this.hub.announce(e);
    });
  }

  /** One line for as long as it goes on. */
  private safely(what: () => void): void {
    try { what(); } catch (e) {
      if (!this.failing) console.error('[fleet-hub] what fails and is refused is not counted now:', e instanceof Error ? e.message : e);
      this.failing = true;
    }
  }

  // ================================================================== reading
  /** The `days` days up to `until` (today, unless an earlier one is asked for), as far back as they were counted and are kept. */
  read(days: number, until?: string): Counted { return this.asked(days, until, shown); }

  /** How every computer is now, and how it held up on those days (O-19). It asks each that is linked for an answer, so it takes as long as the slowest, ANSWER_MS at most. */
  async health(days: number, until?: string): Promise<FleetHealth> {
    const answers = await this.hub.respondingNodes(ANSWER_MS), gone = this.gone.all();
    const now = [...this.hub.nodes.values()].map(({ id: nodeId, online, connectedAt }) => {
      const away = gone.get(nodeId), ms = answers.get(nodeId);
      return { nodeId, online, since: online ? connectedAt ?? null : away ? new Date(away.at).toISOString() : null, answersMs: online && ms !== undefined ? Math.ceil(ms) : null };
    });
    // A day an older hub wrote is left out: nobody counted it, and that is not «no drops».
    return { now, ...this.asked(days, until, (day, of) => healthOf(day, of.computers ?? [], of.keys ?? []), (kept) => kept.computers !== undefined) };
  }

  /** Those days as `as` answers them, without the ones that `counts` says were not counted. */
  private asked<T>(days: number, until: string | undefined, as: (day: string, of: Day) => T, counts: (kept: Day) => boolean = () => true): { today: string; since: string | null; days: T[] } {
    const { today, unwritten } = this, kept = this.days.all(), oldest = addDays(today, -COUNTED_DAYS);
    const skipped = (day: string): boolean => { const was = kept.get(day); return was !== undefined && !unwritten.has(day) && !counts(was); };
    const since = [...kept.keys(), ...unwritten.keys()].filter((day) => day >= oldest && !skipped(day)).sort()[0] ?? null;
    const last = until !== undefined && until < today ? until : today, first = addDays(last, 1 - days), out: T[] = [];
    for (let day = last; since !== null && day >= since && day >= first; day = addDays(day, -1)) if (!skipped(day)) out.push(as(day, plus(kept.get(day) ?? null, unwritten.get(day) ?? NOTHING)));
    return { today, since, days: out };
  }
}
