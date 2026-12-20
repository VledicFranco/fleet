// The one spelling of a path that exists, its links followed (ADR-021): what this computer reports of a folder is compared
// as text by the hub (the domain of a folder, one writer per folder). The system follows the links, but does not always give
// that spelling: in a container, a folder mounted from Windows or macOS answers to any capitals, and to a short name
// (`BAKERY~1`), and Linux repeats the one it was asked by. Each name is then the one its own folder lists it by.
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

/** What the computer's disk is asked, each about one path; a test brings a disk of its own. */
export interface Disk {
  /** The system's word for a path: links followed and, on Windows, every name as the disk has it. */
  native(p: string): string;
  /** Node's own walk along it: links followed, every other name as it was given. */
  walk(p: string): string;
  list(folder: string): string[];
  /** Which file or folder a path is, a link being itself: the same for two names of one. */
  id(p: string): string;
}
/** The same disk, asked without holding the thread up. */
export type PatientDisk = { [K in keyof Disk]: (p: string) => Promise<ReturnType<Disk[K]>> };

const idOf = (s: fs.BigIntStats) => `${s.dev}:${s.ino}`;
const DISK: Disk = {
  native: (p) => fs.realpathSync.native(p),
  walk: (p) => fs.realpathSync(p),
  list: (folder) => fs.readdirSync(folder),
  id: (p) => idOf(fs.lstatSync(p, { bigint: true })),
};
const PATIENT: PatientDisk = {
  native: (p) => fs.promises.realpath(p),
  walk: (p) => promisify(fs.realpath)(p),
  list: (folder) => fs.promises.readdir(folder),
  id: async (p) => idOf(await fs.promises.lstat(p, { bigint: true })),
};

/** The path's one spelling. It throws when there is nothing there. */
export function realPath(p: string, disk: Disk = DISK): string {
  const steps = spelling(p, disk);
  let step = steps.next();
  while (!step.done) step = steps.next(step.value);
  return step.value;
}

/** `realPath` without holding the thread up: the system may look for a folder on a server that is off for 20 s. */
export async function realPathAsync(p: string, disk: PatientDisk = PATIENT): Promise<string> {
  const steps = spelling(p, disk);
  let step = steps.next();
  while (!step.done) step = await Promise.resolve(step.value).then((v) => steps.next(v), (e: unknown) => steps.throw(e));
  return step.value;
}

/** One way to the spelling for both disks: it yields each answer, or the promise of one, and is handed the answer back. */
type Steps<T> = Generator<unknown, T, unknown>;

/** What the disk answers; null: it has no answer. */
function* asked<T>(question: () => T | Promise<T>): Steps<T | null> {
  try { return (yield question()) as T; } catch { return null; }
}

function* spelling(p: string, disk: Disk | PatientDisk): Steps<string> {
  const said = yield* asked(() => disk.native(p));
  // Of a folder on a mapped drive (`Z:\work`) Windows says the server's path, and cmd.exe cannot run in one of those: it
  // runs in C:\Windows instead and reports success. Such a folder keeps its drive, in place of what that is on the server.
  if (said?.startsWith('\\\\') && !p.startsWith('\\\\')) {
    const drive = path.win32.parse(p).root;
    const share = (yield* asked(() => disk.native(drive)))?.replace(/\\$/, '');
    if (share && `${said}\\`.startsWith(`${share}\\`)) return drive + said.slice(share.length + 1);
    return (yield disk.walk(p)) as string; // a link to another server
  }
  const real = said ?? (yield disk.walk(p)) as string; // nothing there, or a drive that cannot say: the walk tells which
  if (!real.startsWith('/')) return real;
  let at = '/';
  for (const name of real.split('/').filter(Boolean)) at = path.posix.join(at, yield* listedAs(at, name, disk));
  return at;
}

const letters = (name: string) => name.normalize('NFC').toLowerCase();

/** What `folder` calls the entry that is found there as `name`; as given when it cannot be listed, or lists no such one. */
function* listedAs(folder: string, name: string, disk: Disk | PatientDisk): Steps<string> {
  const names = yield* asked(() => disk.list(folder));
  if (!names || names.includes(name)) return name;
  const id = yield* asked(() => disk.id(path.posix.join(folder, name)));
  if (id === null) return name;
  // A short name says little of the long one, so any entry may be it.
  for (const n of [...names.filter((x) => letters(x) === letters(name)), ...(/~\d/.test(name) ? names : [])]) {
    if (id === (yield* asked(() => disk.id(path.posix.join(folder, n))))) return n;
  }
  return name;
}
