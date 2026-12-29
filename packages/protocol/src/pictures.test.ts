// How a prompt with pictures is read, and what may name one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcMethods } from './messages.ts';
import { PICTURE_ID, PICTURE_PIECE, PICTURES_MAX, picturesText, withoutPictures } from './pictures.ts';

const ID = 'a'.repeat(32);

test('a prompt with pictures is read as how many there are and its words; one without is given back as it is', () => {
  assert.deepEqual(withoutPictures('[Image #1]\nwhat is this?'), { pictures: 1, words: 'what is this?' });
  assert.deepEqual(withoutPictures('[Image #3] [Image #4]'), { pictures: 2, words: '' });
  assert.deepEqual(withoutPictures('go on\n[Image #3] [Image #4] \nand this\nplease'), { pictures: 2, words: 'go on\nand this\nplease' });
  // Words that speak of one stay as they were written, as in a prompt typed into the terminal.
  for (const p of ['[Image #1] is the login', 'see [Image #2]', '  two spaces first\n', '', '[Image #x]']) assert.deepEqual(withoutPictures(p), { pictures: 0, words: p });
  assert.deepEqual([picturesText(1), picturesText(2)], ['1 image', '2 images']);
});

test('a picture is named by its id alone, of 32 hex digits: no path, no other name, and no more of them than a message can carry', () => {
  const pictured = (pictures: unknown[]) => RpcMethods['session.pictured'].safeParse({ sessionId: 's', mark: 'm', age: 0, text: '', pictures }).success;
  assert.ok(PICTURE_ID.test(ID));
  assert.ok(pictured([ID]));
  for (const no of [[], ['../x'], [`${ID}.png`], [`${ID}\n`], [ID.toUpperCase()], [ID.slice(1)], Array(PICTURES_MAX + 1).fill(ID)]) assert.equal(pictured(no), false, JSON.stringify(no));
  const piece = (data: string) => RpcMethods['session.picture'].safeParse({ sessionId: 's', id: ID, size: 1, from: 0, data }).success;
  assert.ok(piece(Buffer.alloc(PICTURE_PIECE).toString('base64')));
  assert.equal(piece(Buffer.alloc(PICTURE_PIECE + 3).toString('base64')), false);
});
