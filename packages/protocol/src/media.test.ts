import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureType } from './index.ts';

test('pictureType reads the bytes: the four kept types, and nothing for text that only claims to be a picture', () => {
  assert.equal(pictureType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])), 'image/png');
  assert.equal(pictureType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(pictureType(new TextEncoder().encode('GIF89a..')), 'image/gif');
  assert.equal(pictureType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  for (const bad of ['', 'PNG', 'plain text named secret.png', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'RIFF\0\0\0\0WAVEfmt ']) {
    assert.equal(pictureType(new TextEncoder().encode(bad)), null, bad);
  }
});
