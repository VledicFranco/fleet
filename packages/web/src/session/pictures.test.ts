// The images beside the words in a session's prompt box: how they come in, when the message may go and with what, and that nothing of it is lost
// where it does not arrive.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_PICTURE, NOT_BACK_YET, PICTURE_MAX, PICTURES_MAX } from '@fleet/protocol/browser';
import { NOT_TAKEN, takeUp, trayOf, wsManager } from '../data/index.ts';
import { calls, draw, happens, hub, hubSocket, newPage, put, refusal, takesPrompts, wait } from '../page.testkit.ts';
import { keepsKeys } from '../kit/index.ts';
import { pastedPictures } from './Pictures.tsx';
import { ID, NODE, pick, PNG, png, sent, session, settled, stands, states, takesPictures, view } from './pictures.testkit.ts';

let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens({ nodes: [NODE] }); });
afterEach(() => wsManager.stop());

test('picked, each goes to the computer as it comes, and the message names them, with words or without; then the box is empty', async () => {
  const s = session('p1'), at = takesPrompts('p1');
  takesPictures('p1');
  const p = await draw(view(s));
  assert.equal(p.props('composer-send').disabled, true);
  await pick(p, png(1), png(2));
  assert.deepEqual([states(p), p.text('pictures-heard')], [[2, null, false], '2 images to send.']);
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/pictures')).map((c) => c.body), [1, 2].map((n) => ({ data: Buffer.from([...PNG, n]).toString('base64') })));
  await p.fire('composer', 'onChange', { target: { value: 'what is this?' } });
  await p.tap('composer-send');
  await wait(50);
  await pick(p, png(3));
  await p.tap('composer-send');
  await wait(50);
  assert.deepEqual(at.asked.map(({ mark, age, ...b }) => b), [{ pictures: [ID(1), ID(2)], caption: 'what is this?' }, { pictures: [ID(3)] }]);
  assert.deepEqual([states(p), p.props('composer').value], [[0, null, true], '']);
  await p.close();
});

test('nothing is sent while one is on its way or did not get there; that one is tried again, or taken out', async () => {
  const p = await draw(view(session('p2')));
  let answer: ((r: object) => void) | null = null;
  hub.set('/api/sessions/p2/pictures', () => new Promise((is) => { answer = is; }));
  await p.fire('composer', 'onChange', { target: { value: 'look' } });
  await pick(p, png());
  assert.deepEqual([states(p), p.text('pictures-heard'), p.text('composer-holds')], [[1, null, true], 'Adding 1 image…', null]);
  await wait(700);
  assert.equal(p.text('composer-holds'), 'The images are still on their way to its computer.', 'why Send waits, once it takes a while');
  await p.fire('composer', 'onKeyDown', { key: 'Enter', metaKey: true, preventDefault: () => undefined });
  assert.equal(calls.some((c) => c.path.endsWith('/prompt')), false);
  answer!({ id: ID(1) });
  await settled();
  assert.deepEqual([states(p), p.text('composer-holds')], [[1, null, false], null]);
  hub.set('/api/sessions/p2/pictures', () => { throw refusal('its computer could not keep the image (ENOSPC)', 400); });
  await pick(p, png(2));
  assert.deepEqual(states(p), [2, 'Image 2: Its computer could not keep the image (ENOSPC).', true]);
  assert.equal(p.text('composer-holds'), 'Remove the image that was not taken, or try it again.');
  takesPictures('p2');
  await stands();
  await p.tap('picture-again');
  await settled();
  // The hub gives this one the id of the first: the same picture is there once.
  assert.deepEqual(states(p), [1, null, false]);
  await p.tap('picture-remove');
  assert.deepEqual([states(p), p.props('composer').value], [[0, null, false], 'look'], 'the words stay');
  await p.close();
});

