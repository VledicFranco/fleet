// The hub's door for what happens outside Fleet (ADR-020): the port a source implements, and the desk that keeps what
// the sources bring, bounds it and records what is decided. Who brings events is listed in parts.ts.
export type { EventDoor, EventOriginInfo, EventSource, Offered } from './port.ts';
export { EventDesk, type EventDeskOptions } from './desk.ts';
