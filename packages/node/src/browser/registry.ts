// Where a session's running browser is found (ADR-040): `@playwright/mcp`, started with `--bind fleet-<session>` and
// PWTEST_SERVER_REGISTRY, writes one file into that folder once its browser runs (at the session's first browser tool),
// naming the pipe the browser answers on, and takes it away as the browser ends. The folder is the session's own,
// `<data>/sessions/<id>/browser`, private (0700) and emptied at each start, as is the folder beside it that the server
// writes into by itself (`browser-out`). Only a pipe of this computer is taken from the first, and elsewhere than on
// Windows only a socket file in the node's own folder for them (`socketsDir`).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The name a session's browser is bound to, by which a session that joins it finds it. */
export const bindName = (sessionId: string): string => `fleet-${sessionId}`;

/** A session's id is never a path: the hub's word for the session to join ends up here. */
export function registryDir(dataDir: string, sessionId: string): string {
  if (!/^[\w-]{1,64}$/.test(sessionId)) throw new Error(`not a session id: ${JSON.stringify(sessionId)}`);
  return path.join(dataDir, 'sessions', sessionId, 'browser');
}

/** Where a session's browser server writes what it names by itself (a screenshot, a page saved): the session's own folder in the data dir, never its working folder. */
export function outputDir(dataDir: string, sessionId: string): string { return path.join(path.dirname(registryDir(dataDir, sessionId)), 'browser-out'); }

/** Tried again for a moment: on Windows a scanner, or a server that is just leaving, can hold a file of the last start. */
const AGAIN = { maxRetries: 3, retryDelay: 100 };

/** `dir` for one start, empty and private (0700). */
function fresh(dir: string): string {
  fs.rmSync(dir, { recursive: true, force: true, ...AGAIN });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
  return dir;
}

/** The folder for one start, empty and private: what a browser that was killed left there names a pipe that is gone. */
export const freshRegistry = (dataDir: string, sessionId: string): string => fresh(registryDir(dataDir, sessionId));

/** The folder for what one start's server writes by itself, empty and private: what the last start left there can hold a page's words. */
export const freshOutput = (dataDir: string, sessionId: string): string => fresh(outputDir(dataDir, sessionId));

/** The longest path of a socket file, as Playwright counts it (bytes), and the longest name it gives one (`<16 hex>.sock`) in its `browser` folder. */
const SOCKET_PATH_MAX = 103, SOCKET_NAME_MAX = '/browser/'.length + 21;

/**
 * Where the sessions' browsers put their socket files (PWTEST_SOCKETS_DIR): `<data>/pw`, or, under a data dir so long
 * that a socket's path would not fit, a folder named after the data dir in the system's temp folder. Null on Windows,
 * where a browser answers on a named pipe. Names only: `privateDir` makes it.
 */
export function socketsDir(dataDir: string, platform: NodeJS.Platform = process.platform, tmp: string = os.tmpdir()): string | null {
  if (platform === 'win32') return null;
  const own = path.posix.join(dataDir, 'pw');
  if (Buffer.byteLength(own) + SOCKET_NAME_MAX <= SOCKET_PATH_MAX) return own;
  return path.posix.join(tmp, `fleet-pw-${createHash('sha256').update(dataDir).digest('hex').slice(0, 8)}`);
}

/**
 * Makes `dir` a folder of this user alone (0700). One that is there already and is no folder, or another user's (a
 * folder made ahead in a shared temp folder), is refused: a socket in it would be theirs to open.
 */
export function privateDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  const uid = process.getuid?.();
  if (!st.isDirectory() || (uid !== undefined && st.uid !== uid)) throw new Error('the folder for the browsers\' sockets is not a folder of this user: move it aside');
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
  return dir;
}

/**
 * A pipe (Windows) or, elsewhere, a socket file in the node's own folder for them (`sockets`, as `socketsDir` names
 * it): never an address on a network, and never a socket somewhere another user could have put one.
 */
export function localEndpoint(e: unknown, sockets: string | null, platform: NodeJS.Platform = process.platform): e is string {
  if (typeof e !== 'string' || e.length > 1024) return false;
  if (platform === 'win32') return /^\\\\\.\\pipe\\[^\\/]+$/.test(e);
  return sockets !== null && /^[\w.-]+\.sock$/.test(path.posix.basename(e)) && e === path.posix.join(sockets, 'browser', path.posix.basename(e));
}

/** A running browser as its file says it: where it answers, and which kind it is. */
export interface Found { endpoint: string; kind: 'chromium' | 'firefox' | 'webkit' }

/** A file of a registry folder is read only if it is a plain file of at most this size. */
const DESCRIPTOR_MAX = 65536;

/**
 * What a plain file holds, or null for anything else: a named pipe would hold the daemon until somebody wrote to it,
 * so it is opened without waiting, a link is not followed, and what was opened is what is judged.
 */
export function readPlain(file: string): string | null {
  const c = fs.constants;
  let fd: number;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    fd = fs.openSync(file, c.O_RDONLY | (c.O_NONBLOCK ?? 0) | (c.O_NOFOLLOW ?? 0));
  } catch { return null; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > DESCRIPTOR_MAX) return null;
    const buf = Buffer.alloc(st.size);
    return buf.subarray(0, fs.readSync(fd, buf, 0, st.size, 0)).toString('utf8');
  } catch { return null; } finally { fs.closeSync(fd); }
}

/** The browser bound to `sessionId` in `dir`, or null: no file, none with its name, or one that names no pipe of this computer. */
export function findBrowser(dir: string, sessionId: string, sockets: string | null): Found | null {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const n of names) {
    let d: { title?: unknown; endpoint?: unknown; browser?: { browserName?: unknown } };
    const text = readPlain(path.join(dir, n));
    if (text === null) continue;
    try { d = JSON.parse(text) as typeof d; } catch { continue; } // being written
    if (typeof d !== 'object' || d === null || d.title !== bindName(sessionId) || !localEndpoint(d.endpoint, sockets)) continue;
    const kind = d.browser?.browserName;
    return { endpoint: d.endpoint, kind: kind === 'firefox' || kind === 'webkit' ? kind : 'chromium' };
  }
  return null;
}
