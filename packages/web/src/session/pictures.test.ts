// The images beside the words in a session's prompt box: how they come in, when the message may go and with what, and that nothing of it is lost
// where it does not arrive.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { NO_PICTURE, PICTURE_MAX, PICTURES_MAX } from '@fleet/protocol/browser';
import { trayOf, wsManager } from '../data/index.ts';
import { answered, calls, draw, happens, hub, hubSocket, newPage, refusal, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';
import { pastedPictures } from './Pictures.tsx';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (n = 1, name = 'shot.png') => new File([new Uint8Array([...PNG, n])], name, { type: 'image/png' });
const session = (id: string, more: object = {}) => ({ id, name: id, role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...more }) as unknown as SessionInfo;
const view = (s: SessionInfo) => createElement(Composer, { s, asks: null, onGoOn: () => undefined });
const NODE = { id: 'n', name: 'n', online: true, pictures: true };
let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens({ nodes: [NODE] }); });
afterEach(() => wsManager.stop());

/** A hub that takes the pictures of `id`: each gets the next of these ids. */
const takesPictures = (id: string) => { let n = 0; hub.set(`/api/sessions/${id}/pictures`, () => ({ id: String(++n).padStart(32, '0'), type: 'image/png', bytes: 9 })); };
const ID = (n: number) => String(n).padStart(32, '0');
const settled = async () => { for (let i = 0; i < 4; i++) await answered(); };
const pick = async (p: Drawn, ...files: File[]) => { await p.fire('picture-field', 'onChange', { target: { files, value: '' } }); await settled(); };
const states = (p: Drawn) => [p.text('pictures') === null ? 0 : p.with('pictures', 'data-state'), p.text('pictures-wrong'), p.props('composer-send').disabled];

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
  assert.deepEqual([states(p), p.text('pictures-heard')], [[1, null, true], 'Adding 1 image…']);
  await p.fire('composer', 'onKeyDown', { key: 'Enter', metaKey: true, preventDefault: () => undefined });
  assert.equal(calls.some((c) => c.path.endsWith('/prompt')), false);
  answer!({ id: ID(1) });
  await settled();
  assert.deepEqual(states(p), [1, null, false]);
  hub.set('/api/sessions/p2/pictures', () => { throw refusal('its computer could not keep the image (ENOSPC)', 400); });
  await pick(p, png(2));
  assert.deepEqual(states(p), [2, 'Image 2: Its computer could not keep the image (ENOSPC).', true]);
  takesPictures('p2');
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
  assert.equal(pastedPictures({ files: [png()] as unknown as FileList, getData: () => 'shot.png' }).length, 1, 'a file copied by its name');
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
