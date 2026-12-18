// What each running claude has started, <data>/procs.json: per session, the pid and full command line of every
// process in its tree. Read only after a crash, to end exactly those leftovers (docs/spec.md «Node data dir»).
import fs from 'node:fs';
import type { ProcInfo } from '@fleet/terminal';
import { writeJsonAtomic } from '../util.ts';

export type ProcRegistry = Record<string, ProcInfo[]>;

export function readProcs(file: string): ProcRegistry {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as ProcRegistry; } catch { return {}; }
}

export function writeProcs(file: string, r: ProcRegistry): void {
  // Command lines can carry what a session typed into its tools (a header with its vault token): the node user only.
  writeJsonAtomic(file, r, 0o600);
}
