// The weather (E-3 AC-2): each of the owner's thresholds is an origin, and the forecast going past it an event. Whether it is
// past is kept in the hub's file, so neither a poll nor a restart says it twice. Without `weather` in the owner's file
// nothing is asked and nothing leaves the hub.
import { NewOutsideEvent, type TimePlace, type WeatherThreshold } from '@fleet/protocol';
import type { EventDoor, EventOriginInfo, EventSource } from '../events/index.ts';
import type { Db, FeatureState } from '../store/index.ts';
import { crossed, standing } from './crossing.ts';
import type { TimePlaceFile } from './file.ts';
import { NoForecast, type Forecast } from './open-meteo.ts';

const TICK_MS = 60_000;
/** Forecasts are renewed about once an hour. */
const POLL_MS = 3_600_000;
const RETRY_MS = 5 * 60_000;

/**
 * `past`: the last forecast was past the threshold. `untold`: the event of that crossing, until the door has it. It is written
 * before it is brought, so a hub that ends in between still brings it, under the same key.
 */
interface Stand { plan: string; past: boolean; untold?: NewOutsideEvent }
const readStand = (v: unknown): Stand => {
  const { plan, past, untold } = v as Stand;
  if (typeof plan !== 'string' || typeof past !== 'boolean') throw new Error('not how a threshold stands');
  return { plan, past, ...(untold ? { untold: NewOutsideEvent.parse(untold) } : {}) };
};
type Weather = NonNullable<TimePlace['weather']>;

const planOf = (w: Weather, t: WeatherThreshold): string => JSON.stringify([w.latitude, w.longitude, t.measure, t.above ?? null, t.below ?? null, t.hours]);

export class WeatherSource implements EventSource {
  readonly name = 'weather';
  private door: EventDoor | null = null;
  private timer: NodeJS.Timeout | undefined;
  private leaving = new AbortController();
  private asking = false;
  /** What was asked last, and when to ask again. */
  private asked = '';
  private next = 0;
  /** Why the last forecast did not come; the thresholds it did not reach far enough for. */
  private trouble: string | undefined;
  private unknown = new Set<string>();
  private readonly stands: FeatureState<Stand>;

  constructor(private readonly file: TimePlaceFile, db: Db, private readonly forecast: Forecast, private readonly now: () => number = Date.now) {
    this.stands = db.state('weather.thresholds', readStand);
  }

  start(door: EventDoor): void {
    this.stop();
    this.door = door;
    this.leaving = new AbortController();
    this.asking = false;
    this.next = 0;
    this.timer = setInterval(() => void this.tick(), TICK_MS).unref();
    void this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.door = null;
    this.leaving.abort();
  }

  /** The file's own problem is told by the clock. */
  origins(): EventOriginInfo[] {
    return (this.file.read().plans?.weather?.thresholds ?? []).map((t) => {
      const problem = this.trouble ?? (this.unknown.has(t.id) ? 'the forecast does not have all of its hours' : undefined);
      return { id: t.id, ...(t.domain ? { domain: t.domain } : {}), ...(problem ? { problem } : {}) };
    });
  }

  /** Asks for the forecast when it is time to, or when the owner changed what to ask. */
  async tick(): Promise<void> {
    const door = this.door;
    if (!door || this.asking) return;
    this.asking = true;
    try {
      const { plans } = this.file.read();
      if (!plans) return; // no file, or a mistake in it: what is on record stays for when it is back
      const { weather, timeZone } = plans;
      const thresholds = weather?.thresholds ?? [];
      for (const id of this.stands.all().keys()) if (!thresholds.some((t) => t.id === id)) this.stands.delete(id);
      const ask = JSON.stringify(weather);
      // Further away than any poll: the computer's clock was set back since, and to wait for it could take years.
      if (!weather || (ask === this.asked && this.now() < this.next && this.next - this.now() <= POLL_MS)) return;
      this.asked = ask;
      this.next = this.now() + RETRY_MS;
      await this.poll(door, weather, timeZone);
    } catch (e) {
      console.error(`[fleet-hub] the weather: ${e instanceof Error ? e.message : e}`);
    } finally { if (this.door === door) this.asking = false; }
  }

  private async poll(door: EventDoor, w: Weather, zone: string): Promise<void> {
    let failed = false;
    /** One threshold that fails holds up no other, and is tried again as soon as a forecast that did not come. */
    const safely = (t: WeatherThreshold, run: () => void) => {
      try { run(); } catch (e) { failed = true; console.error(`[fleet-hub] weather ${t.id}: ${e instanceof Error ? e.message : e}`); }
    };
    for (const t of w.thresholds) safely(t, () => this.tell(door, t.id));
    const { latitude, longitude, thresholds } = w;
    let hours;
    try {
      hours = await this.forecast({ latitude, longitude, measures: [...new Set(thresholds.map((t) => t.measure))], hours: Math.max(...thresholds.map((t) => t.hours)) }, this.leaving.signal);
    } catch (e) {
      if (this.door === door) this.trouble = `the forecast did not come: ${e instanceof NoForecast ? e.message : 'an error in Fleet'}`;
      if (!(e instanceof NoForecast)) throw e;
      return;
    }
    if (this.door !== door) return; // another hub has the port by now
    this.trouble = undefined;
    this.unknown = new Set();
    for (const t of thresholds) safely(t, () => {
      const plan = planOf(w, t);
      const kept = this.stands.get(t.id);
      const was: Stand = kept?.plan === plan ? kept : { plan, past: false };
      if (was.untold) return; // the queue is full: the next poll brings it, and looks again
      const stands = standing(t, hours.get(t.measure) ?? [], this.now());
      if (stands === 'unknown') this.unknown.add(t.id);
      else if (stands === 'clear') { if (was.past) this.stands.set(t.id, { plan, past: false }); }
      else if (!was.past) {
        this.stands.set(t.id, { plan, past: true, untold: crossed(t, stands, zone, this.now()) });
        this.tell(door, t.id);
      }
    });
    this.next = this.now() + (failed ? RETRY_MS : POLL_MS);
  }

  /** Brings a crossing the door does not have yet. */
  private tell(door: EventDoor, id: string): void {
    const s = this.stands.get(id);
    if (!s?.untold) return;
    const offered = door.offer(id, s.untold);
    if (offered === 'kept' || offered === 'seen') this.stands.set(id, { plan: s.plan, past: s.past });
  }
}
