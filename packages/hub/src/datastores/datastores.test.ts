// The hub's datastores with stand-in stores: unconfigured, up, down, slow, recovering; and that no connection string,
// user name or password reaches the answer or the log. The route is tested in api/datastores.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Datastores, type StoreOpeners } from './index.ts';

const MONGO_URL = 'mongodb://mongoadmin:M0ngoPassw0rd@mongo:27017/fleet?authSource=admin';
const PG_URL = 'postgres://pgadmin:Pg%40Passw0rd@postgres:5432/fleet';
const LEAKS = ['mongoadmin', 'M0ngoPassw0rd', 'pgadmin', 'Pg@Passw0rd', 'Pg%40Passw0rd', 'mongodb://mongo', 'postgres://pg'];

/** Openers whose behaviour each test scripts; `opens` counts the attempts. */
function stubs(script: { mongo?: () => Promise<unknown>; pg?: () => Promise<unknown>; mongoPing?: () => Promise<{ version: string }> } = {}) {
  const opens = { mongo: 0, pg: 0 };
  const closed: string[] = [];
  const openers: StoreOpeners = {
    openMongo: async () => {
      opens.mongo++;
      await script.mongo?.();
      return { ping: script.mongoPing ?? (async () => ({ version: '8.0.4' })), close: async () => { closed.push('mongo'); } };
    },
    openVectorStore: async () => {
      opens.pg++;
      await script.pg?.();
      return { ping: async () => ({ version: '17.2', vector: '0.8.0' }), close: async () => { closed.push('pg'); } };
    },
  };
  return { openers, opens, closed };
}

const noLeak = (what: string) => { for (const l of LEAKS) assert.ok(!what.includes(l), `${l} leaked into: ${what}`); };

/** How long this process has waited for a CPU so far, in ms: Linux tells it (/proc/self/schedstat), elsewhere 0. */
function cpuWait(): number {
  try { return Number(fs.readFileSync('/proc/self/schedstat', 'utf8').split(' ')[1]) / 1e6; } catch { return 0; }
}
/**
 * What a look counts of the `gap` since the one before, `waited` of it for a CPU. Whole up to 100 ms: a starved
 * computer holds a look that long while a timer runs on. Past that, all but the wait: a check blocking this process
 * counts, however it slices the block, and a busy computer holding it up does not. A busy-wait (a loop spinning
 * until a deadline) counts only the CPU it got on a starved computer, since no clock tells it from slowed work: a
 * calm run catches it.
 */
const counted = (gap: number, waited: number) => Math.max(Math.min(gap, 100), gap - waited);
/**
 * What `start` gives, and how long it took in looks 10 ms apart, each `counted`. The clock starts before `start` is
 * called: a check that blocks before its first await counts too. Where nothing tells the wait, the clock counts whole.
 */
async function took<T>(start: () => Promise<T>): Promise<{ got: T; ms: number }> {
  let ms = 0, last = Date.now(), held = cpuWait();
  const look = () => {
    const [now, w] = [Date.now(), cpuWait()];
    ms += counted(now - last, w - held);
    [last, held] = [now, w];
  };
  const t = setInterval(look, 10).unref(); // a check that never ends fails the test, and does not hold its process
  try { const got = await start(); look(); return { got, ms }; } finally { clearInterval(t); }
}

test('a look counts its gap whole up to 100 ms, and past that all but what this process waited for a CPU', () => {
  assert.deepEqual([counted(60, 50), counted(200, 0), counted(450, 0), counted(450, 300), counted(450, 440)], [60, 200, 450, 150, 100]);
});

test('the clock counts what blocks this process before the first await of what it times', async () => {
  const { ms } = await took(async () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); });
  // 100 of them at least, whatever the computer does: it can wait for a CPU inside the block too, which is taken off (seen: 99 ms). A clock begun later has none.
  assert.ok(ms >= 100, `a block of 300 ms (${ms} ms)`);
});

test('unconfigured: both stores say so, and nothing is opened', async () => {
  const s = stubs();
  const d = new Datastores({ mongoUrl: '', pgUrl: undefined, log: () => assert.fail('nothing to log') }, s.openers);
  assert.deepEqual(await d.health(), { mongo: { configured: false, ok: false }, postgres: { configured: false, ok: false } });
  assert.deepEqual(s.opens, { mongo: 0, pg: 0 });
});

test('up: opened once and shared, versions answered, an up logged once, closed at the end', async () => {
  const s = stubs();
  const logs: string[] = [];
  const d = new Datastores({ mongoUrl: MONGO_URL, pgUrl: PG_URL, log: (l) => logs.push(l) }, s.openers);
  const [a, b] = await Promise.all([d.health(), d.health()]);
  assert.deepEqual(a, { mongo: { configured: true, ok: true, version: '8.0.4' }, postgres: { configured: true, ok: true, version: '17.2', vector: '0.8.0' } });
  assert.deepEqual(b, a);
  await d.health();
  assert.deepEqual(s.opens, { mongo: 1, pg: 1 });
  assert.deepEqual(logs, ['datastores: mongo is up (8.0.4)', 'datastores: postgres is up (17.2)']);
  await d.close();
  assert.deepEqual(s.closed.sort(), ['mongo', 'pg']);
  assert.equal((await d.health()).mongo.ok, false, 'a closed hub does not open again');
});

