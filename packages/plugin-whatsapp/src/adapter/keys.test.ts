// The key store over messages: nothing is done before the hub says it is kept, what arrives meanwhile goes together, and
// the library's own cache and values work on top of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferJSON, initAuthCreds, makeCacheableSignalKeyStore, type SignalKeyStore } from 'baileys';
import { Keys, type Asked } from './keys.ts';
import { settle } from './device.testkit.ts';

const codec = { pack: (v: unknown) => JSON.stringify(v, BufferJSON.replacer), unpack: (_: string, t: string) => JSON.parse(t, BufferJSON.reviver) as unknown };
function made(): { keys: Keys; asked: Asked[]; answer(m: Parameters<Keys['heard']>[0]): void } {
  const asked: Asked[] = [];
  const keys = new Keys((m) => asked.push(m), codec);
  return { keys, asked, answer: (m) => keys.heard(m) };
}
const state = (p: Promise<unknown>) => { let is = 'waits'; p.then(() => { is = 'done'; }, () => { is = 'failed'; }); return () => is; };

test('a write is done when the hub has kept it, and not before', async () => {
  const { keys, asked, answer } = made();
  const one = state(keys.set({ session: { 'a.0': Buffer.from('one') } }));
  await settle();
  assert.equal(asked.length, 1);
  const two = state(keys.set({ session: { 'a.0': Buffer.from('two'), 'b.0': Buffer.from('x') } }));
  const three = state(keys.set({ session: { 'b.0': null } }));
  const me = state(keys.creds('identity'));
  await settle();
  assert.deepEqual([asked.length, one(), two()], [1, 'waits', 'waits'], 'the rest waits for the first');
  answer({ tell: 'kept', n: asked[0].n });
  await settle();
  assert.deepEqual([one(), two(), asked.length], ['done', 'waits', 2]);
  assert.deepEqual(asked[1], {
    say: 'keep', n: 2, keys: [{ type: 'session', id: 'a.0', value: codec.pack(Buffer.from('two')) }, { type: 'session', id: 'b.0', value: null }],
    creds: 'identity',
  }, 'together, the last word of each');
  answer({ tell: 'kept', n: 2 });
  await settle();
  assert.deepEqual([two(), three(), me()], ['done', 'done', 'done']);
});

test('what the hub could not keep fails, and the next write is tried', async () => {
  const { keys, asked, answer } = made();
  const one = state(keys.set({ session: { a: Buffer.from('1') } }));
  await settle();
  answer({ tell: 'failed', n: 1 });
  await settle();
  assert.equal(one(), 'failed');
  const two = state(keys.set({ session: { a: Buffer.from('1') } }));
  await settle();
  answer({ tell: 'kept', n: asked[1].n });
  await settle();
  assert.equal(two(), 'done');
});

test('eight hundred keys go in parts, and the identity that counts on them with the last', async () => {
  const { keys, asked, answer } = made();
  const many = Object.fromEntries(Array.from({ length: 812 }, (_, i) => [String(i + 1), { k: i }]));
  const all = state(Promise.all([keys.set({ 'pre-key': many }), keys.creds('identity')]));
  for (let i = 0; i < 3; i++) { await settle(); assert.equal(all(), 'waits'); answer({ tell: 'kept', n: asked[i].n }); }
  await settle();
  assert.equal(all(), 'done');
  assert.deepEqual(asked.map((a) => a.say === 'keep' && [a.keys.length, a.creds]), [[300, undefined], [300, undefined], [212, 'identity']]);
});

test('under the library\'s cache it gives back what it was given, buffers too', async () => {
  const disk = new Map<string, string>();
  const asked: Asked[] = [];
  const keys: Keys = new Keys((m) => {
    asked.push(m);
    queueMicrotask(() => {
      if (m.say === 'get') {
        const values = Object.fromEntries(m.ids.map((id) => [id, disk.get(`${m.type} ${id}`)]).filter((x): x is [string, string] => x[1] !== undefined));
        keys.heard({ tell: 'got', n: m.n, values });
        return;
      }
      for (const k of m.keys) if (k.value === null) disk.delete(`${k.type} ${k.id}`); else disk.set(`${k.type} ${k.id}`, k.value);
      keys.heard({ tell: 'kept', n: m.n });
    });
  }, codec);
  const under: SignalKeyStore = { get: (type, ids) => keys.get(type, ids) as never, set: (data) => keys.set(data) };
  const pair = initAuthCreds().noiseKey;
  await makeCacheableSignalKeyStore(under).set({ 'pre-key': { 7: pair }, 'lid-mapping': { 15550100001: '80000000000001' },
    'message-secret': { x: { secret: Buffer.from('s') } } });
  const later = makeCacheableSignalKeyStore(under);
  const got = (await later.get('pre-key', ['7', '8'])) as Record<string, typeof pair>;
  assert.deepEqual(Object.keys(got), ['7']);
  assert.ok(Buffer.from(got[7].private).equals(Buffer.from(pair.private)) && Buffer.from(got[7].public).equals(Buffer.from(pair.public)));
  assert.deepEqual(await later.get('lid-mapping', ['15550100001']), { 15550100001: '80000000000001' });
  const before = asked.length;
  await later.get('pre-key', ['7']);
  assert.equal(asked.length, before, 'asked once');
  assert.deepEqual(await later.get('message-secret', ['x']), {}, 'the secrets of old polls are not kept');
  assert.equal([...disk.keys()].some((k) => k.startsWith('message-secret')), false);
});
