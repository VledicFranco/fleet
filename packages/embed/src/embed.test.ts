import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { cut, localEmbedder, LOCAL_MODEL, withPrefix } from './index.ts';

const workerPath = fileURLToPath(new URL('./fake-worker.ts', import.meta.url));

test('cut keeps the first values at unit length; prefixes follow the model card', () => {
  const v = cut([3, 4, 12], 2);
  assert.deepEqual(Array.from(v).map((x) => +x.toFixed(3)), [0.6, 0.8]);
  assert.equal(withPrefix('hola', 'query'), 'task: search result | query: hola');
  assert.equal(withPrefix('hola', 'document'), 'title: none | text: hola');
  assert.equal(withPrefix('hola', 'document', 'web-lint · laptop | /w\n'), 'title: web-lint · laptop /w | text: hola', 'the title cannot break the format');
  assert.throws(() => localEmbedder({ cacheDir: '.', dims: 300 }), /dimensions/);
});

test('the client starts the child on demand, answers in order, stops when idle and starts again', async () => {
  const lines: string[] = [];
  const e = localEmbedder({ cacheDir: '.', workerPath, idleMs: 300, log: (l) => lines.push(l) });
  assert.equal(e.model, LOCAL_MODEL.name);
  assert.equal(e.running(), false, 'nothing runs until asked');
  const [a, b] = await Promise.all([e.embed(['ab', 'abcd'], 'document'), e.embed(['x'], 'query')]);
  assert.equal(a.length, 2);
  assert.equal(a[0].length, 256);
  assert.ok(Math.abs(Math.hypot(...a[0]) - 1) < 1e-5, 'unit length');
  assert.ok(a[1][0] > a[0][0], 'each text its own vector');
  assert.equal(b.length, 1);
  assert.equal(e.running(), true);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(e.running(), false, 'stopped after idling');
  assert.equal((await e.embed(['again'], 'document')).length, 1, 'starts again');
  e.close();
  assert.ok(lines.some((l) => l.includes('idle')));
});

test('a failing batch rejects; a crashing child fails what it owed and the next request starts a new one', async () => {
  const e = localEmbedder({ cacheDir: '.', workerPath, idleMs: 60_000 });
  await assert.rejects(e.embed(['fail'], 'document'), /fake failure/);
  await assert.rejects(e.embed(['crash'], 'document'), /stopped/);
  assert.equal((await e.embed(['fine'], 'document')).length, 1);
  e.close();
  assert.equal(e.running(), false);
  assert.deepEqual(await e.embed([], 'query'), [], 'nothing to embed starts nothing');
  assert.equal(e.running(), false);
});

test('the child sees none of the hub\'s secrets, and a model that cannot load is not retried at once', async () => {
  const keep = { ...process.env };
  Object.assign(process.env, { FLEET_OWNER_TOKEN: 'o', FLEET_API_TOKEN: 'a', GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't' });
  try {
    const e = localEmbedder({ cacheDir: '.', workerPath });
    const [[secrets, path]] = await e.embed(['env'], 'document');
    e.close();
    assert.deepEqual([secrets, path], [0, 1], 'no secret reaches the child; PATH does');
  } finally {
    for (const k of ['FLEET_OWNER_TOKEN', 'FLEET_API_TOKEN', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) if (!(k in keep)) delete process.env[k];
  }
  const lines: string[] = [];
  const off = localEmbedder({ cacheDir: 'no-model', workerPath, retryMs: 60_000, log: (l) => lines.push(l) });
  await assert.rejects(off.embed(['x'], 'document'), /offline/);
  await assert.rejects(off.embed(['x'], 'document'), /tries again later/);
  assert.equal(lines.filter((l) => l.includes('starting')).length, 1, 'one heavy start, not one per request');
  off.close();
});

test('a model that cannot load while a request waits fails the request, and the child\'s last message does not crash the hub', async () => {
  const lines: string[] = [];
  const e = localEmbedder({ cacheDir: 'fails-busy', workerPath, retryMs: 60_000, log: (l) => lines.push(l) });
  await assert.rejects(e.embed(['x'], 'document'), /offline/);
  // The request's own error comes in the same read as the load error, after the client stopped the child: a throw
  // there is uncaught (fatal in the hub), so wait inside the test for it to land here.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(e.running(), false, 'the child that could not load is stopped');
  assert.equal(lines.filter((l) => l.includes('starting')).length, 1, 'started once');
  e.close();
});
