// The pictures the owner sent a session with a message (ADR-044): files of the node's own, in `pictures` beside the session's other files, for
// Claude Code takes a picture by the path of its file. One comes in pieces (`session.picture`), and the piece that ends it has its bytes looked
// at here, whoever said what they are: its size, its id (their SHA-256) and the type they really have. Nothing of its sender's goes into a
// file's name. They go with the session (its folder is removed as it is forgotten); before that only what was typed with no message for a day, and
// the oldest past PICTURES_KEPT_MAX: Claude Code reads a file as its path is pasted, and its conversation keeps what it read.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NO_PICTURE, PICTURE_TYPES, PICTURE_UNSENT_MS, PICTURES_KEPT_MAX, pictureType, type RpcParams, type RpcResults, type SessionInfo } from '@fleet/protocol';
import { loggedCode } from '../util.ts';
import type { Marks } from './marks.ts';

/** A file that is not whole yet, and one that was typed with no message. */
const PART = 'part-', UNSENT = 'new-';
/** Which are not here any more: what was typed with no message for a day, or what made room. By their places on the page. (nodeError, hub errors.ts, reads «It is» as a refusal by the state of things: 409.) */
const missing = (places: number[]): string => {
  const one = places.length === 1;
  return `It is missing ${one ? 'image' : 'images'} ${one ? places[0] : `${places.slice(0, -1).join(', ')} and ${places.at(-1)}`} of this message, added too long ago: add ${one ? 'that one' : 'those'} again, then send it`;
};
const BROKEN = 'It is not the image that was sent: add it again';
const NOT_KEPT = (code: string) => `its computer could not keep the image (${code})`, NOT_READ = (code: string) => `It was not able to read the images on its computer (${code}), so nothing was typed: send this again`;
/** Does something with its files. Where the system refuses it, only what failed and its code go on, and which file it was goes in this node's log (`loggedCode`). */
function onDisk<T>(failed: (code: string) => string, does: () => T): T {
  try { return does(); } catch (e) {
    if ((e as { code?: unknown } | null)?.code === undefined) throw e; // said here, in words of Fleet's
    throw new Error(failed(loggedCode('a session\'s images', e)));
  }
}
/** The oldest go first, and one that no message took by its age: what is added or sent again is new. */
const isNew = (file: string): void => { const now = new Date(); fs.utimesSync(file, now, now); };

interface File { file: string; size: number; at: number }

export class Pictures {
  /** `keeps`: what one session's may take. */
  constructor(private readonly dir: () => string, private readonly keeps = PICTURES_KEPT_MAX) {}

  /** Takes a piece of one, and says how much of it is here: its sender goes on from there, whatever became of an answer before. */
  piece({ id, size, from, data }: Omit<RpcParams<'session.picture'>, 'sessionId'>): RpcResults['session.picture'] {
    const part = path.join(this.dir(), PART + id);
    return onDisk(NOT_KEPT, () => {
      const has = this.find(id);
      if (has) { isNew(has); return { got: size, done: true }; }
      fs.mkdirSync(this.dir(), { recursive: true, mode: 0o700 });
      if (process.platform !== 'win32') fs.chmodSync(this.dir(), 0o700);
      const had = sizeOf(part) ?? 0;
      if (from !== had) return { got: had, done: false };
      const bytes = Buffer.from(data, 'base64');
      if (had + bytes.length > size) return this.broken(part);
      fs.appendFileSync(part, bytes, { mode: 0o600 });
      if (had + bytes.length < size) return { got: had + bytes.length, done: false };
      const whole = fs.readFileSync(part), type = pictureType(whole);
      if (whole.length !== size || crypto.createHash('sha256').update(whole).digest('hex').slice(0, id.length) !== id) return this.broken(part);
      if (!type) { fs.rmSync(part, { force: true }); throw new Error(NO_PICTURE); }
      this.makeRoom(size);
      fs.renameSync(part, path.join(this.dir(), `${UNSENT}${id}.${PICTURE_TYPES[type]}`));
      return { got: size, done: true };
    });
  }

  /** How large each of these is, which a message is to go in with. Throws when one is not here: then nothing of it is typed. */
  sizes(ids: readonly string[]): number[] {
    return onDisk(NOT_READ, () => this.these(ids).map((file) => { isNew(file); return fs.statSync(file).size; }));
  }

  /** Their paths, for the paste that comes in this very step: from here on they are kept with the session. All of them or none: what is refused, here or before this, leaves them to go as what was never sent does. */
  take(ids: readonly string[]): string[] {
    const taken: Array<{ file: string; kept: string }> = [];
    return onDisk(NOT_READ, () => {
      try {
        for (const file of this.these(ids)) {
          const kept = path.join(this.dir(), path.basename(file).replace(UNSENT, ''));
          if (kept !== file) fs.renameSync(file, kept);
          taken.push({ file, kept });
        }
      } catch (e) {
        for (const { file, kept } of taken) try { fs.renameSync(kept, file); } catch { /* it stays with the session */ }
        throw e;
      }
      return taken.map(({ kept }) => path.resolve(kept));
    });
  }