test('the network that goes costs nothing: a picture is sent again by itself; a message that nobody answers goes again with the same mark', async () => {
  const at = takesPrompts('p3'), p = await draw(view(session('p3')));
  let tries = 0;
  hub.set('/api/sessions/p3/pictures', () => { if (++tries < 3) throw new TypeError('Failed to fetch'); return { id: ID(1) }; });
  await pick(p, png());
  for (let i = 0; i < 2; i++) { await wait(3100); await settled(); }
  assert.deepEqual([tries, states(p)], [3, [1, null, false]]);
  at.lost = 'back';
  await p.tap('composer-send');
  await wait(50);
  assert.match(p.text('composer-looking')!, /goes in only once:.*1 image/);
  at.lost = null;
  await wait(3000);
  assert.deepEqual([at.typed.length, new Set(at.asked.map((b) => b.mark)).size, p.text('composer-looking'), states(p)], [1, 1, null, [0, null, true]]);
  await p.close();
});

test('a message that is refused leaves its words and its images in the box, with why; one of images alone too', async () => {
  const at = takesPrompts('p4'), p = await draw(view(session('p4')));
  takesPictures('p4');
  at.says = () => { throw refusal('It has words in its prompt box'); };
  await pick(p, png());
  await p.fire('composer', 'onChange', { target: { value: 'look' } });
  await p.tap('composer-send');
  await wait(50);
  assert.deepEqual([states(p), p.props('composer').value, p.text('composer-error')], [[1, null, false], 'look', 'It has words in its prompt box']);
  assert.match(localStorage.getItem('fleet.pictures.p4')!, new RegExp(ID(1)), 'and stay for a page opened anew');
  await p.fire('composer', 'onChange', { target: { value: '' } });
  await p.tap('composer-send');
  await wait(50);
  assert.deepEqual([states(p), p.text('composer-error')], [[1, 'It has words in its prompt box.', false], null]);
  // Typed in part: a reason in the answer is the same.
  at.says = () => ({ accepted: false, reason: 'Its prompt box does not show the images' });
  await p.tap('composer-send');
  await wait(50);
  assert.deepEqual(states(p), [1, 'Its prompt box does not show the images.', false]);
  await p.close();
});

test('what is no image, is too large or is one too many is said, and never sent', async () => {
  const p = await draw(view(session('p5')));
  takesPictures('p5');
  await pick(p, new File(['<html>'], 'x.png', { type: 'image/png' }), Object.defineProperty(png(), 'size', { value: PICTURE_MAX + 1 }));
  assert.match(p.text('pictures-wrong')!, new RegExp(`^Image 1: ${NO_PICTURE.replace('that', 'That')}\\.Image 2: An image can have 10 MB at the most\\.$`));
  assert.equal(calls.some((c) => c.path.endsWith('/pictures')), false);
  await pick(p, ...Array.from({ length: PICTURES_MAX }, (_, i) => png(i)));
  assert.equal(p.with('pictures', 'data-state'), PICTURES_MAX);
  assert.match(p.text('pictures-wrong')!, /One message can carry 10 images at the most\.$/);
  await p.close();
});

test('a computer with an older Fleet: its owner is told to update it, and no picker opens', async () => {
  await socket.says({ t: 'node', node: { ...NODE, pictures: undefined } });
  const p = await draw(view(session('p6')));
  takesPictures('p6');
  await p.tap('picture-add');
  assert.deepEqual(states(p), [0, 'The Fleet on that computer is too old to take images: update it, then send this again.', true]);
  await pick(p, png());
  assert.equal(calls.some((c) => c.path.endsWith('/pictures')), false);
  await p.close();
});

