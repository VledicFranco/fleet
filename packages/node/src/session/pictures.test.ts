// The owner's pictures on their computer: what comes in pieces, what is kept and for how long, and the message they go with, on a session
// whose terminal the test draws. As the node's RPCs have it, which is how a hub asks for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bracketedPaste, KEYS, NO_PICTURE, PICTURE_MAX, PICTURE_UNSENT_MS, RpcMethods } from '@fleet/protocol';
import { dropPictures, Pictures, takePiece, typePictured } from './pictures.ts';
import { ASKS, BOX, dialog, holds, read, typed, until, type Typed } from './typed.testkit.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('one')]), JPG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const idOf = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 32);
/** As the hub asks for it: what it says is checked first (daemon/rpc.ts). */
const call = async <R>(w: Typed, method: 'session.picture' | 'session.pictured', does: (s: Typed['s'], p: never) => R | Promise<R>, p: object): Promise<R> => does(w.s, RpcMethods[method].parse({ sessionId: w.s.id, ...p }) as never);
const piece = (w: Typed, b: Buffer, from = 0, to = b.length, more: object = {}) => call(w, 'session.picture', takePiece, { id: idOf(b), size: b.length, from, data: b.subarray(from, to).toString('base64'), ...more });
const send = (w: Typed, mark: string, text: string, ...pictures: Buffer[]) => call(w, 'session.pictured', typePictured, { mark, age: 0, text, pictures: pictures.map(idOf) });
const dirOf = (w: Typed) => path.join(w.s.dir, 'pictures');
const files = (w: Typed) => (fs.existsSync(dirOf(w)) ? fs.readdirSync(dirOf(w)).sort() : []);
const pastes = (w: Typed) => w.written.filter((x) => x.startsWith('\x1b[200~')).map((x) => x.slice(6, -6));

test('a picture comes in pieces, each where the last one ended, and is kept whole, named by its bytes, for its user alone', async (t) => {
  const w = typed(t);
  assert.deepEqual(await piece(w, PNG, 0, 4), { got: 4, done: false });
  assert.deepEqual(await piece(w, PNG, 0, 4), { got: 4, done: false }, 'sent twice, for its answer was lost: it goes on from where it is');
  assert.deepEqual(await piece(w, PNG, 7), { got: 4, done: false }, 'a piece that is not the next one adds nothing');
  assert.deepEqual(await piece(w, PNG, 4), { got: PNG.length, done: true });
  assert.deepEqual(await piece(w, PNG), { got: PNG.length, done: true }, 'the same one again');
  assert.deepEqual(files(w), [`new-${idOf(PNG)}.png`]);
  const file = path.join(dirOf(w), files(w)[0]);
  assert.deepEqual(fs.readFileSync(file), PNG);
  if (process.platform !== 'win32') assert.deepEqual([fs.statSync(dirOf(w)).mode & 0o777, fs.statSync(file).mode & 0o777], [0o700, 0o600]);
});

test('what is no picture, is not what its id says, is too large, or is for one that is no worker is refused, and nothing of it stays', async (t) => {
  const w = typed(t), html = Buffer.from('<html>x.png</html>');
  await assert.rejects(piece(w, html), new RegExp(NO_PICTURE));
  await assert.rejects(piece(w, PNG, 0, PNG.length, { id: idOf(JPG) }), /^Error: It is not the image that was sent/);
  await assert.rejects(piece(w, PNG, 0, PNG.length, { size: PNG.length - 1 }), /^Error: It is not the image that was sent/);
  await assert.rejects(piece(w, PNG, 0, PNG.length, { size: PICTURE_MAX + 1 }), /too_big/);
  for (const id of ['../../../x', `${idOf(PNG)}/..`, '']) await assert.rejects(piece(w, PNG, 0, PNG.length, { id }), /invalid_string|Invalid/, id);
  assert.deepEqual(files(w), []);
  for (const role of ['supervisor', 'login'] as const) {
    const other = typed(t, true, { role });
    await assert.rejects(piece(other, PNG), /only a worker takes images/);
    await assert.rejects(send(other, 'm', 'look', PNG), /only a worker takes images/);
    assert.deepEqual([files(other), other.written], [[], []]);
  }
});

test('a message with pictures: their paths in a paste of their own, then its words on a line of theirs, and one Enter; its answer has their sizes', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG); await piece(w, JPG);
  // Words that end as a picture's path does stay words.
  const words = 'what is wrong here?\nsee /tmp/none.png';
  assert.deepEqual(await send(w, 'm1', words, PNG, JPG), { accepted: true, pictures: [PNG.length, JPG.length] });
  const at = (name: string) => path.join(path.resolve(dirOf(w)), name);
  assert.deepEqual(w.written, [bracketedPaste(`${at(`${idOf(PNG)}.png`)}\n${at(`${idOf(JPG)}.jpg`)}`), bracketedPaste(`\n${words}`), KEYS.enter]);
  assert.deepEqual(files(w), [`${idOf(JPG)}.jpg`, `${idOf(PNG)}.png`].sort());
  assert.deepEqual(await send(w, 'm1', words, PNG, JPG), { accepted: true, pictures: [PNG.length, JPG.length] }, 'sent again, as its answer was lost');
  assert.deepEqual(await w.s.marks.became('m1', Date.now()), { accepted: true, pictures: [PNG.length, JPG.length] }, 'or asked for');
  assert.equal(w.written.length, 3, 'typed once');
});

