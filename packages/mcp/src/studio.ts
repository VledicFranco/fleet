// Lysica's studio tools (ADR-005): Gemini through the hub, so the key stays on the hub and every call is audited.
// gemini_design_image, gemini_edit_image, gemini_look, gemini_search and gemini_gallery. These tools are allowed
// without a permission prompt (the node allows `mcp__fleet`), so what they touch on disk is kept to pictures inside
// the session's working directory: a local reference must resolve (links followed) inside it, must not itself be a
// link, and must start with real PNG, JPEG, WebP or GIF bytes; saveTo writes a new image file inside it and never
// overwrites one.
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { pictureType } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

const EXT_TYPE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const TYPE_EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const MEDIA_ID = /^(?:\/api\/lysica\/media\/)?([a-f0-9]{16})$/;
const MAX_FILE = 16 << 20;

/** The file system as the studio needs it (a port, so a test hands in a map). Paths are absolute. */
export interface StudioFiles {
  /** The file's bytes; refuses a symbolic link, a hard-linked file and a file over 16 MiB. */
  read(file: string): Buffer;
  exists(file: string): boolean;
  mkdir(dir: string): void;
  /** Creates the file; fails if anything (a file or a link) is already there. */
  write(file: string, data: Buffer): void;
  cwd(): string;
  /** The path with every link resolved; for a path that does not exist yet, its nearest existing folder's. A broken
   *  link on the way is refused, never treated as a folder still to be made. */
  real(file: string): string;
}
const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

export const realFiles: StudioFiles = {
  read: (f) => {
    const st = fs.lstatSync(f);
    if (st.isSymbolicLink() || st.nlink > 1) throw new Error(`${f} is a link; the studio reads only real picture files`);
    if (st.size > MAX_FILE) throw new Error(`${f} is larger than 16 MiB`);
    return fs.readFileSync(f);
  },
  exists: (f) => { try { fs.lstatSync(f); return true; } catch { return false; } },
  mkdir: (d) => { fs.mkdirSync(d, { recursive: true }); },
  write: (f, d) => { fs.writeFileSync(f, d, { flag: 'wx' }); },
  cwd: () => process.cwd(),
  real: (f) => {
    const rest: string[] = [];
    let dir = f;
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) {
      if (isLink(dir)) throw new Error(`${dir} is a broken link; the studio does not follow it`);
      rest.unshift(path.basename(dir));
      dir = path.dirname(dir);
    }
    return path.join(fs.realpathSync(dir), ...rest);
  },
};


interface Picture { id: string; url: string; mime: string; kind: string; prompt: string | null; markdown: string }