test('pasted and dropped ones are taken; words that are pasted stay words; a login and the commander\'s session take none', async () => {
  const p = await draw(view(session('p7')));
  takesPictures('p7');
  let kept = 0;
  const preventDefault = () => { kept++; };
  const paste = (files: File[], text = '') => p.fire('composer', 'onPaste', { preventDefault, clipboardData: { files, getData: () => text } });
  await paste([], 'some words');
  await paste([png()], 'a\tb');
  assert.deepEqual([kept, states(p)[0]], [0, 0]);
  await paste([png()]);
  await settled();
  assert.deepEqual([kept, states(p)[0]], [1, 1]);
  const taken = (text: string, ...names: string[]) => pastedPictures({ files: names.map((n) => png(1, n)) as unknown as FileList, getData: () => text }).length;
  assert.deepEqual([taken('shot.png', 'shot.png'), taken('a.png\r\nb c.png\n', 'a.png', 'b c.png')], [1, 2], 'files copied by their names');
  assert.deepEqual([taken('Fix these files:\nimage.png\nlogo.svg', 'image.png'), taken('image.png\nlogo.svg', 'image.png'), taken('/tmp/image.png', 'image.png')], [0, 0, 0], 'words that name one are words');
  // One dropped beside the box does not open in the page's place.
  await happens('drop', { preventDefault, dataTransfer: { types: ['Files'] } });
  await happens('drop', { preventDefault, dataTransfer: { types: ['text/plain'] } });
  assert.equal(kept, 2);
  await p.close();
  for (const s of [session('p8', { role: 'login' }), session('p9', { role: 'supervisor' }), session('p10', { state: 'exited' })]) {
    const other = await draw(view(s));
    assert.equal(other.text('picture-add'), null, s.role);
    await other.fire('composer', 'onPaste', { preventDefault, clipboardData: { files: [png()], getData: () => '' } });
    assert.deepEqual([kept, trayOf(s.id).get().pictures.length], [2, 0]);
    await other.close();
  }
});

test('a message with images is waited for longer than one of words: 60 s, for its computer has to see them before it types', async () => {
  for (const [id, ms] of [['w1', 60_000], ['w2', 35_000]] as const) {
    const p = await draw(view(session(id))), asked = () => calls.filter((c) => c.path === `/api/sessions/${id}/prompt`).length;
    takesPictures(id);
    hub.set(`/api/sessions/${id}/prompt`, () => new Promise(() => undefined));
    if (id === 'w1') await pick(p, png()); else await p.fire('composer', 'onChange', { target: { value: 'look' } });
    await p.tap('composer-send');
    await wait(ms - 1000);
    assert.deepEqual([asked(), p.text('composer-looking')], [1, null], id);
    await wait(4000);
    assert.equal(asked(), 2, `${id}: given up, and asked again`);
    await p.close();
  }
});

test('the browser is given back what it held to draw a small one, also where it cannot read the image', async () => {
  const open = new Set<string>(), { createObjectURL, revokeObjectURL } = URL, create = document.createElement;
  let made = 0, reads = true;
  URL.createObjectURL = () => { const url = `blob:${++made}`; open.add(url); return url; };
  URL.revokeObjectURL = (url) => { open.delete(url); };
  put('Image', class { src = ''; naturalWidth = 20; naturalHeight = 10; async decode() { assert.ok(open.has(this.src)); if (!reads) throw new Error('cannot be read'); } });
  document.createElement = ((tag: string) => (tag === 'canvas' ? { getContext: () => ({ fillRect: () => undefined, drawImage: () => undefined }), toDataURL: () => 'data:image/jpeg;base64,AA==' } : create.call(document, tag))) as typeof create;
  try {
    const p = await draw(view(session('u1')));
    takesPictures('u1');
    await pick(p, png(1));
    assert.equal(trayOf('u1').get().pictures[0].thumb, 'data:image/jpeg;base64,AA==');
    reads = false;
    await pick(p, png(2));
    assert.deepEqual([made, open.size, p.text('pictures-wrong')], [2, 0, 'Image 2: This image could not be read.']);
    await p.close();
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    document.createElement = create;
    put('Image', undefined);
  }
});

