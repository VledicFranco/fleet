// Pictures pasted by the path of their file, as Claude Code takes them: every line of a paste that ends as a picture's path does is read, a
// moment later than the paste, and `[Image #1]` stands in the prompt box for each that is one; the other lines are pasted as words, behind
// those. All of them come at once, as the last was read, also where a Ctrl-C emptied the box meanwhile (2.1.358). A path nothing could be read from stays words where the paste had no picture, and is lost beside one. What is typed meanwhile comes first.
import fs from 'node:fs';
import { sleep } from './config.mjs';
import { S } from './state.mjs';

const PATH = /\.(png|jpe?g|gif|webp)$/i;
/** Claude Code reads them while its box goes on: long enough here that an Enter right behind the paste goes in without them. */
const READ_MS = Number(process.env.FAKE_CLAUDE_READ_MS ?? 60);
const images = new Map(); // the number each has in this conversation, and what it was

const typeOf = (b) => (b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(0, 3).toString('latin1') === 'GIF' ? 'image/gif' : b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null);
const read = (file) => { try { const b = fs.readFileSync(file.trim()), type = typeOf(b); return type ? { type, bytes: b.length } : null; } catch { return null; } };

/** Whether a paste holds the path of a picture: else it is words, at once. */
export const holdsPicture = (text) => text.split('\n').some((l) => PATH.test(l.trim()));

/** Puts what a paste holds into the prompt box, once it was read. */
export async function pastePictures(text) {
  S.pasting = (S.pasting ?? 0) + 1;
  await sleep(READ_MS);
  S.pasting--;
  const lines = text.split('\n').filter((l) => l.trim()), found = lines.map((l) => (PATH.test(l.trim()) ? read(l) : null));
  if (!found.some(Boolean)) { S.input += text; return; }
  for (const p of found) if (p) { images.set(images.size + 1, p); S.input += `[Image #${images.size}] `; }
  S.input += lines.filter((l) => !PATH.test(l.trim())).join('\n');
}

/** What the model was shown with a prompt: each picture's type and size, and its words. Null: it holds none. */
export function shown(text) {
  const seen = [...text.matchAll(/\[Image #(\d+)\]/g)].map((m) => images.get(Number(m[1]))).filter(Boolean);
  return seen.length ? { seen: seen.map((p) => `${p.type} of ${p.bytes} bytes`).join(', '), words: text.replace(/\[Image #\d+\]\s*/g, '').trim() } : null;
}
