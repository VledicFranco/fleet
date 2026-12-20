// The port of the event door (ADR-020 §3): what a component implements to bring in what happens outside Fleet, and the
// door it is handed. A new source is its own folder and one more element of the list in main.ts; nothing here changes.
import type { NewOutsideEvent } from '@fleet/protocol';

/** One mailbox, workspace or sender of a source. `problem`, in Fleet's own words: why it brings nothing now, or what it last refused. */
export interface EventOriginInfo { id: string; domain?: string; problem?: string }

export interface EventSource {
  /** EventSourceName: `webhook`, `mail`, `clock`. */
  readonly name: string;
  /** Where its events come from now. Read at each listing and each offer, so it may change. */
  origins(): EventOriginInfo[];
  /** Begin, and keep the door: with the hub, and again after a `stop` when a rollback gives this hub the port back. */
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
