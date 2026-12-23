// The hub's door for what happens outside Fleet (ADR-020): the port a source implements, the desk that keeps what
// the sources bring, bounds it and records what is decided, and who tells Lysica that something waits (ADR-032). Who brings
// events is listed in parts.ts.
export type { EventDoor, EventOriginInfo, EventSource, Offered } from './port.ts';
export { EventDesk } from './desk.ts';
export { EventTeller } from './telling.ts';
