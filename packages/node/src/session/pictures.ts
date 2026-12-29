// The pictures the owner sent a session with a message (ADR-044): files of the node's own, in `pictures` beside the session's other files, for
// Claude Code takes a picture by the path of its file. One comes in pieces (`session.picture`), and the piece that ends it has its bytes looked
// at here, whoever said what they are: its size, its id (their SHA-256) and the type they really have. Nothing of its sender's goes into a
// file's name. They go with the session (its folder is removed as it is forgotten); before that only what went with no message for a day, and
// the oldest past PICTURES_KEPT_MAX: Claude Code reads a file as its path is pasted, and its conversation keeps what it read.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NO_PICTURE, PICTURE_TYPES, PICTURE_UNSENT_MS, PICTURES_KEPT_MAX, pictureType, type RpcParams, type RpcResults, type SessionInfo } from '@fleet/protocol';
import type { Marks } from './marks.ts';

/** A file that is not whole yet, and one that went with no message. */
const PART = 'part-', UNSENT = 'new-';
/** Which are not here any more: what went with no message for a day, or what made room. By their places on the page. (nodeError, hub errors.ts, reads «It is» as a refusal by the state of things: 409.) */
const missing = (places: number[]): string => {
  const one = places.length === 1;
  return `It is missing ${one ? 'image' : 'images'} ${one ? places[0] : `${places.slice(0, -1).join(', ')} and ${places.at(-1)}`} of this message, added too long ago: add ${one ? 'that one' : 'those'} again, then send it`;
};
const BROKEN = 'It is not the image that was sent: add it again';
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? 'unknown');

interface File { file: string; size: number; at: number }

export class Pictures {
  /** `keeps`: what one session's may take. */
  constructor(private readonly dir: () => string, private readonly keeps = PICTURES_KEPT_MAX) {}

  /** Takes a piece of one, and says how much of it is here: its sender goes on from there, whatever became of an answer before. */
  piece({ id, size, from, data }: Omit<RpcParams<'session.picture'>, 'sessionId'>): RpcResults['session.picture'] {
    if (this.find(id)) return { got: size, done: true };
    const part = path.join(this.dir(), PART + id);
    try {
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
    } catch (e) {
      if ((e as { code?: unknown }).code === undefined) throw e;
      throw new Error(`its computer could not keep the image (${codeOf(e)})`); // never with the path that the system's own words hold
    }
  }

  /** The files of these, for the message they go with, and their sizes. Throws when one is not here: then none is typed. */
  take(ids: readonly string[]): { paths: string[]; sizes: number[] } {
    const files = [...new Set(ids)].map((id) => ({ id, file: this.find(id) })), gone = files.flatMap(({ file }, i) => (file ? [] : [i + 1]));
    if (gone.length) throw new Error(missing(gone));
    const paths = files.map(({ file }) => {
      const kept = path.join(this.dir(), path.basename(file!).replace(UNSENT, ''));
      if (kept !== file) fs.renameSync(file!, kept);
      fs.utimesSync(kept, new Date(), new Date()); // the oldest go first: one that is sent again is new
      return path.resolve(kept);
    });
    return { paths, sizes: paths.map((p) => fs.statSync(p).size) };
  }

  /** Removes what is not whole or went with no message, once it is a day old. */
  sweep(now = Date.now()): void {
    for (const f of this.files()) if (/^(?:part|new)-/.test(path.basename(f.file)) && now - f.at > PICTURE_UNSENT_MS) fs.rmSync(f.file, { force: true });
  }

  private broken(part: string): never {
    fs.rmSync(part, { force: true });
    throw new Error(BROKEN);
  }

  /** The oldest go where `size` more would be too much. */
  private makeRoom(size: number): void {
    this.sweep();
    const whole = this.files().filter((f) => !path.basename(f.file).startsWith(PART)).sort((a, b) => a.at - b.at);
    for (let all = whole.reduce((sum, f) => sum + f.size, size); all > this.keeps && whole.length;) {
      const oldest = whole.shift()!;
      fs.rmSync(oldest.file, { force: true });
      all -= oldest.size;
    }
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
 * As the node starts: the pictures of sessions it no longer knows go (one that ended while a forget was under way left them), and of the
 * others what went with no message for a day. What cannot be removed now is tried again at the next start.
 */
export function dropPictures(sessionsDir: string, known: ReadonlySet<string>): void {
  let ids: string[] = [];
  try { ids = fs.readdirSync(sessionsDir); } catch { return; }
  for (const id of ids) {
    const dir = picturesDir(path.join(sessionsDir, id));
    try { if (known.has(id)) new Pictures(() => dir).sweep(); else fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`[fleet-node] pictures of a session could not be removed (${codeOf(e)})`); }
  }
}

/** What of a session (managed-session.ts) they go through. */
interface Takes { info: Pick<SessionInfo, 'role'>; pictures: Pictures; marks: Pick<Marks, 'once'>; submit(text: string, only: { pictures: string[] }): Promise<{ accepted: boolean; reason?: string }> }

/** The owner's pictures go to a worker, never to the supervisor or into a login, whatever a hub asks. */
function onlyWorker(s: Takes): void { if (s.info.role !== 'worker') throw new Error('It is no worker: only a worker takes images'); }

/** RPC session.picture: the next piece of one. */
export function takePiece(s: Takes, p: RpcParams<'session.picture'>): RpcResults['session.picture'] { onlyWorker(s); return s.pictures.piece(p); }

/** RPC session.pictured: a message with pictures, typed once whatever is lost on the way (marks.ts). Its answer has their sizes, for the hub's record. */
export function typePictured(s: Takes, { mark, age, text, pictures }: RpcParams<'session.pictured'>): Promise<RpcResults['session.pictured']> {
  onlyWorker(s);
  return s.marks.once(mark, Date.now() - age, async () => { const { paths, sizes } = s.pictures.take(pictures); return { ...(await s.submit(text, { pictures: paths })), pictures: sizes }; });
}
