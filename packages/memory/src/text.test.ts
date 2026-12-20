import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextLine, digest, fold, fragments, ftsQuery, redact, visible, words, wordsHeld } from './text.ts';
import { cosine, fromBlob, rrf, toBlob, top } from './rank.ts';

test('words: folded, stop and framing words dropped, unique, at most 12', () => {
  assert.equal(fold('Canción ÁRBOL'), 'cancion arbol');
  assert.deepEqual(words('What did the session say last week about the Release pipeline? release!'), ['release', 'pipeline']);
  assert.deepEqual(words('¿Qué dijo la sesión sobre la canción?'), ['cancion']);
  assert.equal(words(Array.from({ length: 30 }, (_, i) => `w${i}x`).join(' ')).length, 12);
});

test('ftsQuery and wordsHeld: prefixes from four letters, folded matching', () => {
  assert.equal(ftsQuery(['ci', 'deploy']), '"ci" OR "deploy"*');
  assert.equal(wordsHeld('Deployed the CI to staging', ['deploy', 'ci', 'prod']), 2);
});

test('fragments: a short text is one; a long one is cut at boundaries with overlap and loses nothing', () => {
  assert.deepEqual(fragments('  hello\r\n\r\n\r\nworld  '), ['hello\n\nworld']);
  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about topic ${i}.`).join(' ');
  const parts = fragments(long, 300, 50);
  assert.ok(parts.length > 5);
  assert.ok(parts.every((p) => p.length <= 300));
  for (let i = 0; i < 60; i++) assert.ok(parts.some((p) => p.includes(`Sentence number ${i} `)), `sentence ${i} kept`);
  assert.deepEqual(fragments(''), []);
});

test('redact: provider tokens, keys, JWTs and password assignments go; ordinary text stays', () => {
  // Built from pieces so no line of this file reads as a real credential to G-PRIVATE-DATA; none of these is one.
  const fake = ['use ' + 'sk-' + 'ant-abcdefghij1234567890', 'and ' + 'ghp' + '_abcdefghijklmnopqrstuvwx,', 'password: hunter22x,', 'AK' + 'IAABCDEFGHIJKLMNOP;', 'AI' + 'zaSyA1234567890abcdefghijklmnopqrstu'];
  const r = redact(fake.join(' '));
  assert.equal(r.redacted, 5);
  assert.ok(!/sk-ant|ghp_|hunter22x|AKIA|AIza/.test(r.text));
  const more = ['xox' + 'c-123456789012-abcdef', 'xox' + 'd-abcdefgh%2Bijkl%3D', 'xa' + 'pp-1-A012345678-abcdef', 'gh' + 's_12345_abcdefghijklmnopqrstu', 'ya' + '29.abcdefghijklmnopqrstuvwx', '1/' + '/0abcdefghijklmnopqrstuvwx', 'GOC' + 'SPX-abcdefghijklmnopqrstuvwx',
    'xw' + 'fp-1234567890-abcdef', 'hooks.sl' + 'ack.com/services/T0000/B0000/abcdefghijklmn', 'ya' + '29.c.b0abcdefghijklmnopqrstuvwx', '1%2F' + '%2F0abcdefghijklmnopqrstuvwx', '/priv' + 'ate-0123456789abcdef01234567', '%2Fpriv' + 'ate-0123456789abcdef01234567'];
  assert.equal(redact(more.join(' and ')).text, more.map(() => '[redacted]').join(' and '), 'and those of the accounts the plugins read');
  assert.equal(redact('the token bucket algorithm limits rate').redacted, 0);
  const pem = (edge: string) => `-----${edge} OPENSSH PRIVATE KEY-----`;
  assert.equal(redact(`${pem('BEGIN')}\nabc\n${pem('END')}`).text, '[redacted]');
});

test('helpers: context line, digest, invisible characters', () => {
  assert.equal(contextLine('build', 'laptop · ~/x', '2026-12-14T10:00:00Z'), 'build · laptop · ~/x · 2026-12-14');
  assert.equal(digest('a', 'b'), digest('a', 'b'));
  assert.notEqual(digest('a', 'b'), digest('ab', ''));
  assert.equal(visible('a​b‮c'), 'abc');
});

test('rank: RRF fuses by rank, cosine, blobs round-trip, top keeps the best', () => {
  const s = rrf([['a', 'b', 'c'], ['c', 'a']]);
  assert.ok(s.get('a')! > s.get('c')! && s.get('c')! > s.get('b')!);
  assert.equal(cosine(Float32Array.of(1, 0), Float32Array.of(1, 0)), 1);
  assert.equal(cosine(Float32Array.of(1, 0), Float32Array.of(0, 1)), 0);
  assert.equal(cosine(Float32Array.of(1), Float32Array.of(1, 2)), 0);
  assert.deepEqual(Array.from(fromBlob(toBlob(Float32Array.of(0.5, -2)))), [0.5, -2]);
  assert.deepEqual(top([3, 1, 4, 1, 5, 9, 2], 3, (n) => n).map((x) => x.item), [9, 5, 4]);
});
