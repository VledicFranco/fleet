// The node's accounts door: the rules of an account's status (pure) and where its config dir lives.
export { statusAfterAuth, loginAfterAuth, afterUsage, afterLimit, resetPassed, type AccountEvent } from './rules.ts';
export { prepareAccountDir, statuslineCommandOf, type AccountDirInput } from './dirs.ts';
