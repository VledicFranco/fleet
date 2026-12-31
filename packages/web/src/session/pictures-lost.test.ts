// Images of a prompt box that a page opened anew has no more of than a small picture, for they were on their way: the message never goes without
// one unseen. Each holds it until that very image is added again, or taken out; what else is added, refused or done in another tab stands for none.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { PICTURE_MAX, PICTURES_MAX } from '@fleet/protocol/browser';
import { trayOf, wsManager } from '../data/index.ts';
import { calls, draw, happens, hub, hubSocket, newPage, put, refusal, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { anew, ID, NODE, pick, PNG, png, sent, session, settled, stands, states, view } from './pictures.testkit.ts';

let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens({ nodes: [NODE] }); });
afterEach(() => wsManager.stop());

/** A hub that gives each image the id of its number, and never answers for those of `slow`. */
const keeps = (id: string, ...slow: number[]) => { hub.set(`/api/sessions/${id}/pictures`, (body) => (slow.includes(sent(body)) ? new Promise(() => undefined) : { id: ID(sent(body)) })); };
/** Each image: the number of one that is there, or what became of it. */
const has = (id: string) => trayOf(id).get().pictures.map((x) => (x.id ? Number(x.id) : x.lost ? 'lost' : x.why ? 'refused' : 'going'));
const remove = async (id: string, at: number) => { const { key } = trayOf(id).get().pictures[at]!; await act(async () => trayOf(id).remove(key)); };
const LOST = (which: string) => `${which} had not reached the session's computer as this page was opened anew.`;
const NO_IMAGE = () => new File(['%PDF-1.4'], 'notes.pdf', { type: 'application/pdf' });
const tries = (p: Drawn) => p.fire('composer', 'onKeyDown', { key: 'Enter', ctrlKey: true, preventDefault: () => undefined });

test('a page opened anew while images were on their way says which are not there, and sends nothing until each of them is added again, which then has its place, or removed: nothing else that is added or removed stands for it', async () => {
  const p = await draw(view(session('l1')));
  keeps('l1', 2, 3);
  await pick(p, png(1), png(2), png(3));
  assert.deepEqual(has('l1'), [1, 'going', 'going']);
  await p.close();
  const next = await anew('l1', 'l2'), at = takesPrompts('l2');
  keeps('l2');
  await wait(1000);
  assert.deepEqual([states(next), next.text('composer-holds')], [[3, LOST('Images 2 and 3'), true], 'Add those images again, or remove them.']);
  await next.fire('composer', 'onChange', { target: { value: 'what differs in these three?' } });
  await tries(next);
  await pick(next, png(1));
  assert.deepEqual([has('l2'), states(next)], [[1, 'lost', 'lost'], [3, LOST('Images 2 and 3'), true]], 'one that is there already');
  await pick(next, NO_IMAGE(), Object.defineProperty(png(7), 'size', { value: PICTURE_MAX + 1 }));
  assert.deepEqual(has('l2'), [1, 'lost', 'lost', 'refused', 'refused'], 'what can never go');
  assert.match(states(next)[1] as string, /^Images 2 and 3 had not reached/);
  await remove('l2', 4);
  await remove('l2', 3);
  assert.deepEqual(states(next), [3, LOST('Images 2 and 3'), true], 'nor as that is taken out');
  await pick(next, png(4));
  assert.deepEqual([has('l2'), next.props('composer-send').disabled], [[1, 'lost', 'lost', 4], true], 'another image, as long as they are');
  await pick(next, png(3));
  assert.deepEqual([has('l2'), states(next)[1]], [[1, 'lost', 3, 4], LOST('Image 2')]);
  assert.deepEqual(trayOf('l2').get().pictures.map((x) => !!x.back), [false, false, true, false], 'by this its row brings it into sight, as one that is new');
  assert.equal(next.text('composer-holds'), 'Add that image again, or remove it.');
  await tries(next);
  assert.equal(at.asked.length, 0);
  await pick(next, png(2));
  assert.deepEqual([has('l2'), states(next)], [[1, 2, 3, 4], [4, null, false]]);
  await tries(next);
  await wait(50);
  assert.deepEqual(at.asked.map((b) => b.pictures), [[ID(1), ID(2), ID(3), ID(4)]]);
  await next.close();
  // Removed instead: the message goes with those that are there.
  const third = await anew('l1', 'l3'), last = takesPrompts('l3');
  for (let i = 0; i < 2; i++) await remove('l3', 1);
  await third.tap('composer-send');
  await wait(50);
  assert.deepEqual(last.asked.map((b) => b.pictures), [[ID(1)]]);
  await third.close();
});