test('a message with images waits in this browser where a page from before images never looks, or it would send its words alone; a new page goes on with all that wait, in their order', async () => {
  const s = session('q1'), at = takesPrompts('q1'), write = localStorage.setItem, older: string[] = [], PICTURED = 'fleet.sending.pictures';
  takesPictures('q1');
  await socket.opens({ nodes: [NODE], sessions: [s] });
  localStorage.setItem = (key, value) => { if (key === 'fleet.sending') older.push(value); write(key, value); };
  try {
    const p = await draw(view(s)), say = async (words: string, ...files: File[]) => { if (files.length) await pick(p, ...files); await p.fire('composer', 'onChange', { target: { value: words } }); await p.tap('composer-send'); await wait(50); };
    at.lost = 'there';
    await say('first');
    await say('what is this?', png());
    await say('', png(2));
    await say('last');
    const texts = (key: string) => (JSON.parse(localStorage.getItem(key) ?? '[]') as Array<{ text: string; pictures?: object[] }>).map((x) => [x.text, x.pictures?.length ?? 0]);
    assert.deepEqual([texts('fleet.sending'), texts(PICTURED)], [[['first', 0], ['last', 0]], [['what is this?', 1], ['', 1]]]);
    // The page is thrown away; the next one has what it left.
    const left = ['fleet.sending', PICTURED].map((key) => [key, localStorage.getItem(key)!.replaceAll('"mark":"', '"mark":"next')] as const);
    at.lost = null;
    await wait(8000);
    assert.deepEqual([localStorage.getItem('fleet.sending'), localStorage.getItem(PICTURED), at.typed.length], [null, null, 4]);
    await p.close();
    for (const [key, value] of left) localStorage.setItem(key, value);
    takeUp();
    await wait(8000);
    assert.deepEqual(at.typed.slice(4), ['first', 'what is this?', '', 'last']);
    assert.deepEqual(at.asked.slice(-4).map((b) => (b.pictures as string[] | undefined)?.length ?? 0), [0, 1, 1, 0]);
    assert.deepEqual([localStorage.getItem('fleet.sending'), localStorage.getItem(PICTURED)], [null, null]);
    assert.ok(older.length > 0 && older.every((v) => !v.includes('pictures') && !v.includes('what is this?')), older.join('\n'));
  } finally { localStorage.setItem = write; }
});

test('a message with images that waited through a rollback, unseen by the page of then, is back with them and with why once a new page finds it too late', async () => {
  const s = session('q2'), at = takesPrompts('q2');
  await socket.opens({ nodes: [NODE], sessions: [s] });
  await wait(700_000);
  localStorage.setItem('fleet.sending.pictures', JSON.stringify([{ mark: 'old', box: 'q2', session: 'q2', text: 'look', pictures: [{ id: ID(1), thumb: '' }], at: 0 }]));
  const p = await draw(view(s));
  await wait(1000);
  assert.deepEqual([at.typed, p.props('composer').value, states(p), p.text('composer-error')], [[], 'look', [1, null, false], 'It never arrived, and that is too long ago to send it now by itself']);
  assert.equal(localStorage.getItem('fleet.sending.pictures'), null);
  await p.close();
});

test('a hub that has too many images waiting for that computer says so on the image: it is not sent again by itself, but by a tap', async () => {
  const p = await draw(view(session('q3'))), asked = () => calls.filter((c) => c.path.endsWith('/pictures')).length;
  hub.set('/api/sessions/q3/pictures', () => { throw refusal('too many images are on their way to that computer already: try this one again in a moment', 503); });
  await pick(p, png());
  await wait(10_000);
  assert.deepEqual([asked(), states(p)], [1, [1, 'Image 1: Too many images are on their way to that computer already: try this one again in a moment.', true]]);
  takesPictures('q3');
  await stands();
  await p.tap('picture-again');
  await settled();
  assert.deepEqual([asked(), states(p)], [2, [1, null, false]]);
  await p.close();
});

