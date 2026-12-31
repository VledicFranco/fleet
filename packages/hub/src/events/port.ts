// The port of the event door (ADR-020 §3): what a component implements to bring in what happens outside Fleet, and the
// door it is handed. A new source is its own folder and one more element of the list in parts.ts; nothing here changes.
import type { NewOutsideEvent } from '@fleet/protocol';

/** One sender or account of a source. `problem`, in Fleet's own words: why it brings nothing now, or what it last refused. `standIn`: it is no sender and is listed for its `problem` alone, so no workstream may wait for it. */
export interface EventOriginInfo { id: string; domain?: string; problem?: string; standIn?: true }

export interface EventSource {
  /** EventSourceName: `webhook`, `clock`. */
  readonly name: string;
  /** Where its events come from now. Read at each listing and each offer, so it may change. */
  origins(): EventOriginInfo[];
  /** Begin, and keep the door: this hub has the port, perhaps again after a `stop`, by a rollback. */
  start?(door: EventDoor): void;
  /** Another hub has the port, or this one ends: bring nothing more. One still in hand is answered `standby`: do not acknowledge it. */
  stop?(): void;
}

export interface EventDoor {
  /** Throws when `event` is not a NewOutsideEvent or `origin` is not one of the source's: the component's bug. */
  offer(origin: string, event: NewOutsideEvent): Offered;
}

/** `seen`: its key was kept before (checked first). `full`: too many wait, ask again later. `standby`: another hub serves. */
export type Offered = 'kept' | 'seen' | 'full' | 'standby';