test('one that can never go keeps its place and why for the page after, also after a lost one; one that was not taken but could be is lost there, and so is a lost one that was added again and did not get there', async () => {
  const p = await draw(view(session('k1')));
  hub.set('/api/sessions/k1/pictures', (body) => { if (sent(body) === 2) throw refusal('its computer could not keep the image (ENOSPC)', 400); return { id: ID(sent(body)) }; });
  await pick(p, png(1), png(2), NO_IMAGE());
  const NOT = 'Image 3: That is no image Fleet can send: only PNG, JPEG, WebP and GIF.';
  assert.deepEqual([has('k1'), states(p)], [[1, 'refused', 'refused'], [3, `Image 2: Its computer could not keep the image (ENOSPC).${NOT}`, true]]);
  await p.close();
  const next = await anew('k1', 'k2');
  assert.deepEqual([has('k2'), states(next)], [[1, 'lost', 'refused'], [3, LOST('Image 2') + NOT, true]]);
  hub.set('/api/sessions/k2/pictures', () => { throw refusal('its computer is offline', 503); });
  await pick(next, png(2));
  assert.deepEqual([has('k2'), next.props('composer-send').disabled], [[1, 'refused', 'refused'], true], 'refused again: it holds the message as before');
  await next.close();
  const third = await anew('k2', 'k3');
  keeps('k3');
  assert.deepEqual(has('k3'), [1, 'lost', 'refused']);
  await pick(third, png(2));
  assert.deepEqual([has('k3'), states(third)], [[1, 2, 'refused'], [3, NOT, true]]);
  await stands();
  await remove('k3', 2);
  assert.deepEqual(states(third), [2, null, false]);
  await third.close();
});

test('an image that is here is there once: added again it goes away, and where it was not taken it is tried again', async () => {
  const p = await draw(view(session('d1')));
  let full = true;
  hub.set('/api/sessions/d1/pictures', (body) => { if (full) throw refusal('its computer could not keep the image (ENOSPC)', 400); return { id: ID(sent(body)) }; });
  await pick(p, png(1));
  assert.deepEqual(has('d1'), ['refused']);
  full = false;
  await pick(p, png(1));
  assert.deepEqual([has('d1'), states(p)], [[1], [1, null, false]]);
  await pick(p, png(2), png(2), png(1));
  assert.deepEqual([has('d1'), calls.filter((c) => c.path.endsWith('/pictures')).length], [[1, 2], 3]);
  await p.close();
});

test('one that could not be read may be yet: it can be tried again, and a page that was left while it read one says that it is lost, not that it can never go', async () => {
  const p = await draw(view(session('u1')));
  keeps('u1');
  let reads = false;
  const file = png(5), { arrayBuffer } = File.prototype;
  await pick(p, Object.assign(file, { arrayBuffer: () => (reads ? arrayBuffer.call(file) : Promise.reject(new Error('the page goes'))) }));
  assert.deepEqual(states(p), [1, 'Image 1: This image could not be read.', true]);
  const next = await anew('u1', 'u2');
  assert.deepEqual([has('u2'), states(next)], [['lost'], [1, LOST('Image 1'), true]]);
  await next.close();
  reads = true;
  await stands();
  await p.tap('picture-again');
  await settled();
  assert.deepEqual([has('u1'), states(p)], [[5], [1, null, false]]);
  await p.close();
});

test('one that no page had read yet is known by its length: another of that length takes no place of one that was read', async () => {
  const p = await draw(view(session('s1')));
  await pick(p, Object.assign(png(300), { arrayBuffer: () => new Promise(() => undefined) }));
  assert.deepEqual(has('s1'), ['going']);
  await p.close();
  const next = await anew('s1', 's2');
  keeps('s2');
  await pick(next, png(1));
  assert.deepEqual(has('s2'), ['lost', 1]);
  await pick(next, png(300));
  assert.deepEqual(has('s2'), [300, 1]);
  await next.close();
  // Nor does one of its length that is there already, which is added again.
  const other = await draw(view(session('s3')));
  keeps('s3');
  await pick(other, png(400), Object.assign(png(300), { arrayBuffer: () => new Promise(() => undefined) }));
  const last = await anew('s3', 's4');
  await pick(last, png(400));
  assert.deepEqual(has('s4'), [400, 'lost']);
  await last.close();
  await other.close();
});

test('the small picture of each is drawn as they are added, not at its turn: a page opened anew shows which it has to be given again', async () => {
  const create = document.createElement, { createObjectURL, revokeObjectURL } = URL;
  let drawn = 0;
  Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => undefined });
  put('Image', class { src = ''; naturalWidth = 20; naturalHeight = 10; async decode() { /* at once */ } });
  document.createElement = ((tag: string) => (tag === 'canvas' ? { getContext: () => ({ fillRect: () => undefined, drawImage: () => undefined }), toDataURL: () => `data:image/jpeg;base64,A${++drawn}==` } : create.call(document, tag))) as typeof create;
  try {
    const p = await draw(view(session('m1')));
    keeps('m1', 1, 2, 3);
    await pick(p, png(1), png(2), png(3));
    assert.equal(calls.filter((c) => c.path.endsWith('/pictures')).length, 1, 'the others wait for their turn');
    await p.close();
    const next = await anew('m1', 'm2');
    assert.deepEqual(trayOf('m2').get().pictures.map((x) => [x.thumb, x.lost]), [1, 2, 3].map((n) => [`data:image/jpeg;base64,A${n}==`, true]));
    await next.close();
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    document.createElement = create;
    put('Image', undefined);
  }
});