test('two quick taps on «Remove» take out one image: the next, which comes under the finger, takes none for a moment', async () => {
  const p = await draw(view(session('t1')));
  let n = 0;
  hub.set('/api/sessions/t1/pictures', () => ({ id: ID(++n) }));
  await pick(p, png(1), png(2), png(3));
  await stands();
  await p.tap('picture-remove');
  await wait(120);
  await p.tap('picture-remove');
  assert.deepEqual(trayOf('t1').get().pictures.map((x) => x.id), [ID(2), ID(3)]);
  await stands();
  await p.tap('picture-remove');
  assert.deepEqual(trayOf('t1').get().pictures.map((x) => x.id), [ID(3)]);
  await p.close();
});

test('images alone that wait are not read by the prompt of images before them: only by one that came since, with as many', async () => {
  const PROMPT = '[Image #1] [Image #2]', s = session('r1', { state: 'busy', lastPrompt: PROMPT }), at = takesPrompts('r1');
  const event = (id: number, kind: string, data: object = {}, sessionId = 'r1') => ({ id, at: '2026-01-01T00:00:00Z', kind, sessionId, data });
  await socket.opens({ nodes: [NODE], sessions: [s], events: [event(5, 'hook.UserPromptSubmit', { prompt: PROMPT })] });
  takesPictures('r1');
  at.says = () => ({ accepted: false, queued: true });
  const p = await draw(view(s)), QUEUED = 'Sent. Claude is working and reads it when it is done.';
  await pick(p, png());
  await p.tap('composer-send');
  await wait(50);
  assert.equal(p.text('composer-sent'), QUEUED);
  await socket.says({ t: 'event', event: event(6, 'hook.UserPromptSubmit', { prompt: PROMPT }, 'another') });
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'words that somebody typed' }) });
  await p.show(view(session('r1', { state: 'busy', lastPrompt: 'words that somebody typed' })));
  assert.equal(p.text('composer-sent'), QUEUED);
  // Its Enter was never pressed: that is said, though the prompt before it had images too.
  await socket.says({ t: 'event', event: event(8, 'session.submit.undelivered', { reason: 'gone' }) });
  await p.show(view(s));
  assert.equal(p.text('composer-sent'), NOT_TAKEN);
  await socket.says({ t: 'event', event: event(9, 'hook.UserPromptSubmit', { prompt: '[Image #3]' }) });
  assert.equal(p.text('composer-sent'), null, 'read after all');
  // One whose first answer was lost, and that waits by what the second says.
  at.lost = 'back';
  await pick(p, png(2));
  await p.tap('composer-send');
  await wait(50);
  at.lost = null;
  await wait(3500);
  assert.deepEqual([at.typed.length, p.text('composer-sent')], [2, QUEUED]);
  await p.close();
});

test('images alone are read too where the page has no more of the prompt that took them than that its session had another one before: it was away while more came than the hub tells it of', async () => {
  /** The page connects anew, and hears of this one session. */
  const prompts = async (id: string, lastPrompt: string, ...events: object[]) => { await socket.gone(); await wait(3000); await socket.opens({ nodes: [NODE], sessions: [session(id, { state: 'busy', lastPrompt })], events }); };
  const at = (id: string) => { const to = takesPrompts(id); to.says = () => ({ accepted: false, queued: true }); takesPictures(id); return to; };
  const p = await draw(view(session('a1', { state: 'busy', lastPrompt: '[Image #1]' })));
  at('a1');
  await prompts('a1', '[Image #1]');
  await pick(p, png(1), png(2));
  await p.tap('composer-send');
  await wait(50);
  assert.match(p.text('composer-sent')!, /reads it when it is done/);
  const now = async (lastPrompt: string) => { await prompts('a1', lastPrompt); await p.show(view(session('a1', { state: 'busy', lastPrompt }))); return p.text('composer-sent') !== null; };
  assert.deepEqual([await now('[Image #1]'), await now('words that somebody typed'), await now('[Image #2]')], [true, true, true], 'the same as before, none, fewer');
  assert.equal(await now('[Image #2] [Image #3]'), false);
  await p.close();
  // The same of one whose answer was lost: asked again, it says that it waited, and it was read since. And of the end of a long prompt, of which an event has the beginning.
  const next = await draw(view(session('a2', { state: 'busy', lastPrompt: 'build it' }))), to = at('a2'), long = 'so long '.repeat(300);
  await prompts('a2', 'build it');
  await pick(next, png(3));
  to.lost = 'back';
  await next.tap('composer-send');
  await wait(50);
  to.lost = null;
  await prompts('a2', `${long}\n[Image #1]`, { id: 5, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'a2', data: { prompt: long.slice(0, 2000) } });
  await wait(5000);
  assert.deepEqual([to.typed.length, next.text('composer-looking'), next.text('composer-sent')], [1, null, null]);
  await next.close();
});

