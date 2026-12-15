// The hub's rules door: the decisions the hub makes, as pure functions with no I/O, so each is tested alone:
// which account takes over a depleted session, who may act on a session, what a wait waits for, how far a
// supervisor's turn can be trusted when it writes (the provenance gate, RFC 002 §2), and what a task does next (A-4).
export * from './rotation.ts';
export * from './arbitration.ts';
export * from './wait.ts';
export * from './supervisor-gate.ts';
export * from './tasks.ts';
