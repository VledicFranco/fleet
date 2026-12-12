// Lysica's studio tools against a stub hub client and in-memory files (and once against the real disk): the five tools
// exist; a local reference is uploaded only when it is a real picture file inside the working directory and not a link;
// saveTo writes a new image file inside it with the picture's real extension and never overwrites; every failure is a
// tool error with words, not a throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FleetClient } from './index.ts';
import { registerStudioTools, realFiles, type StudioFiles } from './index.ts';

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
const ID = 'aaaaaaaaaaaaaaaa';
const NEW = 'bbbbbbbbbbbbbbbb';
/** The first bytes of a PNG, as the fake disk's latin1 text. */
const PNG = '\x89PNG\r\n\x1a\n-moon';

function setup(disk: Record<string, string> = {}) {
  const tools = new Map<string, Handler>();
  const server = { tool: (name: string, _d: string, _s: unknown, cb: Handler) => { tools.set(name, cb); } };
  const calls: Array<[string, string, unknown]> = [];
  const pic = (id: string, mime = 'image/jpeg') => ({ id, url: `/api/lysica/media/${id}`, mime, kind: 'image', prompt: 'p', markdown: `![p](/api/lysica/media/${id})` });
  const client = {
    call: async (method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      if (path === '/api/lysica/media' && method === 'POST') return { status: 200, data: { ...pic('cccccccccccccccc', 'image/png'), kind: 'upload' } };
      if (path === '/api/lysica/look') return { status: 200, data: { text: 'a cute elf' } };
      if (path === '/api/lysica/ask') return { status: 200, data: { text: 'Node 26', sources: [{ title: 't', url: 'u' }] } };
      if (path.startsWith('/api/lysica/media?')) return { status: 200, data: { items: [pic(ID)] } };
      return { status: 200, data: pic(NEW) };
    },
    bytes: async (path: string) => Buffer.from(`bytes of ${path}`),
  } as unknown as FleetClient;
  const files: StudioFiles = {
    cwd: () => '/camp',
    read: (f) => { if (!(f in disk)) throw new Error(`ENOENT ${f}`); return Buffer.from(disk[f], 'latin1'); },
    exists: (f) => f in disk,
    mkdir: () => {},
    write: (f, d) => { disk[f] = d.toString(); },
    real: (f) => f,
  };
  registerStudioTools(server as never, client, files);
  const run = async (name: string, args: Record<string, unknown>) => tools.get(name)!(args);
  return { tools, calls, disk, run };
}

test('registers the five studio tools', () => {
  assert.deepEqual([...setup().tools.keys()].sort(), ['gemini_design_image', 'gemini_edit_image', 'gemini_gallery', 'gemini_look', 'gemini_search']);
});

test('design: ids pass through, local image files are uploaded first, and the reply carries the markdown', async () => {
  const t = setup({ '/camp/refs/moon.png': PNG });
  const r = await t.run('gemini_design_image', { prompt: 'a glade', aspectRatio: '16:9', references: [ID, `/api/lysica/media/${ID}`, 'refs/moon.png'] });
  assert.equal(r.isError, undefined);
  const out = JSON.parse(r.content[0].text);
  assert.equal(out.markdown, `![p](/api/lysica/media/${NEW})`);
  const upload = t.calls.find(([, p]) => p === '/api/lysica/media')!;
  assert.deepEqual(upload[2], { mimeType: 'image/png', data: Buffer.from(PNG, 'latin1').toString('base64'), name: 'moon.png' });
  const paint = t.calls.find(([, p]) => p === '/api/lysica/images')!;
  assert.deepEqual((paint[2] as { refs: string[] }).refs, [ID, ID, 'cccccccccccccccc']);
});