test('that the Enter of a message was never pressed is said of that message alone, not of one before it which is told as this one goes in', async () => {
  const p = await draw(view(session('b1', { state: 'busy' })));
  let answer: ((r: object) => void) | null = null;
  hub.set('/api/sessions/b1/prompt', () => new Promise((is) => { answer = is; }));
  takesPictures('b1');
  await pick(p, png());
  await p.tap('composer-send');
  const never = (id: number) => socket.says({ t: 'event', event: { id, at: '2026-01-01T00:00:00Z', kind: 'session.submit.undelivered', sessionId: 'b1', data: { reason: 'gone' } } });
  await never(3);
  const { mark } = calls.at(-1)!.body;
  answer!({ accepted: false, queued: true, mark });
  await settled();
  assert.match(p.text('composer-sent')!, /reads it when it is done/);
  await socket.gone();
  await wait(3000);
  await socket.opens({ nodes: [NODE], sessions: [session('b1', { state: 'busy' })], events: [] });
  assert.match(p.text('composer-sent')!, /reads it when it is done/, 'that one is among the page\'s events no more');
  await never(4);
  assert.equal(p.text('composer-sent'), NOT_TAKEN);
  await p.close();
});

test('a hub that is away while an image is on its way costs no try: it goes on by itself once the hub is back, however long that took', async () => {
  const p = await draw(view(session('h1')));
  let asked = 0, there = true;
  hub.set('/api/sessions/h1/pictures', () => { asked++; if (!there) throw new TypeError('Failed to fetch'); return { id: ID(1) }; });
  there = false;
  await pick(p, png());
  assert.equal(asked, 1);
  await socket.gone();
  await wait(60_000);
  assert.deepEqual([asked, states(p)], [1, [1, null, true]], 'nothing is asked of a hub that is not there, and nothing is wrong with the image');
  there = true;
  await socket.opens({ nodes: [NODE] });
  await wait(1000);
  await settled();
  assert.deepEqual([asked, states(p)], [2, [1, null, false]]);
  // A hub that is there and never answers for this one image: three tries, and the owner is told.
  there = false;
  await pick(p, png(2));
  for (let i = 0; i < 4; i++) { await wait(4000); await settled(); }
  assert.deepEqual([asked, states(p)], [5, [2, 'Image 2: It did not reach the session\'s computer.', true]]);
  await p.close();
});

test('a hub that is back before the session\'s computer is costs an image no try either: nothing is wrong with it, and it goes on by itself; a computer that stays away is told', async () => {
  const p = await draw(view(session('h3')));
  let asked = 0, says: Error | null = refusal(NOT_BACK_YET, 504);
  hub.set('/api/sessions/h3/pictures', () => { asked++; if (says) throw says; return { id: ID(1) }; });
  await pick(p, png());
  for (let i = 0; i < 12; i++) { await wait(1500); await settled(); }
  assert.deepEqual([asked > 10, states(p)], [true, [1, null, true]], `asked ${asked} times`);
  says = null;
  await wait(1500);
  await settled();
  assert.deepEqual(states(p), [1, null, false]);
  says = refusal('node n is offline', 503);
  await pick(p, png(2));
  assert.deepEqual(states(p), [2, 'Image 2: Node n is offline.', true]);
  await p.close();
});

