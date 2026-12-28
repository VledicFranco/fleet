// What a worker's Claude writes in its turn (ADR-043), through a real hub: the owner's page has it as it comes and as it is filed, a computer is told that this hub shows it, and Lysica is given none of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { loadSecrets } from '../auth/index.ts';
import { owner, until, world } from './world.testkit.ts';

test('a page that opens in the middle of a turn has the words so far; its session\'s events hold the filed ones for the owner, and for Lysica neither', async () => {
  const w = await world();
  try {
    const n = await w.node('busy'), { base, cookie } = await owner(w), { apiToken } = loadSecrets(w.dir, {}).secrets, id = 's-n1', at = '2026-01-01T00:00:00.000Z';
    assert.equal(n.welcome.words, true);
    n.send({ t: 'words', sessionId: id, said: [{ id: 'm', at, from: 0, text: 'Secret plan' }] });
    n.send({ t: 'event', event: { at, kind: 'hook.MessageDisplay', sessionId: id, nodeId: 'n1', data: { id: 'k', at, text: 'Filed plan' } } });
    await n.heard();
    const told: string[] = [], page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    page.on('message', (m) => { told.push(String(m)); });
    await until('the page to have the words', () => told.some((m) => m.includes('"t":"words"')));
    page.close();
    assert.deepEqual(JSON.parse(told.find((m) => m.includes('"t":"words"'))!), { t: 'words', said: [{ sessionId: id, said: [{ id: 'm', at, from: 0, text: 'Secret plan' }] }] });
    const read = async (path: string, headers: Record<string, string>) => { const r = await fetch(`http://${base}${path}`, { headers }); assert.equal(r.status, 200, path); return r.text(); };
    assert.match(await read(`/api/sessions/${id}/events`, { cookie }), /Filed plan/);
    n.send({ t: 'event', event: { at, kind: 'hook.PreToolUse', sessionId: id, nodeId: 'n1', data: { tool: 'Read' } } });
    for (let i = 0; i < 200; i++) n.send({ t: 'event', event: { at, kind: 'hook.MessageDisplay', sessionId: id, nodeId: 'n1', data: { id: `k${i}`, at, text: 'Filed plan' } } });
    await n.heard();
    const kinds = async (path: string, who: Record<string, string>) => (JSON.parse(await read(path, who)) as { events: Array<{ kind: string }> }).events.map((e) => e.kind);
    assert.deepEqual([await kinds(`/api/sessions/${id}/events?limit=1`, { cookie }), await kinds(`/api/sessions/${id}/events?limit=1`, { authorization: `Bearer ${apiToken}` })], [['hook.MessageDisplay'], ['hook.PreToolUse']], 'she has as many as she asks for');
    const [all, hers] = [await kinds('/api/fleet', { cookie }), await kinds('/api/fleet', { authorization: `Bearer ${apiToken}` })];
    assert.deepEqual([hers.includes('hook.MessageDisplay'), hers.at(-1), all.at(-1)], [false, 'hook.PreToolUse', 'hook.MessageDisplay']);
    for (const path of [`/api/sessions/${id}/events`, `/api/sessions/${id}`, '/api/fleet', '/api/audit']) assert.doesNotMatch(await read(path, { authorization: `Bearer ${apiToken}` }), /Filed plan|Secret plan/, path);
  } finally { await w.done(); }
});
