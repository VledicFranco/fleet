// The domains' door (A-14, ADR-021): the owner's lives as their file describes them. It reads the file when the hub starts
// (a mistake in it ends the start, with its line), keeps which domain each worker's session is in (the hub's `Hub` asks it
// for every session a computer reports), and says what the file names that this Fleet does not have. Nothing is enforced
// here: a domain is a label until the walls (A-15).
export { domainsOrExit, type DomainsConfig } from './file.ts';
export { SessionDomains } from './sessions.ts';
export { oneFolderAtATime, type AskLimits } from './ask.ts';
export { folderWarnings, nameWarnings } from './warnings.ts';
