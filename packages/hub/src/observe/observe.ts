// Counts what fails, what is refused and which tools the supervisor uses (O-4), by the owner's day, in the hub's file (ADR-016).
// A count waits in memory for the next write, a few seconds later. During a release two hubs count, each what it answers and
// hears, and add it to the same days. Nothing here ever throws into who was counted.
import { COUNTED_DAYS, COUNTED_NONE, countedName, type Actor, type Counted, type FleetEvent } from '@fleet/protocol';
import { addDays, dayIn } from '../days.ts';
import type { Hub } from '../fleet/index.ts';
import { Day, NOTHING, plus, reached, shown } from './counts.ts';

/** How often what was counted is written: a hub that is killed loses no more. */
const WRITE_MS = 10_000;

/** A call of the API as it was answered. No feature or route: its address is no route. No caller: it held no credential the hub takes. */
export interface Answered { feature?: string; route?: string; caller?: Actor; status: number }

export class Observe {
  /** Counted and not written yet, by day: a few seconds of it, or, while the file takes no write, all since it did. */
  private readonly unwritten = new Map<string, Day>();
  private timer: NodeJS.Timeout | null = null;
  private failing = false;

  /** `zone`: the time zone the owner is in. */
  constructor(private readonly hub: Pick<Hub, 'db' | 'bus' | 'sessions' | 'announce'>, private readonly o: { zone: () => string; now?: () => number }) {}

  private get days() { return this.hub.db.state('observe.days', (v) => Day.parse(v)); }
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
  };

  /** Only the computer that reports her session is heard; whoever holds the node token can report one (threat model T-2). */
  private used(e: FleetEvent, done: boolean): void {
    const s = e.sessionId ? this.hub.sessions.get(e.sessionId) : undefined;
    if (s?.role === 'supervisor' && s.nodeId === e.nodeId) this.count({ tools: [{ tool: countedName('tool', e.data.tool), done: done ? 1 : 0, failed: done ? 0 : 1 }] });
  }

  private count(more: Partial<Day>): void {
    this.safely(() => { const day = this.today; this.unwritten.set(day, plus(this.unwritten.get(day) ?? null, { ...NOTHING, ...more })); });
  }

  // ================================================================== the hub's life
  /** Counts from here to `close`, also what this hub still answers once another has the port, or as it stops. */
  start(): void {
    this.hub.bus.on('event', this.heard);
    this.timer = setInterval(() => this.write(), WRITE_MS);
    this.timer.unref();
  }

  close(): void {
    this.hub.bus.off('event', this.heard);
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
  read(days: number, until?: string): Counted {
    const { today, unwritten } = this, kept = this.days.all(), oldest = addDays(today, -COUNTED_DAYS);
    const since = [...kept.keys(), ...unwritten.keys()].filter((day) => day >= oldest).sort()[0] ?? null;
    const last = until !== undefined && until < today ? until : today, first = addDays(last, 1 - days), out: Counted = { today, since, days: [] };
    for (let day = last; since !== null && day >= since && day >= first; day = addDays(day, -1)) out.days.push(shown(day, plus(kept.get(day) ?? null, unwritten.get(day) ?? NOTHING)));
    return out;
  }
}
