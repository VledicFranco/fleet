// GET /api/datastores: owner-only (pinned in routes.test.ts too), answering the hub's Datastores as they are, or "not
// configured" for both when the hub was given none; a down store's error reaches the answer redacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Datastores, type StoreOpeners } from '../datastores/index.ts';
import type { Hub } from '../fleet/index.ts';
import type { Ctx } from './router.ts';
import { apiRouter } from './server.ts';

const MONGO_URL = 'mongodb://mongoadmin:M0ngoPassw0rd@mongo:27017/fleet?authSource=admin';
const PG_URL = 'postgres://pgadmin:PgPassw0rd@postgres:5432/fleet';
const openers: StoreOpeners = {
  openMongo: async () => ({ ping: async () => ({ version: '8.0.4' }), close: async () => undefined }),
  openVectorStore: async () => { throw new Error(`password authentication failed for user "pgadmin" at ${PG_URL}`); },
};
const hub = { sessions: new Map(), db: { setting: () => null } } as unknown as Hub;
const ctx = { actor: 'human', params: [], body: {}, url: new URL('http://x/api/datastores') } as unknown as Ctx;

test('GET /api/datastores is the owner\'s, and answers the hub\'s datastores, a down one redacted', async () => {
  const d = new Datastores({ mongoUrl: MONGO_URL, pgUrl: PG_URL, log: () => undefined }, openers);
  const hit = apiRouter(hub, undefined, undefined, null, undefined, d).match('GET', '/api/datastores')!;
  assert.equal(hit.route.humanOnly, true);
  const out = await hit.route.h(ctx);
  assert.deepEqual(out, {
    mongo: { configured: true, ok: true, version: '8.0.4' },
    postgres: { configured: true, ok: false, error: 'password authentication failed for user "<redacted>" at postgres://<redacted>' },
  });
  for (const leak of ['mongoadmin', 'M0ngoPassw0rd', 'pgadmin', 'PgPassw0rd']) assert.ok(!JSON.stringify(out).includes(leak), leak);
});

test('GET /api/datastores on a hub given no datastores: neither is configured', async () => {
  const none = apiRouter(hub).match('GET', '/api/datastores')!;
  assert.deepEqual(await none.route.h(ctx), { mongo: { configured: false, ok: false }, postgres: { configured: false, ok: false } });
});