  /** Removes what is not whole or was typed with no message, once it is a day old. One that is held stays till the next time. */
  sweep(now = Date.now()): void {
    for (const f of this.files()) if (/^(?:part|new)-/.test(path.basename(f.file)) && now - f.at > PICTURE_UNSENT_MS) this.drop(f.file);
  }

  /** Removes one. Where another program holds it (a virus scan, a viewer), it stays, and the code of why is given. */
  private drop(file: string): string | null {
    try { fs.rmSync(file, { force: true }); return null; } catch (e) { return loggedCode('an image could not be removed', e); }
  }

  private broken(part: string): never {
    fs.rmSync(part, { force: true });
    throw new Error(BROKEN);
  }

  /** The oldest go where `size` more would be too much, the next one in the place of one that is held. Throws where too many are. */
  private makeRoom(size: number): void {
    this.sweep();
    const whole = this.files().filter((f) => !path.basename(f.file).startsWith(PART)).sort((a, b) => a.at - b.at);
    let all = whole.reduce((sum, f) => sum + f.size, size), held: string | null = null;
    for (const f of whole) {
      if (all <= this.keeps) return;
      const why = this.drop(f.file);
      if (why) held ??= why; else all -= f.size;
    }
    if (held && all > this.keeps) throw new Error(NOT_KEPT(held));
  }

  /** Their files, each once. */
  private these(ids: readonly string[]): string[] {
    const files = [...new Set(ids)].map((id) => this.find(id)), gone = files.flatMap((file, i) => (file ? [] : [i + 1]));
    if (gone.length) throw new Error(missing(gone));
    return files as string[];
  }

  /** The file of the picture with this id, whole: by the names Fleet gives alone. */
  private find(id: string): string | null {
    for (const name of Object.values(PICTURE_TYPES).flatMap((ext) => [`${id}.${ext}`, `${UNSENT}${id}.${ext}`])) {
      const file = path.join(this.dir(), name);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  private files(): File[] {
    let names: string[] = [];
    try { names = fs.readdirSync(this.dir()); } catch { /* it had none */ }
    return names.flatMap((name) => {
      const file = path.join(this.dir(), name), s = fs.statSync(file, { throwIfNoEntry: false });
      return s?.isFile() ? [{ file, size: s.size, at: s.mtimeMs }] : [];
    });
  }
}

const sizeOf = (file: string): number | undefined => fs.statSync(file, { throwIfNoEntry: false })?.size;

/** Where a session keeps them: in its own folder, which goes as it is forgotten. */
export const picturesDir = (sessionDir: string): string => path.join(sessionDir, 'pictures');

/**
 * As the node starts: the folder of a session it no longer knows goes, pictures and all (one of Fleet's own, or one whose forget was under way, as the node
 * was killed), and of the others' pictures what was typed with no message for a day. What cannot be removed now is tried again at the next start.
 */
export function dropLeftovers(sessionsDir: string, known: ReadonlySet<string>): void {
  let ids: string[] = [];
  try { ids = fs.readdirSync(sessionsDir); } catch { return; }
  for (const id of ids) {
    const dir = path.join(sessionsDir, id);
    try { if (known.has(id)) new Pictures(() => picturesDir(dir)).sweep(); else fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { loggedCode('what a session left could not be removed', e); }
  }
}

/** What of a session (managed-session.ts) they go through. */
interface Takes { info: Pick<SessionInfo, 'role'>; pictures: Pictures; marks: Pick<Marks, 'once'>; submit(text: string, only: { pictures: () => readonly string[] }): Promise<{ accepted: boolean; reason?: string }> }

/** The owner's pictures go to a worker, never to the supervisor or into a login, whatever a hub asks. */
function onlyWorker(s: Takes): void { if (s.info.role !== 'worker') throw new Error('It is no worker: only a worker takes images'); }

/** RPC session.picture: the next piece of one. */
export function takePiece(s: Takes, p: RpcParams<'session.picture'>): RpcResults['session.picture'] { onlyWorker(s); return s.pictures.piece(p); }

/** RPC session.pictured: a message with pictures, typed once whatever is lost on the way (marks.ts). Its answer has their sizes, for the hub's record. */
export function typePictured(s: Takes, { mark, age, text, pictures }: RpcParams<'session.pictured'>): Promise<RpcResults['session.pictured']> {
  onlyWorker(s);
  return s.marks.once(mark, Date.now() - age, async () => { const sizes = s.pictures.sizes(pictures); return { ...(await s.submit(text, { pictures: () => s.pictures.take(pictures) })), pictures: sizes }; });
}
