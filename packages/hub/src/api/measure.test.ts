// The owner's week over the API (H-12): theirs alone, kept across a restart, and a question of a real link's session counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Measured } from '@fleet/protocol';
import { Measure } from '../measure/index.ts';
import { owner, world } from './world.testkit.ts';

const cards = {};
const asked = { what: 'Put it online?', why: 'Its tests pass.', options: [{ id: 'now', label: 'Now', cost: 'a minute offline' }, { id: 'later', label: 'Later', cost: 'nothing' }], recommend: 'now', undo: 'One click puts the old one back.' };

test('H-12 AC-2 AC-6: a page\'s report, a card, a question of Claude Code\'s and an act of the supervisor\'s are read back by the owner alone, also after a redeploy', async (t) => {
  const w = await world(undefined, null, undefined, {}, { cards });
  t.after(() => fs.rmSync(w.dir, { recursive: true, force: true }));
  const measure = new Measure(w.hub);
  measure.start();
  measure.serve();
  let was: Measured;
  try {
    const { base, cookie } = await owner(w);
    const { apiToken } = JSON.parse(fs.readFileSync(`${w.dir}/secrets.json`, 'utf8')) as { apiToken: string };
    const call = async <T,>(method: string, path: string, body?: unknown, as: Record<string, string> = { cookie }) => {
      const r = await fetch(`http://${base}${path}`, { method, headers: { ...as, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, data: await r.json() as T };
    };
    const now = Date.now();
    assert.deepEqual(await call('POST', '/api/measure', { zone: 'UTC', looked: [{ page: 'fleet', from: now - 2000, to: now }] }), { status: 200, data: { ok: true } });
    assert.equal((await call('POST', '/api/measure', { zone: 'UTC', looked: 'much' })).status, 400);
    const card = await call<{ id: string }>('POST', '/api/cards', asked);
    await call('POST', `/api/cards/${card.data.id}/answer`, { option: 'now' });
    const n = await w.node('busy');
    n.session('awaiting-permission', { pendingPermission: { tool: 'Bash', summary: 'ls', at: 't1' } });
    await n.heard();
    w.hub.audit('supervisor', 'spawn', {});
    was = (await call<Measured>('GET', '/api/measure')).data;
    assert.deepEqual([was.week.asked, was.week.answered, was.week.alone], [2, 1, 1]);
    // The stretch can have begun on Sunday.
    assert.equal(was.week.seconds + was.before.seconds, 2);
    for (const method of ['GET', 'POST']) assert.equal((await call(method, '/api/measure', method === 'POST' ? { zone: 'UTC', looked: [] } : undefined, { authorization: `Bearer ${apiToken}` })).status, 403);
    const { events } = (await call<{ events: Array<{ kind: string }> }>('GET', '/api/audit')).data;
    assert.ok(!events.some((e) => e.kind.includes('measure')), 'a report is no act');
  } finally { measure.standby(); measure.stop(); await w.done(true); }
  const r = await world(w.dir);
  try {
    const { base, cookie } = await owner(r);
    assert.deepEqual(await (await fetch(`http://${base}/api/measure`, { headers: { cookie } })).json(), was);
  } finally { await r.done(true); }
});
