// A task's done-check on this computer (RFC 002 A-4, `session.check`): does a file exist under a session's folder,
// does it hold some words, and was it changed since the task's worker started? Read-only and confined: the path is
// relative, both it and the folder are resolved through symlinks before the containment test, and the file is opened
// without following a last-part link and without blocking; the open descriptor must then be the very file the test
// approved (device and inode), so a part of the path swapped for a link in between is refused, and nothing stalls the
// daemon. It never runs anything. A refusal is an
// answer (`refused`), not an error, so the hub can tell «no» from «not allowed».
import fs from 'node:fs';
import path from 'node:path';
import { realPath } from '../workdirs/index.ts';

/** How much of a file is read to look for `contains`. */
export const CHECK_READ_LIMIT = 1024 * 1024;

export interface CheckResult { exists: boolean; bytes: number | null; contains: boolean | null; fresh: boolean | null; refused: string | null }

const refuse = (why: string): CheckResult => ({ exists: false, bytes: null, contains: null, fresh: null, refused: why });
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0; // 0 on Windows, where junctions are caught by the realpath test
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;

export function checkFile(cwd: string, rel: string, contains?: string, since?: string): CheckResult {
  if (rel.includes('\0')) return refuse('bad_path');
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return refuse('absolute_path');
  let root: string;
  try { root = realPath(cwd); } catch { return refuse('no_folder'); }
  const inside = (p: string) => {
    const r = path.relative(root, p);
    return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
  };
  const target = path.resolve(root, rel);
  if (!inside(target)) return refuse('outside_folder');
  let real: string;
  try {
    real = realPath(target);
  } catch {
    return { exists: false, bytes: null, contains: null, fresh: null, refused: null };
  }
  if (!inside(real)) return refuse('outside_folder'); // a symlink that leads out
  let fd: number;
  try { fd = fs.openSync(real, fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK); } catch { return refuse('cannot_open'); }
  try {
    const st = fs.fstatSync(fd);
    // bigint: Windows file ids can exceed 2^53, and two files must not compare equal.
    const id = fs.fstatSync(fd, { bigint: true });
    let now: string;
    let approved: fs.BigIntStats;
    try { now = realPath(target); approved = fs.statSync(now, { bigint: true }); } catch { return refuse('changed'); }
    if (!inside(now) || approved.ino !== id.ino || approved.dev !== id.dev) return refuse('changed');
    if (!st.isFile()) return { exists: false, bytes: null, contains: null, fresh: null, refused: 'not_a_file' };
    const fresh = since ? st.mtimeMs >= Date.parse(since) : null;
    if (contains === undefined) return { exists: true, bytes: st.size, contains: null, fresh, refused: null };
    const buf = Buffer.alloc(Math.min(st.size, CHECK_READ_LIMIT));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return { exists: true, bytes: st.size, contains: buf.toString('utf8').includes(contains), fresh, refused: null };
  } finally {
    fs.closeSync(fd);
  }
}
