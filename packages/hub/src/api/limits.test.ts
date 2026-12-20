// A list's `?limit=` (common.ts limitParam) on the two lists that read the events table, which caps nothing itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { apiRouter } from './features.ts';
import type { Ctx } from './router.ts';

test('a ?limit= that is not a positive whole number falls back to the default instead of failing or reading everything', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-routes-limit-'));
  const db = new Db(dir);
  try {
    for (let i = 0; i < 250; i++) {
      db.addEvent({ at: new Date(0).toISOString(), sessionId: 's1', kind: 'hook.Stop', data: {} });
      db.addEvent({ at: new Date(0).toISOString(), kind: 'audit.keys', actor: 'human', data: {} });
    }
    const session = { id: 's1', nodeId: 'n1', accountId: 'a1', role: 'worker', grant: 'observe', state: 'idle' } as SessionInfo;
    const hub = { sessions: new Map([[session.id, session]]), humanIsActive: () => false, db } as unknown as Hub;
    const router = apiRouter(hub);
    const get = async (p: string, params: string[] = []) => {
      const url = new URL(`http://x${p}`);
      const out = await router.match('GET', url.pathname)!.route.h({ actor: 'human', params, body: {}, url, res: { on() {} } } as unknown as Ctx);
      return (out as { events: unknown[] }).events.length;
    };
    for (const limit of ['abc', '2.5x', '-1', '0', '']) {
      assert.equal(await get(`/api/sessions/s1/events?limit=${limit}`, ['s1']), 100, `events, limit=${limit}`);
      assert.equal(await get(`/api/audit?limit=${limit}`), 200, `audit, limit=${limit}`);
    }
    assert.equal(await get('/api/sessions/s1/events?limit=2.5', ['s1']), 2, 'a fraction is rounded down');
    assert.equal(await get('/api/audit?limit=7'), 7);
    assert.equal(await get('/api/sessions/s1/events', ['s1']), 100);
    // Past a 64-bit integer SQLite refuses the LIMIT (a 500): a number that large asks for every row, and gets them.
    for (const limit of ['1e20', '1e308']) {
      assert.equal(await get(`/api/sessions/s1/events?limit=${limit}`, ['s1']), 250, `events, limit=${limit}`);
      assert.equal(await get(`/api/audit?limit=${limit}`), 250, `audit, limit=${limit}`);
    }
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
