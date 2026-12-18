// The hub's vault door (ADR-009): sessions' vault tokens, minted at spawn, kept hashed, checked on the session route
// and dropped with their session. The secrets themselves are @fleet/vault's.
export { SessionGrants, hashToken, type TokenCheck } from './grants.ts';
