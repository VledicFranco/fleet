// A text and an id as a request gives them: what is taken and as what, and each refusal's own words, since whoever asked reads them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from './errors.ts';
import { idOf, textOf } from './given.ts';

/** The status and the words it is refused with. */
const refused = (ask: () => unknown): [number, string] => {
  try { ask(); } catch (e) { assert.ok(e instanceof HttpError); return [e.status, e.message]; }
  return assert.fail('it was taken');
};

test('a text a request gave is taken trimmed and without what prints as nothing, up to its length; none, a longer one and one with a secret in it are a 400 that names the field and quotes nothing', () => {
  assert.equal(textOf('  The pass\u200bports ', 'objective', 13), 'The passports');
  for (const none of [undefined, null, 7, ['a'], {}, '', ' \n', '\u200b\u2060']) assert.deepEqual(refused(() => textOf(none, 'objective', 13)), [400, 'objective is required']);
  assert.deepEqual(refused(() => textOf('The passports!', 'objective', 13)), [400, 'objective is longer than 13 characters']);
  for (const secret of ['password: hunter22x', 'pass\u200bword: hunter22x']) assert.deepEqual(refused(() => textOf(secret, 'next', 300)), [400, 'next looks like it holds a password or a token: that goes in the vault']);
});

test('an id a request gave is a whole number from 1, as a number or as its digits; anything else is a 400 that names the field', () => {
  assert.deepEqual([1, '12', Number.MAX_SAFE_INTEGER].map((v) => idOf(v, 'parent')), [1, 12, Number.MAX_SAFE_INTEGER]);
  for (const v of [undefined, null, true, [3], {}, '', ' ', 'x', 0, '0', -1, 1.5, '1.5', NaN, Infinity, 2 ** 53]) assert.deepEqual(refused(() => idOf(v, 'parent')), [400, 'parent is an id: a whole number from 1']);
});
