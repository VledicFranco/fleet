// The plugin host's door (ADR-017): the connections of the owner's accounts, run by the hub that holds the port. Inside, in
// one direction: rules.ts and store.ts (what is decided, what is kept) and guard.ts (whose code runs) <- reach.ts, child.ts,
// lease.ts, logins.ts, reader.ts and desk.ts (how a plugin reaches out) <- connection.ts (the life of one) <- drawn.ts (what
// the page and Lysica are shown of a plugin) <- host.ts (all of them, the buttons, the tools). registry.ts names them.
export { PluginHost, type ActionTarget, type HostOptions } from './host.ts';
export { ReaderDesk } from './desk.ts';
export { PLUGINS } from './registry.ts';
export { strayed } from './guard.ts';
