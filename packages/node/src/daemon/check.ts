// A task's done-check on this computer (RFC 002 A-4, `session.check`): does a file exist under a session's folder, and
// does it hold some words? Read-only and confined: the path is relative, and both it and the folder are resolved
// through symlinks before the containment test, so nothing outside the session's folder is ever looked at. It never
// runs anything. A refusal is an answer (`refused`), not an error, so the hub can tell «no» from «not allowed».
import fs from 'node:fs';
import path from 'node:path';

/** How much of a file is read to look for `contains`. */
export const CHECK_READ_LIMIT = 1024 * 1024;

export interface CheckResult { exists: boolean; bytes: number | null; contains: boolean | null; refused: string | null }

const refuse = (why: string): CheckResult => ({ exists: false, bytes: null, contains: null, refused: why });

export function checkFile(cwd: string, rel: string, contains?: string): CheckResult {
  if (rel.includes('\0')) return refuse('bad_path');
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return refuse('absolute_path');
  let root: string;
  try { root = fs.realpathSync(cwd); } catch { return refuse('no_folder'); }
  const inside = (p: string) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  const target = path.resolve(root, rel);
  if (!inside(target)) return refuse('outside_folder');
  let real: string;
  try {
    real = fs.realpathSync(target);
  } catch {
    return { exists: false, bytes: null, contains: null, refused: null };
  }
  if (!inside(real)) return refuse('outside_folder'); // a symlink that leads out
  const st = fs.statSync(real);
  if (!st.isFile()) return { exists: false, bytes: null, contains: null, refused: 'not_a_file' };
  if (contains === undefined) return { exists: true, bytes: st.size, contains: null, refused: null };
  const fd = fs.openSync(real, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, CHECK_READ_LIMIT));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return { exists: true, bytes: st.size, contains: buf.toString('utf8').includes(contains), refused: null };
  } finally {
    fs.closeSync(fd);
  }
}
