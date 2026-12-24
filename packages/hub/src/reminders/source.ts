// The source `workstream` (V-13): twice a minute it looks at every open workstream and brings each that came back (rules.ts).
// It asks no model, writes on no workstream and keeps nothing of its own: the door keeps an event once by its key (ADR-020
// §5), across restarts and between the two hubs of a release, so what came back while no hub ran is found by the first look
// of the next one, and what was brought is offered again in vain. The door forgets a key 90 days after the event was decided, or
// once 5,000 newer ones were: a day is offered for less long than that, and a silence nobody ended comes back each time.
import type { EventDoor, EventOriginInfo, EventSource } from '../events/index.ts';
import type { Db } from '../store/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { cameBack } from './rules.ts';

/** Within a minute of a day's beginning, with room to spare. */
const TICK_MS = 30_000;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class WorkstreamReminders implements EventSource {
  readonly name = 'workstream';
  private door: EventDoor | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly workstreams: Workstreams;

  /** `zone`: the owner's time zone. Asked at every look, since they travel. */
  constructor(db: Db, private readonly zone: () => string, private readonly now: () => number = Date.now) {
    this.workstreams = new Workstreams(db);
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

  origins(): EventOriginInfo[] { return [{ id: 'due' }, { id: 'quiet' }]; }

  /** Brings what came back. */
  tick(): void {
    if (!this.door) return;
    try {
      const now = this.now(), zone = this.zone();
      // Every open one: there are at most 100 (workstreams/rules.ts).
      for (const w of this.workstreams.list({ limit: 200 }).workstreams) {
        try {
          for (const { origin, event } of cameBack(w, now, zone)) this.door.offer(origin, event);
        } catch (e) { console.error(`[fleet-hub] workstream ${w.id} could not come back: ${said(e)}`); }
      }
    } catch (e) { console.error(`[fleet-hub] no workstream can come back: ${said(e)}`); }
  }
}
