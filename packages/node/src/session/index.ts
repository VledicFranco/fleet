// The node's session door: ManagedSession (one claude in a PTY, its mirror and its state), what it needs from the
// daemon (SessionHost), its launch extras, and the state machine's pure rules.
export { ManagedSession, type SessionHost } from './managed-session.ts';
export type { Conversation, Conversations } from './conversations.ts';
export { RESTARTED } from './first-prompt.ts';
export type { Cut } from './cut.ts';
export { HANDING_OFF } from './note.ts';
export { dropLeftovers, takePiece, typePictured } from './pictures.ts';
export type { LaunchExtras, ResolvedLaunch, VaultGrant } from './launch.ts';
export { restartBlocker, canaryHealth, type HookOutcome, type ResumedSession } from './signals.ts';
