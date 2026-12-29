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

test('a computer\'s words are of its own workers alone, also those it files: another one\'s are neither kept nor shown there, and no event of its ends what is written there now', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy'), n2 = await w.node('busy', { nodeId: 'n2' }), { base, cookie } = await owner(w), id = 's-n1', at = '2026-01-01T00:00:00.000Z';
    const says = (n: typeof n1, text: string) => n.send({ t: 'words', sessionId: id, said: [{ id: text, at, from: 0, text }] });
    const files = (n: typeof n1, text: string, sessionId = id) => n.send({ t: 'event', event: { at, kind: 'hook.MessageDisplay', sessionId, nodeId: 'n1', data: { id: text, at, text } } });
    const told: Array<{ t: string; event?: { kind: string; sessionId: string | null; nodeId: string } }> = [], page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    page.on('message', (m) => { told.push(JSON.parse(String(m)) as (typeof told)[number]); });
    await until('the page to be greeted', () => told.some((m) => m.t === 'words'));
    says(n1, 'True now');
    files(n1, 'True kept');
    await n1.heard();
    says(n2, 'Forged now');
    files(n2, 'Forged kept');
    files(n2, 'Of nobody', 's-gone');
    files(n2, 'Its own', 's-n2');
    const ends = (n: typeof n1, kind: string, sessionId = id, data = {}) => n.send({ t: 'event', event: { at, kind, sessionId, nodeId: 'n1', data } });
    // The page goes by these too, and takes the answer of a `Stop` that calls itself another conversation's: it is told of none.
    for (const kind of ['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit', 'session.started', 'session.exited', 'session.start.failed']) ends(n2, kind);
    for (const aside of [false, true]) ends(n2, 'hook.Stop', id, { said: { id: 'True now', at }, lastMessage: 'Forged answer', aside });
    for (const sessionId of ['s-gone', 's-n2']) ends(n2, 'hook.Stop', sessionId);
    await n2.heard();
    const late: Array<{ t: string }> = [], other = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    other.on('message', (m) => { late.push(JSON.parse(String(m)) as { t: string }); });
    await until('a page that connects now to have the words', () => late.some((m) => m.t === 'words'));
    other.close();
    assert.deepEqual(late.find((m) => m.t === 'words'), { t: 'words', said: [{ sessionId: id, said: [{ id: 'True now', at, from: 0, text: 'True now' }] }] });
    ends(n1, 'hook.Stop');
    await until('the page to hear of the true end', () => told.some((m) => m.event?.kind === 'hook.Stop' && m.event.sessionId === id));
    page.close();
    assert.deepEqual(told.filter((m) => m.t === 'event' && /^hook/.test(m.event!.kind)).map((m) => [m.event!.kind, m.event!.sessionId, m.event!.nodeId]),
      [['hook.MessageDisplay', id, 'n1'], ['hook.MessageDisplay', 's-n2', 'n2'], ['hook.Stop', 's-gone', 'n2'], ['hook.Stop', 's-n2', 'n2'], ['hook.Stop', id, 'n1']]);
    const kept = (await Promise.all([id, 's-n2', 's-gone'].map(async (s) => (await (await fetch(`http://${base}/api/sessions/${s}/events`, { headers: { cookie } })).json() as { events?: Array<{ kind: string; data: { text?: string } }> }).events ?? []))).flat();
    assert.deepEqual(kept.filter((e) => e.kind === 'hook.MessageDisplay').map((e) => e.data.text), ['True kept', 'Its own']);
    assert.deepEqual(w.db.recentEvents(1000).filter((e) => e.kind === 'hook.MessageDisplay').length, 2, 'in the log neither');
  } finally { await w.done(); }
});
