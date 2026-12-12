// The node's link door: the outbound WebSocket to the hub (reconnect with backoff, heartbeat) and the outbox that
// queues events while it is down.
export { HubLink, type HubLinkHandlers } from './hub-link.ts';
export { Outbox } from './outbox.ts';
