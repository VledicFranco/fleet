// The lease: one hub at a time, taken over from one that let go or was killed, and a database that refuses a write stops
// no hub.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../store/index.ts';
import { Lease } from './lease.ts';
import type { StateOf } from './store.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-lease-'));
const db = new Db(dir);
after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = () => { const said: string[] = []; return { said, yes: () => { said.push('granted'); }, no: () => { said.push('lost'); } }; };

test('one hub has it at a time: the next gets it when it is given back, or when it was not renewed', async () => {
  let now = 1000;
  const a = new Lease(db, { holdMs: 40, now: () => now }), b = new Lease(db, { holdMs: 40, now: () => now }), x = log(), y = log();
  a.take(x.yes, x.no);
  b.take(y.yes, y.no);
  await sleep(30);
  assert.deepEqual([x.said, y.said, a.held, b.held], [['granted'], [], true, false]);
  a.release();
  await sleep(30);
  assert.deepEqual([a.held, b.held], [false, true]);
  now += 1000;
  a.take(x.yes, x.no);
  await sleep(30);
  assert.deepEqual([a.held, b.held, y.said], [true, false, ['granted', 'lost']], 'whoever could not renew it lets go');
  a.release();
  b.release();
});

test('a write the database refuses is tried again, and what could not be renewed in time is let go', async () => {
  let now = 1000, full = false;
  const shaky = { state: (...given: Parameters<StateOf['state']>) => { const s = db.state(...given); return { get: (k: string) => s.get(k), delete: (k: string) => s.delete(k), set: (k: string, v: never) => { if (full) throw new Error('database or disk is full'); s.set(k, v); } }; } } as unknown as StateOf;
  const a = new Lease(shaky, { holdMs: 40, now: () => now }), x = log();
  full = true;
  a.take(x.yes, x.no);
  assert.equal(a.held, false);
  full = false;
  await sleep(30);
  assert.equal(a.held, true);
  full = true;
  await sleep(30);
  assert.equal(a.held, true, 'it is still its own for a while');
  now += 100;
  await sleep(30);
  assert.deepEqual([a.held, x.said], [false, ['granted', 'lost']]);
  full = false;
  await sleep(30);
  assert.equal(a.held, true);
  a.release();
});