test('down: the error is answered and logged with every URL, user and password redacted; the next call opens again', async () => {
  let fail = true;
  const s = stubs({
    pg: async () => { if (fail) throw new Error(`password authentication failed for user "pgadmin" (${PG_URL}, Pg@Passw0rd)`); },
    mongo: async () => { throw new Error(`MongoServerSelectionError: connect ECONNREFUSED ${MONGO_URL} as mongoadmin`); },
  });
  const logs: string[] = [];
  const d = new Datastores({ mongoUrl: MONGO_URL, pgUrl: PG_URL, log: (l) => logs.push(l) }, s.openers);
  const h = await d.health();
  assert.equal(h.mongo.ok, false);
  assert.equal(h.postgres.ok, false);
  assert.match(h.postgres.error ?? '', /password authentication failed for user "<redacted>"/);
  assert.match(h.mongo.error ?? '', /ECONNREFUSED mongodb:\/\/<redacted>/);
  noLeak(JSON.stringify(h));
  noLeak(logs.join('\n'));
  assert.equal(logs.length, 2);
  fail = false;
  const again = await d.health();
  assert.equal(again.postgres.ok, true, 'a store that comes up is opened on the next call');
  assert.deepEqual(s.opens, { mongo: 2, pg: 2 });
  assert.ok(logs.includes('datastores: postgres is up (17.2)'));
  assert.equal(logs.filter((l) => l.startsWith('datastores: mongo is down')).length, 1, 'a store still down is not logged again');
});

test('slow: a store that does not answer within the timeout is reported down, and the other is unaffected', async () => {
  const s = stubs({ mongo: () => new Promise(() => undefined) });
  const d = new Datastores({ mongoUrl: MONGO_URL, pgUrl: PG_URL, timeoutMs: 50, log: () => undefined }, s.openers);
  const { got: h, ms } = await took(() => d.health());
  assert.ok(ms < 1000, `no longer than its timeout and a margin (${ms} ms)`);
  assert.deepEqual(h.mongo, { configured: true, ok: false, error: 'no answer within 50 ms' });
  assert.equal(h.postgres.ok, true);
});

test('a ping that fails after opening reports down, redacted, and up again when it answers', async () => {
  let up = false;
  const s = stubs({ mongoPing: async () => { if (!up) throw new Error(`lost ${MONGO_URL}`); return { version: '8.0.4' }; } });
  const d = new Datastores({ mongoUrl: MONGO_URL, log: () => undefined }, s.openers);
  const h = await d.health();
  assert.equal(h.mongo.ok, false);
  noLeak(JSON.stringify(h));
  up = true;
  assert.equal((await d.health()).mongo.ok, true);
  assert.equal(s.opens.mongo, 1, 'an open handle is pinged again, not reopened');
});

const REAL = process.env.FLEET_TEST_PG_URL && process.env.FLEET_TEST_MONGO_URL;
test(REAL ? 'with the real stores (FLEET_TEST_PG_URL, FLEET_TEST_MONGO_URL): both up, versions answered, nothing secret in it'
  : 'with the real stores: skipped, FLEET_TEST_PG_URL and FLEET_TEST_MONGO_URL are not both set', { skip: !REAL }, async () => {
  const logs: string[] = [];
  const d = new Datastores({ mongoUrl: process.env.FLEET_TEST_MONGO_URL, pgUrl: process.env.FLEET_TEST_PG_URL, log: (l) => logs.push(l) });
  try {
    const h = await d.health();
    assert.equal(h.mongo.ok, true, h.mongo.error);
    assert.equal(h.postgres.ok, true, h.postgres.error);
    assert.match(h.mongo.version ?? '', /^\d+\.\d+/);
    assert.match(h.postgres.version ?? '', /^\d+/);
    const secrets = [process.env.FLEET_TEST_PG_URL!, process.env.FLEET_TEST_MONGO_URL!].flatMap((u) => /:\/\/([^:@/]+):([^@/]+)@/.exec(u)?.slice(1) ?? []);
    for (const s of secrets) assert.ok(!JSON.stringify(h).includes(s) && !logs.join('\n').includes(s));
  } finally {
    await d.close();
  }
  const wrong = new Datastores({ pgUrl: process.env.FLEET_TEST_PG_URL!.replace(/:\/\/([^:@/]+):([^@/]*)@/, '://$1:wrongpass-zzq9@'), log: () => undefined });
  const h = await wrong.health();
  assert.equal(h.postgres.ok, false);
  assert.ok(!(h.postgres.error ?? '').includes('wrongpass-zzq9'));
  await wrong.close();
});
