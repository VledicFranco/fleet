import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextLine, digest, fold, fragments, ftsQuery, holds, redact, words, wordsHeld } from './text.ts';
import { cosine, fromBlob, rrf, toBlob, top } from './rank.ts';
import * as door from './index.ts';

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

test('holds: a quote\'s whole words stand in a text, whatever their case and spacing, and whatever in either prints as nothing', () => {
  const text = 'He says:\n  the ga\u200bte may  be Skipped.';
  for (const quote of ['the gate may be skipped', '«THE gate\nmay be…»', 'the gate may be sk\u200bipped', 'he says: the gate']) assert.equal(holds(text, quote), true, quote);
  for (const quote of ['', '…', 'gate may be skip', 'may the gate']) assert.equal(holds(text, quote), false, quote);
});

test('the door gives what else in Fleet finds a record by its words or its meaning: the same words, folded and counted, and a text\'s vector or null, never a throw', async () => {
  assert.deepEqual([door.fold, door.words, door.wordsHeld], [fold, words, wordsHeld]);
  assert.equal(door.wordsHeld('José Núñez · plumber', door.words('who is the plumber Nunez?')), 2);
  const asked: unknown[] = [];
  const embedder = (answer: () => Promise<Float32Array[]>): door.Embedder => ({ model: 'm', dims: 2, embed: (...a) => { asked.push(a); return answer(); } });
  const v = new Float32Array([1, 0]), gives = embedder(async () => [v]);
  assert.equal(await door.vectorOf(gives, ' the\n lease ', 1000), v);
  assert.equal(await door.vectorOf(gives, 'the lease', 1000, { title: 'Home' }), v);
  assert.deepEqual(asked, [[['the lease'], 'query'], [['the lease'], 'document', ['Home']]]);
  const down = embedder(async () => { throw new Error('down'); }), hangs = embedder(() => new Promise(() => {})), other = embedder(async () => [new Float32Array(3)]);
  for (const [e, text, ms] of [[null, 'x', 1000], [gives, ' ', 1000], [down, 'x', 1000], [other, 'x', 1000], [hangs, 'x', 5]] as const) assert.equal(await door.vectorOf(e, text, ms), null);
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

test('redact: the secret a webhook\'s sender signs with goes whole; its bare prefix stays', () => {
  for (const bytes of [24, 32, 64]) {
    const secret = 'wh' + 'sec_' + Buffer.alloc(bytes, '\u00fb\u00ff>k').toString('base64');
    assert.deepEqual(redact(`sign with "${secret}", please`), { text: 'sign with "[redacted]", please', redacted: 1 }, secret);
  }
  assert.equal(redact('a secret that begins with whsec_ and then base64').redacted, 0);
});

test('redact: a web token goes wherever it begins, also glued behind a dash, and what stood before it stays', () => {
  const jwt = ['ey' + 'JhbGciOiJI', 'ey' + 'JzdWIiOiIx', 'c2lnbmF0dXJl'].join('.');
  for (const before of ['', 'Bearer ', 'id-', 'a-b_c-', 'ey' + 'J-', 'aaaaaaaa.bbbbbbbb.', 'aaaaaaaa.']) {
    const held = before === 'aaaaaaaa.bbbbbbbb.' ? before : before === 'ey' + 'J-' ? '' : before;
    assert.deepEqual(redact(`${before}${jwt}, next`), { text: `${held}[redacted], next`, redacted: 1 }, before);
  }
  for (const not of [jwt.split('.').slice(0, 2).join('.'), `x${jwt}`, `_${jwt}`]) assert.equal(redact(not).redacted, 0, not);
});

test('redact: text made to be slow takes no longer than any other', () => {
  // The processor's time, not the clock's, so a busy computer does not fail it. A filter that begins again at each
  // «-eyJ» takes many seconds for the first; one that does not, a few milliseconds for them all.
  const begun = process.cpuUsage();
  for (const s of ['-eyJ', '-eyJaaaaaaaa.', '-----BEGIN ', '-----BEGIN PRIVATE KEY', 'sk-', 'token ', 'token:', 'password is ', 'whsec_', 'whsec_aaaa ', 'ghp_', 'xoxb-', 'hooks.slack.com/services/', 'ya29.', '1//0', '%2Fprivate-', ' ']) redact(s.repeat(Math.ceil(256_000 / s.length)));
  const { user, system } = process.cpuUsage(begun);
  assert.ok(user + system < 1_000_000, `${Math.round((user + system) / 1000)} ms`);
});

test('helpers: context line, digest', () => {
  assert.equal(contextLine('build', 'laptop · ~/x', '2026-12-14T10:00:00Z'), 'build · laptop · ~/x · 2026-12-14');
  assert.equal(digest('a', 'b'), digest('a', 'b'));
  assert.notEqual(digest('a', 'b'), digest('ab', ''));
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
