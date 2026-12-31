// The source `presence` (E-11): it keeps, for each computer, what was told of it, and brings what a node's message says beyond
// that. What the door does not take now is worked out anew a minute later, from the newest message alone.
import type { PresenceMessage } from '@fleet/protocol';
import type { EventDoor, EventOriginInfo, EventSource } from '../events/index.ts';
import type { Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';
import { changes, originOf, problemOf, readTold, type Told } from './rules.ts';

const RETRY_MS = 60_000;

export class PresenceSource implements EventSource {
  readonly name = 'presence';
  private door: EventDoor | null = null;
  private timer: NodeJS.Timeout | undefined;
  /** What was told of each computer, by its id. None: it has nothing to say, and is no origin. */
  private readonly told: FeatureState<Told>;
  /** The newest message of each computer, until all of it is told. Also while this hub has no door: what it hears then comes first once it has. */
  private readonly untold = new Map<string, PresenceMessage>();

  constructor(private readonly hub: Pick<Hub, 'bus' | 'nodes' | 'db'>) {
    this.told = hub.db.state('presence.computers', readTold);
    hub.bus.on('presence', (nodeId: string, m: PresenceMessage) => { this.untold.set(nodeId, m); this.bring(nodeId); });
  }

  start(door: EventDoor): void {
    this.stop();
    this.door = door;
    this.timer = setInterval(() => this.bringAll(), RETRY_MS).unref();
    this.bringAll();
  }

  stop(): void {
    clearInterval(this.timer);
    this.door = null;
  }

  origins(): EventOriginInfo[] {
    return [...this.told.all()].flatMap(([id, told]) => {
      const node = this.hub.nodes.get(id);
      if (!node) return [];
      const problem = problemOf(told, node.online);
      return [{ id: originOf(node, this.hub.nodes.values()), ...(problem ? { problem } : {}) }];
    });
  }

  /** A computer that is away says how it stands, whole, once it is back: what it said before that is dropped. */
  private bringAll(): void {
    for (const id of [...this.untold.keys()]) if (this.hub.nodes.get(id)?.online) this.bring(id); else this.untold.delete(id);
  }

  /** What fails here (the database) is tried again with the rest. */
  private bring(id: string): void {
    const m = this.untold.get(id), node = this.hub.nodes.get(id);
    if (!m || !node || !this.door) return;
    try { if (this.tell(m, node, this.door)) this.untold.delete(id); } catch (e) {
      console.error(`[fleet-hub] what ${id} is used for could not be told: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Whether all of it is told now. */
  private tell(m: PresenceMessage, node: { id: string; name: string }, door: EventDoor): boolean {
    const { mistake: before, ...was } = this.told.get(node.id) ?? { programs: [] };
    // With a mistake in its file a computer says nothing else: what was told stands.
    if (m.mistake) { this.told.set(node.id, { ...was, mistake: m.mistake }); return true; }
    if (m.watching || before) this.told.set(node.id, was);
    const origin = originOf(node, this.hub.nodes.values());
    for (const { event, told } of changes(was, m, node.name)) {
      const taken = door.offer(origin, event);
      if (taken !== 'kept' && taken !== 'seen') return false;
      this.told.set(node.id, told);
    }
    if (!m.watching) this.told.delete(node.id);
    return true;
  }
}
