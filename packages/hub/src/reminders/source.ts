// The source `workstream` (V-13): twice a minute it looks at every open workstream and brings each that came back (rules.ts).
// It asks no model, writes on no workstream and keeps nothing of its own: the door keeps an event once by its key (ADR-020
// §5), across restarts and between the two hubs of a release, so what came back while no hub ran is found by the first look
// of the next one, and what was brought is offered again in vain. The door forgets a key 90 days after the event was decided, or
// once 5,000 newer ones were: a day is offered for less long than that, and a silence nobody ended comes back each time.
// At each look, and at once as a workstream changes or an event is settled, it also ends the cards that said the day of a to-do (cards.ts).
import type { FleetEvent } from '@fleet/protocol';
import type { EventDoor, EventOriginInfo, EventSource } from '../events/index.ts';
import type { Hub } from '../fleet/index.ts';
import { COMES_BACK, Workstreams } from '../workstreams/index.ts';
import { endDayCards, type AskedCards } from './cards.ts';
import { cameBack } from './rules.ts';

/** Within a minute of a day's beginning, with room to spare. */
const TICK_MS = 30_000;
/** What may end such a card, as the hub logs it: once it is written and before the request is answered, so her next question finds the place free. */
const ENDS: ReadonlySet<string> = new Set(['audit.workstream.update', 'audit.workstream.close', 'audit.event.triage']);
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class WorkstreamReminders implements EventSource {
  readonly name = COMES_BACK;
  private door: EventDoor | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly workstreams: Workstreams;
  private readonly heard = (e: FleetEvent): void => { if (ENDS.has(e.kind)) this.endCards(); };

  /** `zone`: the owner's time zone. Asked at every look, since they travel. `quietDaysOf`: the patience the owner's file gives a domain (V-17); a workstream in none, or under a label the file does not have, gets the hub's own. */
  constructor(
    private readonly hub: Pick<Hub, 'db' | 'bus'>, private readonly zone: () => string, private readonly cards: AskedCards, private readonly now: () => number = Date.now,
    private readonly quietDaysOf: (domain: string) => number | undefined = () => undefined,
  ) {
    this.workstreams = new Workstreams(hub.db);
  }

  start(door: EventDoor): void {
    this.stop();
    this.door = door;
    this.hub.bus.on('event', this.heard);
    this.timer = setInterval(() => this.tick(), TICK_MS).unref();
    this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.hub.bus.off('event', this.heard);
    this.door = null;
  }

  origins(): EventOriginInfo[] { return [{ id: 'due' }, { id: 'quiet' }]; }

  private endCards(): void { endDayCards(this.hub.db, this.workstreams, this.cards); }

  /** Brings what came back, and ends the cards whose to-dos are over. */
  tick(): void {
    if (!this.door) return;
    this.endCards();
    try {
      const now = this.now(), zone = this.zone();
      // Every open one: there are at most 100 (workstreams/rules.ts).
      for (const w of this.workstreams.list({ limit: 200 }).workstreams) {
        try {
          for (const { origin, event } of cameBack(w, now, zone, w.domain === undefined ? undefined : this.quietDaysOf(w.domain))) this.door.offer(origin, event);
        } catch (e) { console.error(`[fleet-hub] workstream ${w.id} could not come back: ${said(e)}`); }
      }
    } catch (e) { console.error(`[fleet-hub] no workstream can come back: ${said(e)}`); }
  }
}
