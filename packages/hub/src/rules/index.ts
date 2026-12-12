// The hub's rules door: the decisions the hub makes, as pure functions with no I/O, so each is tested alone:
// which account takes over a depleted session, who may act on a session, and what a wait waits for.
export * from './rotation.ts';
export * from './arbitration.ts';
export * from './wait.ts';
