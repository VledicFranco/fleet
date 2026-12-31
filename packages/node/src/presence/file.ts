// The owner's file on this computer, `<data>/presence.json`: read at every reading, so an edit needs no restart. Its shape is
// @fleet/protocol's `PresenceFile`. A mistake is told apart in two: its line, for the hub, and why, for this node's log alone,
// which quotes nothing of the file either.
import fs from 'node:fs';
import path from 'node:path';
import { PresenceFile, readChecked, type PresenceMessage } from '@fleet/protocol';

/** `file` null with no `mistake`: there is none. */
export interface ReadPresence { file: PresenceFile | null; mistake?: NonNullable<PresenceMessage['mistake']>; why?: string }

export function readPresence(file: string): ReadPresence {
  const name = path.basename(file);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? { file: null } : { file: null, mistake: { line: null }, why: `${name} cannot be read (${code ?? 'unknown error'})` };
  }
  const read = readChecked(text, PresenceFile);
  if ('value' in read) return { file: read.value };
  const [{ line, plain }, ...more] = read.problems;
  return { file: null, mistake: { line }, why: `${name}:${line}: ${plain}${more.length ? ` (and ${more.length} more)` : ''}` };
}
