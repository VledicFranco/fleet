// The hub, the node and the keeper read a number in their environment through one reader, @fleet/protocol's numberEnv. A bare
// Number() makes a typo NaN, every comparison with NaN is false, and the limit it was to be is off without a word.
// It sees the variable handed straight to the conversion, not one carried there under another name: that is review's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, repoFiles } from '../gates/checkout.mjs';

const ENV = String.raw`(?:[\w.]*\.)?env\s*(?:\??\.|\[)`;
const BARE = new RegExp(String.raw`\b(?:Number|parseInt|parseFloat)\s*\(\s*\(*${ENV}|(?:^|[=(,?:&|[])\s*\+\s*\(*${ENV}`, 'gm');
const bare = (text) => [...text.matchAll(BARE)].map((m) => text.slice(0, m.index + m[0].length).split('\n').length);

test('the check finds a number read bare, in every form, and nothing else', () => {
  for (const b of ['Number(env.X ?? 8)', 'Number(process.env.X)', "Number( env['X'] )", 'Number(\n  env.X)', 'Number.parseInt(env.X, 10)', 'parseFloat(cfg.env.X)', 'Number(env?.X)', 'Number((env.X ?? "1"))', 'const n = +env.X;', 'f(+process.env.X)']) assert.equal(bare(b).length, 1, b);
  for (const ok of ["numberEnv(env, 'X', { min: 1 }, say)", 'Number(raw)', 'Number(environment.X)', "'a' + env.X", 'Number(n) > env.X']) assert.deepEqual(bare(ok), [], ok);
});

test('no number in the environment of the hub, the node or the keeper is read bare', () => {
  const files = repoFiles().filter((f) => /^packages\/(hub|node|keeper)\/(src|bin)\/.*\.(ts|mjs)$/.test(f) && !/\.(test|testkit)\.ts$/.test(f));
  for (const p of ['hub', 'node', 'keeper']) assert.ok(files.includes(`packages/${p}/src/main.ts`), p);
  assert.deepEqual(files.flatMap((f) => bare(read(f)).map((line) => `${f}:${line}`)), []);
});
