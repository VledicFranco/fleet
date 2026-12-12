// The checkout the gates check: its root, a reader, the tracked files, and the recorded exceptions
// (tools/gates/exceptions.json). Every gate module reads the repository through this file.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// GATES_ROOT: check another checkout (a worktree of an older commit, local CI's temporary tree) with this gate code.
export const ROOT = process.env.GATES_ROOT ? path.resolve(process.env.GATES_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
export const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

/** The recorded debt: { "<gate>": { "<key>": "<reason>" } }. Read once; a gate never writes it. */
export const EXC = JSON.parse(read('tools/gates/exceptions.json'));

/**
 * The files git tracks plus the new ones it would add (so a stop hook weighs a file not yet staged), minus deleted
 * ones. Paths are POSIX and relative to ROOT.
 */
export function repoFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(out.split('\0').filter(Boolean))].filter((f) => fs.existsSync(path.join(ROOT, f)));
}

/** An exception that is no longer needed is an error too: left in place it would hide the next regression. */
export function staleException(gate, key, stillFailing) {
  return EXC[gate]?.[key] && !stillFailing ? [`${key}: now passes; delete its ${gate} entry from tools/gates/exceptions.json`] : [];
}

/** An exception without a written reason is relaxing the gate (CLAUDE.md, Law 1). */
export function unreasonedExceptions(gate) {
  return Object.entries(EXC[gate] ?? {})
    .filter(([, why]) => typeof why !== 'string' || why.trim().length < 20)
    .map(([key]) => `${key}: its ${gate} exception has no reason (say why, and how it will be fixed)`);
}
