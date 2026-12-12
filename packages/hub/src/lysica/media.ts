// Lysica's media: the pictures she paints or edits, the ones the owner or she uploads as references. Bytes are files in
// one folder (`<hub data>/lysica/media/<id>.<ext>`), the index is the hub's SQLite (`media` table). An id is 16 hex
// characters and is the only thing a URL names, so a request can never reach another file. A picture is judged by its
// bytes, not by the type a caller claims: only real PNG, JPEG, WebP and GIF data is kept (and so ever sent to Gemini).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PICTURE_TYPES, pictureType } from '@fleet/protocol';
import type { Db, MediaRow } from '../store/index.ts';

export const IMAGE_TYPES: Record<string, string> = PICTURE_TYPES;
export const AUDIO_TYPES: Record<string, string> = { 'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3' };
const ID = /^[a-f0-9]{16}$/;
/** The largest picture the owner or a supervisor may upload, in bytes (Gemini's own output is kept whatever its size). */
export const MAX_PICTURE = 16 << 20;

export type MediaKind = 'image' | 'edit' | 'upload';
/** What the API returns for one picture: where to fetch it and the markdown that shows it in a chat. */
export interface MediaInfo { id: string; url: string; mime: string; kind: string; prompt: string | null; parent: string | null; createdAt: string; markdown: string }

export const isMediaId = (id: string): boolean => ID.test(id);
/** The base type of a MIME string, lower case, without parameters (`audio/webm;codecs=opus` → `audio/webm`). */
export const baseType = (mime: string): string => mime.split(';')[0].trim().toLowerCase();


/** Bytes refused as a picture: not one (415) or an upload over MAX_PICTURE (413). */
export class NotAPicture extends Error {
  constructor(message: string, readonly status: 413 | 415 = 415) { super(message); }
}

export class MediaStore {
  constructor(private readonly dir: string, private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  /** Keeps a picture; throws `NotAPicture` for bytes that are not one (whatever `mimeType` claims) or are too large. */
  save(m: { mimeType: string; data: Buffer; kind: MediaKind; prompt?: string; parent?: string; actor?: string }): MediaInfo {
    const mime = pictureType(m.data);
    if (!mime) throw new NotAPicture(`not a picture Lysica keeps (claimed ${baseType(m.mimeType) || 'nothing'}): only PNG, JPEG, WebP and GIF data`);
    if (m.kind === 'upload' && m.data.length > MAX_PICTURE) throw new NotAPicture(`an uploaded picture is at most ${MAX_PICTURE >> 20} MiB`, 413);
    const ext = IMAGE_TYPES[mime];
    fs.mkdirSync(this.dir, { recursive: true });
    const id = crypto.randomBytes(8).toString('hex');
    const file = `${id}.${ext}`;
    fs.writeFileSync(path.join(this.dir, file), m.data);
    const row: MediaRow = { id, file, mime, kind: m.kind, prompt: m.prompt?.slice(0, 2000) ?? null, parent: m.parent ?? null, actor: m.actor ?? null, createdAt: this.now().toISOString() };
    this.db.addMedia(row);
    return info(row);
  }

  /** The picture and its bytes, or null for an unknown id (or one whose file is gone). */
  read(id: string): { info: MediaInfo; data: Buffer } | null {
    if (!isMediaId(id)) return null;
    const row = this.db.media(id);
    if (!row) return null;
    try { return { info: info(row), data: fs.readFileSync(path.join(this.dir, row.file)) }; } catch { return null; }
  }

  list(limit = 60): MediaInfo[] {
    return this.db.recentMedia(Math.max(1, Math.min(200, limit))).map(info);
  }
}

function info(r: MediaRow): MediaInfo {
  const url = `/api/lysica/media/${r.id}`;
  const alt = (r.prompt ?? r.kind).replace(/[\[\]\n]/g, ' ').slice(0, 80).trim() || 'picture';
  return { id: r.id, url, mime: r.mime, kind: r.kind, prompt: r.prompt ?? null, parent: r.parent ?? null, createdAt: r.createdAt, markdown: `![${alt}](${url})` };
}