test('a page that is full of images that never got there takes them all again, and says so where others leave no room for one', async () => {
  const p = await draw(view(session('f1'))), all = Array.from({ length: PICTURES_MAX }, (_, i) => png(i + 1)), numbers = all.map((_, i) => i + 1);
  keeps('f1', ...numbers);
  await pick(p, ...all);
  await p.close();
  const next = await anew('f1', 'f2');
  keeps('f2');
  await pick(next, ...all);
  assert.deepEqual([has('f2'), states(next)], [numbers, [PICTURES_MAX, null, false]]);
  await next.close();
  const third = await anew('f1', 'f3');
  keeps('f3');
  await pick(third, ...all.map((_, i) => png(i + 50)));
  await pick(third, png(1));
  assert.deepEqual([has('f3').filter((x) => x === 'lost').length, third.props('composer-send').disabled], [PICTURES_MAX, true]);
  assert.match(third.text('pictures-wrong')!, /One message can carry 10 images at the most\.$/);
  await third.close();
});

test('another tab with the same box: what was lost there is there once the tab that sends it has it, and nothing else that tab does stands for it', async () => {
  const p = await draw(view(session('o1')));
  keeps('o1', 1, 2);
  await pick(p, png(1), png(2));
  const next = await anew('o1', 'o2'), key = 'fleet.pictures.o2', mine = () => localStorage.getItem(key);
  /** The other tab writes down what it has, and the browser tells this one. */
  const tells = (pictures: object[] | null, of = key) => happens('storage', { key: of, newValue: pictures && JSON.stringify(pictures) });
  const [one, two] = JSON.parse(mine()!) as Array<{ sum: string; thumb: string }>;
  assert.deepEqual(has('o2'), ['lost', 'lost']);
  const was = mine();
  await tells([{ ...one, id: ID(1) }, two], 'fleet.pictures.o1');
  await tells([one, two, { thumb: '', sum: '9-ffffffffffffff', id: ID(9) }]);
  assert.deepEqual(has('o2'), ['lost', 'lost'], 'another session\'s box; another image');
  await tells([{ ...one, id: ID(1) }, two]);
  assert.deepEqual([has('o2'), states(next)[1], mine()], [[1, 'lost'], LOST('Image 2'), was], 'and this one writes nothing over what that one wrote');
  await tells(null);
  assert.deepEqual([has('o2'), next.props('composer-send').disabled], [[1, 'lost'], true], 'sent or removed there: here it is still to be taken out');
  // Added again here while that tab has it too: it is this one's until its own answer, and there once.
  let go = () => undefined as void;
  hub.set('/api/sessions/o2/pictures', () => new Promise((is) => { go = () => is({ id: ID(2) }); }));
  await pick(next, png(2));
  await tells([{ ...two, id: ID(2) }]);
  assert.deepEqual(has('o2'), [1, 'going']);
  go();
  await settled();
  assert.deepEqual([has('o2'), states(next)], [[1, 2], [2, null, false]]);
  await next.close();
  await p.close();
  // It is there as well as lost: added again, it is there once.
  localStorage.setItem('fleet.pictures.o3', JSON.stringify([two, { ...two, id: ID(2) }]));
  const both = await draw(view(session('o3')));
  assert.deepEqual(has('o3'), ['lost', 2]);
  await pick(both, png(2));
  assert.deepEqual([has('o3'), calls.filter((c) => c.path.includes('/o3/'))], [[2], []]);
  await both.close();
});

test('the box of a session that ended says of its images only what can be done there: take them out', async () => {
  const p = await draw(view(session('e1')));
  hub.set('/api/sessions/e1/pictures', (body) => { if (sent(body) === 1) throw refusal('its computer could not keep the image (ENOSPC)', 400); return new Promise(() => undefined); });
  await pick(p, png(1), png(2));
  assert.equal(p.text('picture-again') === null, false);
  await p.show(view(session('e1', { state: 'exited' })));
  assert.deepEqual([p.text('picture-again'), p.text('composer-holds')], [null, 'Remove that image.']);
  await p.close();
  const next = await anew('e1', 'e2', { state: 'exited' });
  assert.deepEqual([has('e2'), next.text('composer-holds'), next.text('picture-add')], [['lost', 'lost'], 'Remove those images.', null]);
  await stands();
  await next.tap('picture-remove');
  assert.equal(next.text('composer-holds'), 'Remove that image.');
  await next.close();
});