test('pictures alone: no second paste, never an empty one, and taken by what stands for them in the prompt', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  assert.deepEqual(await send(w, 'm1', '', PNG), { accepted: true, pictures: [PNG.length] });
  w.hook('Stop', { last_assistant_message: 'a login page' });
  assert.deepEqual(await send(w, 'm2', ' \n', PNG), { accepted: true, pictures: [PNG.length] }, 'the same one in another message');
  assert.deepEqual([pastes(w).length, pastes(w).includes(''), w.enters()], [2, false, 2]);
});

test('nothing is typed where its box has words, it asks something, or a picture is not there; the pictures stay for when it is sent again', async (t) => {
  const w = typed(t, true);
  await piece(w, PNG);
  w.draw(holds('half a sentence'));
  await until(() => w.s.lastClass?.box === true);
  const refused = async (mark: string, ...p: Buffer[]) => (await send(w, mark, 'look', ...p) as { refused: string }).refused;
  assert.match(await refused('m1', PNG), /^It has words in its prompt box/);
  w.draw(BOX);
  assert.match(await refused('m2', PNG, JPG), /^It is missing an image of this message/);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.hook('PermissionRequest', ASKS);
  assert.match(await refused('m3', PNG), /^It asks for a permission/);
  assert.deepEqual(w.written, []);
  w.hook('PostToolUse', ASKS);
  w.hook('Stop', { last_assistant_message: 'done' });
  w.draw(BOX);
  assert.deepEqual(await send(w, 'm4', 'look', PNG), { accepted: true, pictures: [PNG.length] });
});

test('no Enter goes in where the box does not come to show each picture, a question opens over it, or keys come meanwhile', async (t) => {
  const why = async (meanwhile: (w: Typed) => void) => {
    const w = typed(t); // it echoes nothing by itself
    w.draw(BOX);
    await piece(w, PNG);
    const sent = send(w, 'm1', 'look', PNG);
    await until(() => pastes(w).length === 1);
    meanwhile(w);
    const r = await sent as { accepted: boolean; reason: string };
    assert.deepEqual([r.accepted, w.enters(), pastes(w).length], [false, 0, 1]);
    return r.reason;
  };
  assert.match(await why((w) => w.draw(dialog('Do you want to proceed?'))), /^It began to ask something as the images went in/);
  assert.match(await why((w) => w.s.write('x', { human: true })), /^Keys came into its terminal as the images went in/);
  // Claude Code took its path for words: 12 s, as long as it may take to read one.
  assert.match(await why((w) => w.draw(holds('/a/b.png'))), /^Its prompt box does not show the images, so nothing was sent/);
});

test('a prompt without pictures is typed as ever, also right behind one with some', async (t) => {
  const w = typed(t, true);
  w.draw(BOX);
  await piece(w, PNG);
  await read(w);
  const one = send(w, 'm1', 'look', PNG), two = w.s.marks.once('m2', Date.now(), () => w.s.submit('and then'));
  assert.deepEqual([await one, await two], [{ accepted: true, pictures: [PNG.length] }, { accepted: true }]);
  assert.deepEqual(w.written.slice(2), [KEYS.enter, bracketedPaste('and then'), KEYS.enter]);
});

test('what went with no message goes after a day, the oldest once a session\'s are too many, and as the node starts all of a session it does not know', async (t) => {
  const w = typed(t), of = (b: Buffer, from: Pictures) => from.piece({ id: idOf(b), size: b.length, from: 0, data: b.toString('base64') });
  const few = new Pictures(() => dirOf(w), PNG.length + JPG.length), GIF = Buffer.from('GIF89a');
  const old = (b: Buffer, name: string, ms: number) => { const at = new Date(Date.now() - ms); fs.utimesSync(path.join(dirOf(w), `${name}${idOf(b)}.${b === PNG ? 'png' : 'jpg'}`), at, at); };
  of(PNG, few); of(JPG, few);
  few.take([idOf(PNG)]);
  old(PNG, '', 2000);
  of(GIF, few);
  assert.deepEqual(files(w), [`new-${idOf(GIF)}.gif`, `new-${idOf(JPG)}.jpg`].sort(), 'the oldest made room');
  assert.throws(() => few.take([idOf(PNG)]), /^Error: It is missing an image/);
  few.take([idOf(JPG)]);
  old(JPG, '', 2 * PICTURE_UNSENT_MS); // it went with a message: it stays
  fs.writeFileSync(path.join(dirOf(w), `part-${idOf(PNG)}`), 'x');
  const sessions = path.dirname(w.s.dir), gone = path.join(sessions, 'gone', 'pictures');
  fs.mkdirSync(gone, { recursive: true });
  fs.writeFileSync(path.join(gone, 'x.png'), 'x');
  dropPictures(sessions, new Set([w.s.id]));
  assert.equal(fs.existsSync(gone), false);
  assert.equal(files(w).length, 3, 'of one it knows only what is a day old');
  for (const f of files(w)) { const at = new Date(Date.now() - PICTURE_UNSENT_MS - 1000); fs.utimesSync(path.join(dirOf(w), f), at, at); }
  dropPictures(sessions, new Set([w.s.id]));
  assert.deepEqual(files(w), [`${idOf(JPG)}.jpg`]);
  dropPictures(path.join(sessions, 'none'), new Set()); // a node that never had a session
});