test('the tries of an image begin anew as the hub was away between them; one that no answer came to for two minutes counts, for the hub can seem gone behind it', async () => {
  const p = await draw(view(session('h2')));
  let asked = 0;
  hub.set('/api/sessions/h2/pictures', () => { asked++; throw new TypeError('Failed to fetch'); });
  await pick(p, png(1));
  await wait(1600);
  await settled();
  assert.equal(asked, 2);
  await socket.gone();
  await wait(10_000);
  assert.equal(asked, 2);
  await socket.opens({ nodes: [NODE] });
  for (let i = 0; i < 4; i++) { await wait(3000); await settled(); }
  assert.deepEqual([asked, states(p)], [5, [1, 'Image 1: It did not reach the session\'s computer.', true]]);
  // Behind this one the line is full: the hub is gone each time as it is given up, and back right after.
  asked = 0;
  hub.set('/api/sessions/h2/pictures', () => { asked++; return new Promise(() => undefined); });
  await pick(p, png(2));
  for (let i = 0; i < 5; i++) { await wait(119_000); await socket.gone(); await wait(8000); await settled(); await socket.opens({ nodes: [NODE] }); await wait(300); await settled(); }
  assert.deepEqual([asked, states(p)[0], /Image 2: It did not reach/.test(String(states(p)[1]))], [3, 2, true]);
  await p.close();
});

test('the row that goes to one that was not taken by itself brings another «Remove» under the finger: it takes no tap for a moment', async () => {
  const p = await draw(view(session('t2')));
  let refuse: (() => void) | null = null;
  hub.set('/api/sessions/t2/pictures', (body) => (sent(body) === 2 ? new Promise((_, no) => { refuse = () => no(refusal('its computer could not keep the image (ENOSPC)', 400)); }) : { id: ID(sent(body)) }));
  await pick(p, png(1), png(2), png(3));
  await stands();
  const row = p.node('pictures') as { children: object[] };
  Object.assign(row, { clientWidth: 100, scrollWidth: 300, getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 20 }) });
  row.children.forEach((one, i) => Object.assign(one, { getBoundingClientRect: () => ({ left: 100 * i, right: 100 * i + 80, top: 0, bottom: 20 }) }));
  refuse!();
  await settled();
  assert.equal((row as unknown as { scrollLeft: number }).scrollLeft, 112);
  await p.tap('picture-remove');
  assert.equal(trayOf('t2').get().pictures.length, 3, 'on its way to what stood there');
  await stands();
  await p.tap('picture-remove');
  assert.equal(trayOf('t2').get().pictures.length, 2);
  await p.close();
});

test('with a mouse the words go on where they were left as an image was added, also at their very beginning, and at their end where nobody was in them yet; under a finger a press on what is beside an image takes the keys from nobody', async () => {
  const p = await draw(view(session('c1')));
  takesPictures('c1');
  const did: string[] = [], had = matchMedia;
  await p.fire('composer', 'onChange', { target: { value: 'and why?' } });
  Object.assign(p.node('composer') as object, { focus: () => { did.push('the keys'); (p.props('composer').onFocus as () => void)(); }, setSelectionRange: (at: number) => { did.push(`at ${at}`); } });
  await pick(p, png(1));
  assert.deepEqual(did, [], 'a finger');
  put('matchMedia', (what: string) => ({ ...had(what), matches: what === '(pointer: fine)' }));
  try {
    await pick(p, png(2));
    assert.deepEqual(did, ['the keys', 'at 8'], 'nobody was in them');
    did.length = 0;
    await pick(p, png(3));
    assert.deepEqual(did, ['the keys'], 'they were, and the caret stands at the beginning');
  } finally { put('matchMedia', had); }
  assert.deepEqual(['picture-add', 'picture-remove'].map((id) => p.props(id).onMouseDown), [keepsKeys, keepsKeys]);
  await p.close();
});