export function registerStudioTools(server: McpServer, c: FleetClient, files: StudioFiles = realFiles): void {
  const tool = registrar(server);
  /** A path the studio may touch: resolved (links included) inside the working directory, or an error in words. */
  function inside(p: string): string {
    const file = path.resolve(files.cwd(), p);
    const root = files.real(files.cwd());
    const real = files.real(file);
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`${p} is outside your working directory (${files.cwd()}); the studio only touches pictures inside it`);
    return file;
  }

  /** A picture id (or its /api/lysica/media/<id> URL) as it is; a local image file is uploaded first. */
  async function ref(r: string): Promise<string> {
    const id = MEDIA_ID.exec(r.trim())?.[1];
    if (id) return id;
    if (!EXT_TYPE[path.extname(r).toLowerCase()]) throw new Error(`${r}: a reference is a picture id or an image file (.png, .jpg, .webp, .gif)`);
    const file = inside(r);
    const data = files.read(file);
    const mimeType = pictureType(data);
    if (!mimeType) throw new Error(`${r} is not a PNG, JPEG, WebP or GIF picture (its bytes say otherwise); nothing was sent`);
    const up = await c.call<Picture>('POST', '/api/lysica/media', { mimeType, data: data.toString('base64'), name: path.basename(file) });
    return up.data.id;
  }

  /** Where saveTo points, refused before anything is painted if it is not a new image file. */
  function target(saveTo: string | undefined): string | undefined {
    if (!saveTo) return undefined;
    if (!EXT_TYPE[path.extname(saveTo).toLowerCase()]) throw new Error(`saveTo must name an image file (.png, .jpg, .webp, .gif): ${saveTo}`);
    const file = inside(saveTo);
    if (files.exists(file)) throw new Error(`${file} already exists; the studio never overwrites a file`);
    return file;
  }

  /** Writes the picture to a new file; the extension follows the picture's real type. */
  async function save(p: Picture, target: string): Promise<string> {
    let file = target;
    if (EXT_TYPE[path.extname(file).toLowerCase()] !== p.mime) file = file.slice(0, -path.extname(file).length) + (TYPE_EXT[p.mime] ?? '.png');
    const data = await c.bytes(p.url);
    // The folder may have changed while Gemini painted (another process can write here): check again, right before.
    inside(file);
    files.mkdir(path.dirname(file));
    inside(file);
    if (files.exists(file)) throw new Error(`${file} already exists; the studio never overwrites a file`);
    files.write(file, data);
    return file;
  }

  const shown = async (p: Picture, file?: string) => ({
    id: p.id, url: p.url, markdown: p.markdown, ...(file ? { savedTo: await save(p, file) } : {}),
    note: 'Put the markdown in your reply so the owner sees the picture.',
  });

  const aspect = z.enum(['1:1', '3:4', '4:3', '9:16', '16:9', '4:5', '5:4', '2:3', '3:2', '21:9']).optional();
  const refsArg = z.array(z.string()).max(6).optional().describe('reference pictures: ids from earlier results or local image files; the prompt can call them Image 1, Image 2…');
  const saveArg = z.string().optional().describe('also write the picture to this new image file (relative to your working directory); never overwrites');

  tool('gemini_design_image', 'Paint a new picture with Gemini (Nano Banana Pro). Describe a scene: subject, setting, light, colours as hex, style, framing, and any text in quotes with its exact spelling.', {
    prompt: z.string(), aspectRatio: aspect, size: z.enum(['1K', '2K', '4K']).optional(), references: refsArg, saveTo: saveArg,
  }, async (a) => {
    const file = target(a.saveTo);
    const refs = await Promise.all((a.references ?? []).map(ref));
    const p = (await c.call<Picture>('POST', '/api/lysica/images', { prompt: a.prompt, aspectRatio: a.aspectRatio, size: a.size, refs }, 240_000)).data;
    return shown(p, file);
  });

  tool('gemini_edit_image', 'Make exactly one change to an existing picture (everything else stays as it is). For several changes, edit several times.', {
    image: z.string().describe('the picture: an id from an earlier result or a local image file'), change: z.string(), references: refsArg, saveTo: saveArg,
  }, async (a) => {
    const file = target(a.saveTo);
    const id = await ref(a.image);
    const refs = await Promise.all((a.references ?? []).map(ref));
    const p = (await c.call<Picture>('POST', `/api/lysica/images/${id}/edit`, { change: a.change, refs }, 240_000)).data;
    return shown(p, file);
  });

  tool('gemini_look', 'Look at pictures with Gemini and answer a question about them: describe, review a design, read text, compare.', {
    images: z.array(z.string()).min(1).max(6).describe('picture ids or local image files'), question: z.string(),
  }, async (a) => {
    const ids = await Promise.all(a.images.map(ref));
    return (await c.call<{ text: string }>('POST', '/api/lysica/look', { ids, question: a.question })).data.text;
  });

  tool('gemini_search', 'Answer a question with Gemini grounded in Google Search: current facts, versions, docs, news. Returns the answer and its sources.', {
    question: z.string(),
  }, async (a) => (await c.call<{ text: string; sources: Array<{ title: string; url: string }> }>('POST', '/api/lysica/ask', { question: a.question, search: true })).data);

  tool('gemini_gallery', 'The most recent pictures in the studio (painted, edited or uploaded), newest first, with their markdown.', {
    limit: z.number().int().min(1).max(50).optional(),
  }, async (a) => (await c.call<{ items: Picture[] }>('GET', `/api/lysica/media?limit=${a.limit ?? 12}`)).data.items
    .map((p) => ({ id: p.id, kind: p.kind, prompt: p.prompt, markdown: p.markdown })));
}