test('a reference that is not an image file is refused before anything leaves the machine', async () => {
  const t = setup({ '/home/me/.ssh/id_ed25519': 'SECRET' });
  const r = await t.run('gemini_look', { images: ['/home/me/.ssh/id_ed25519'], question: 'what is this?' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /picture id or an image file/);
  assert.equal(t.calls.length, 0);
});

test('a picture outside the working directory, or one whose bytes are not a picture, never leaves the machine', async () => {
  const t = setup({ '/home/me/photo.png': PNG, '/camp/notes.png': 'NOT-AN-IMAGE secret text' });
  for (const p of ['/home/me/photo.png', '../home/me/photo.png']) {
    const r = await t.run('gemini_look', { images: [p], question: 'q' });
    assert.match(r.content[0].text, /outside your working directory/, p);
  }
  assert.match((await t.run('gemini_look', { images: ['notes.png'], question: 'q' })).content[0].text, /not a PNG, JPEG, WebP or GIF/);
  assert.match((await t.run('gemini_design_image', { prompt: 'x', saveTo: '/tmp/elsewhere/out.png' })).content[0].text, /outside your working directory/);
  assert.equal(t.calls.length, 0);
});

test('on the real disk: a link is refused (even one to a real picture inside), so is a folder link that leaves', async () => {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-studio-test-')));
  const camp = path.join(top, 'camp');
  const away = path.join(top, 'away');
  fs.mkdirSync(camp); fs.mkdirSync(away);
  fs.writeFileSync(path.join(away, 'secret.png'), Buffer.from(PNG, 'latin1'));
  fs.writeFileSync(path.join(camp, 'real.png'), Buffer.from(PNG, 'latin1'));
  fs.symlinkSync(path.join(away, 'secret.png'), path.join(camp, 'c.png'));
  fs.symlinkSync(path.join(camp, 'real.png'), path.join(camp, 'alias.png'));
  fs.symlinkSync(away, path.join(camp, 'door'));
  try {
    const files: StudioFiles = { ...realFiles, cwd: () => camp };
    const calls: string[] = [];
    const tools = new Map<string, (a: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>>();
    // While the picture is fetched, another process turns camp/race into a link to the folder outside (the race).
    fs.mkdirSync(path.join(camp, 'race'));
    const swap = () => { fs.rmSync(path.join(camp, 'race'), { recursive: true }); fs.symlinkSync(away, path.join(camp, 'race')); };
    const client = {
      call: async (_m: string, p: string) => { calls.push(p); return { status: 200, data: { id: 'cccccccccccccccc', mime: 'image/png', url: '/x' } }; },
      bytes: async () => { swap(); return Buffer.from(PNG, 'latin1'); },
    } as unknown as FleetClient;
    registerStudioTools({ tool: (n: string, _d: string, _s: unknown, cb: never) => { tools.set(n, cb); } } as never, client, files);
    const look = async (p: string) => (await tools.get('gemini_look')!({ images: [p], question: 'q' })).content[0].text;
    assert.match(await look('c.png'), /outside your working directory/);
    assert.match(await look('alias.png'), /is a link/);
    assert.match(await look('door/secret.png'), /outside your working directory/);
    assert.match((await tools.get('gemini_design_image')!({ prompt: 'x', saveTo: 'door/new.png' })).content[0].text, /outside your working directory/);
    fs.symlinkSync(path.join(top, 'nowhere'), path.join(camp, 'broken'));
    assert.match((await tools.get('gemini_design_image')!({ prompt: 'x', saveTo: 'broken/deep/new.png' })).content[0].text, /broken link/);
    fs.linkSync(path.join(away, 'secret.png'), path.join(camp, 'hard.png'));
    assert.match(await look('hard.png'), /is a link/, 'a hard link to a picture outside is refused too');
    assert.equal(fs.existsSync(path.join(away, 'new.png')), false);
    assert.deepEqual(calls, [], 'nothing was uploaded or painted');
    assert.match((await tools.get('gemini_design_image')!({ prompt: 'x', saveTo: 'race/new.png' })).content[0].text, /outside your working directory/);
    assert.deepEqual(fs.readdirSync(away).sort(), ['secret.png'], 'nothing was written outside, even after the swap');
    calls.length = 0;
    await look('real.png');
    assert.deepEqual(calls, ['/api/lysica/media', '/api/lysica/look'], 'a real picture inside is uploaded, then looked at');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});

test('saveTo writes a new file with the real extension, never overwrites, and is refused before anything is painted', async () => {
  const t = setup({ '/camp/taken.jpg': 'old' });
  const r = await t.run('gemini_edit_image', { image: ID, change: 'add a hat', saveTo: 'out/logo.png' });
  const out = JSON.parse(r.content[0].text);
  assert.equal(out.savedTo, '/camp/out/logo.jpg', 'the picture is a JPEG, so the file is .jpg');
  assert.equal(t.disk['/camp/out/logo.jpg'], `bytes of /api/lysica/media/${NEW}`);
  assert.ok(t.calls.some(([m, p, b]) => m === 'POST' && p === `/api/lysica/images/${ID}/edit` && (b as { change: string }).change === 'add a hat'));
  const before = t.calls.length;
  const again = await t.run('gemini_design_image', { prompt: 'x', saveTo: 'taken.jpg' });
  assert.equal(again.isError, true);
  assert.match(again.content[0].text, /already exists/);
  assert.equal(t.disk['/camp/taken.jpg'], 'old');
  const notImage = await t.run('gemini_design_image', { prompt: 'x', saveTo: 'notes.txt' });
  assert.match(notImage.content[0].text, /must name an image file/);
  assert.equal(t.calls.length, before, 'nothing is painted (or paid for) when the file could not be saved');
});

test('look, search and gallery answer with the hub\'s words', async () => {
  const t = setup();
  assert.equal((await t.run('gemini_look', { images: [ID], question: 'q' })).content[0].text, 'a cute elf');
  assert.deepEqual(JSON.parse((await t.run('gemini_search', { question: 'node?' })).content[0].text), { text: 'Node 26', sources: [{ title: 't', url: 'u' }] });
  assert.deepEqual(t.calls.find(([, p]) => p === '/api/lysica/ask')![2], { question: 'node?', search: true });
  assert.equal(JSON.parse((await t.run('gemini_gallery', { limit: 3 })).content[0].text)[0].id, ID);
  assert.ok(t.calls.some(([, p]) => p === '/api/lysica/media?limit=3'));
});
