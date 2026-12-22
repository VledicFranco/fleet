// The clock (E-3 AC-1): each of the owner's schedules is an origin, and its time coming an event. What was handled is kept in
// the hub's file, so a time that came while no hub ran is brought once at the next start. The key is the planned time: a hub
// that ended between bringing an event and writing that down brings it again, and the door keeps it once.
import type { Schedule } from '@fleet/protocol';
import type { EventDoor, EventOriginInfo, EventSource } from '../events/index.ts';
import type { Db, FeatureState } from '../store/index.ts';
import type { TimePlaceFile } from './file.ts';
import { dueBetween, shown } from './when.ts';

const TICK_MS = 15_000;

/** `upTo`: every time planned until then is handled. `plan`: the times it is about; with others the schedule starts anew. */
interface Handled { plan: string; upTo: string; came?: boolean }
const readHandled = (v: unknown): Handled => {
  const { plan, upTo, came } = v as Handled;
  if (typeof plan !== 'string' || Number.isNaN(Date.parse(upTo))) throw new Error('not a handled schedule');
  return { plan, upTo, ...(came === true ? { came } : {}) };
};

const planOf = (s: Schedule, zone: string): string => JSON.stringify([zone, s.time, s.date ?? null, s.weekdays ?? null]);

export class ClockSource implements EventSource {
  readonly name = 'clock';
  private door: EventDoor | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly handled: FeatureState<Handled>;

  constructor(private readonly file: TimePlaceFile, db: Db, private readonly now: () => number = Date.now) {
    this.handled = db.state('clock.schedules', readHandled);
  }

  start(door: EventDoor): void {
    this.stop();
    this.door = door;
    this.timer = setInterval(() => this.tick(), TICK_MS).unref();
    this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.door = null;
  }

  origins(): EventOriginInfo[] {
    const { plans, problem } = this.file.read();
    if (problem) return [{ id: 'file', problem }];
    return (plans?.schedules ?? []).map((s) => {
      const h = this.handled.get(s.id);
      const late = s.date && h && !h.came && h.plan === planOf(s, plans!.timeZone) && dueBetween(s, plans!.timeZone, -Infinity, Date.parse(h.upTo)).length > 0;
      return { id: s.id, ...(s.domain ? { domain: s.domain } : {}), ...(late ? { problem: 'its date had passed when it was written: it never comes' } : {}) };
    });
  }

  /** Brings what is due. */
  tick(): void {
    try {
      const { plans, written } = this.file.read();
      if (!plans) return; // no file, or a mistake in it: what is on record stays for when it is back
      const { schedules, timeZone } = plans;
      for (const id of this.handled.all().keys()) if (!schedules.some((s) => s.id === id)) this.handled.delete(id);
      for (const s of schedules) {
        try { this.bring(s, timeZone, written); } catch (e) { this.failed(s.id, e); }
      }
    } catch (e) { this.failed('all', e); }
  }

  private bring(s: Schedule, zone: string, written: number): void {
    if (!this.door) return;
    const plan = planOf(s, zone);
    let h = this.handled.get(s.id);
    if (h?.plan !== plan) {
      // It counts from when it was written, not from when a hub first read it: one written while the hub was down is not lost.
      h = { plan, upTo: new Date(Math.min(written, this.now())).toISOString() };
      this.handled.set(s.id, h);
    }
    const due = dueBetween(s, zone, Date.parse(h.upTo), this.now());
    const last = due.at(-1);
    if (last === undefined) return;
    const at = new Date(last).toISOString();
    // Several repeats missed are one event, the last one's: the owner needs to know once, and how many there were.
    const offered = this.door.offer(s.id, { kind: 'schedule.due', key: at, at, summary: s.summary, payload: { planned: shown(last, zone), timeZone: zone, missedBefore: due.length - 1 } });
    if (offered === 'kept' || offered === 'seen') this.handled.set(s.id, { plan, upTo: at, came: true });
  }

  private failed(what: string, e: unknown): void { console.error(`[fleet-hub] schedule ${what}: ${e instanceof Error ? e.message : e}`); }
}
