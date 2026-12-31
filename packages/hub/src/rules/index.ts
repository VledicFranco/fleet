// The hub's rules door: the decisions the hub makes, as pure functions with no I/O, so each is tested alone:
// which account takes over a depleted session, which accounts are at their session cap, who may act on a session, what
// a wait waits for, how far a supervisor's turn can be trusted when it writes (the provenance gate, RFC 002 §2), what a
// task does next (A-4), which nodes a release moves first and how long it waits for each, what a spawn may ask of
// the vault and a browser, what of a session's question may be written down (ADR-010), and who may watch, hold, read and
// join a session's browser (ADR-040); and when an account has only enough left for what cannot wait (ADR-038).
export * from './asked.ts';
export * from './rotation.ts';
export * from './caps.ts';
export * from './low.ts';
export * from './budget.ts';
export * from './rollout.ts';
export * from './arbitration.ts';
export * from './wait.ts';
export * from './supervisor-gate.ts';
export * from './tasks.ts';
export * from './vault.ts';
export * from './views.ts';
