// The node's session door: ManagedSession (one claude in a PTY, its mirror and its state), what it needs from the
// daemon (SessionHost), its launch extras, and the state machine's pure rules.
export { ManagedSession, type SessionHost } from './managed-session.ts';
export type { LaunchExtras, ResolvedLaunch, VaultGrant } from './launch.ts';
export { hookOutcome, screenOutcome, summarize, restartBlocker, canaryHealth, type HookOutcome, type ResumedSession } from './signals.ts';
