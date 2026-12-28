// The hub is back with an older log (a backup restored) that more than it greets with was added to since: page and greeting have no event in common
// (data/ws.ts, wentBack). The rest of what such a log means for her page is in history.test.ts.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, happens, hub, hubSocket, microphone, newPage, put, wait, type Drawn } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { OUTSIDE, press } from './pane.testkit.ts';
import { speaker } from './talk.ts';

microphone();
const media = matchMedia;
put('matchMedia', (q: string) => ({ ...media(q), matches: q.includes('reduced-motion') })); // or she blinks by chance

const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
let socket: ReturnType<typeof hubSocket>, p: Drawn;
/** The hub's log, one row of numbers for every session, and how long it takes to answer with hers. */
let log: Array<{ id: number; at: string; kind: string; sessionId: string; data: object }>, takes: number;
let clock = 0;
const note = (sessionId: string, kind: string, data: object) => { const e = { id: log.length + 1, at: new Date(++clock).toISOString(), kind, sessionId, data }; log.push(e); return e; };
const reply = async (text: string) => { await socket.says({ t: 'event', event: note('l', 'hook.Stop', { lastMessage: text }) }); };
/** So much of what a worker does, unheard by the page; the last of it. */
const others = (n: number) => { for (let k = 0; k < n; k++) note('w', 'hook.PreToolUse', { tool: 'Bash' }); return log.at(-1)!; };
const greets = async () => { await socket.opens({ nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events: log.slice(-200), suggestions: [], hub: null }); await socket.says({ t: 'pong' }); };
const said = () => (p.text('lys-thread') ?? '').match(/alpha|bravo|charlie|delta|echo/g) ?? [];
/** The hub is replaced by one with this log, to which others have added so much since. */
const restored = async (backup: typeof log, since: number) => { await socket.gone(); log = backup; others(since); await wait(1100); await greets(); };

beforeEach(async () => {
  newPage();
  [log, takes] = [[], 10];
  hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: null }));
  hub.set('/api/sessions/l/events', async () => { const events = log.filter((e) => e.sessionId === 'l').slice(-400); await new Promise((r) => { setTimeout(r, takes); }); return { events }; });
  socket = hubSocket();
});
afterEach(async () => { await p.close(); wsManager.stop(); });
const opens = async (props: { alone?: boolean } = {}) => { wsManager.start(); await greets(); p = await draw(createElement(LysicaView, props)); await wait(50); };

test('what she said that is not in that log goes, also where the hub then has nothing of hers to answer with', async () => {
  others(5);
  const backup = [...log];
  await opens();
  for (const text of ['alpha', 'bravo', 'charlie']) await reply(text);
  await socket.says({ t: 'event', event: others(400) }); // by its number the greeting shows that the log went back
  await restored(backup, 250);
  await wait(50);
  assert.deepEqual(said(), []);
  await reply('delta');
  assert.deepEqual(said(), ['delta']);
});

test('and what is in it stays, though not among the newest the hub greets with', async () => {
  note('l', 'hook.Stop', { lastMessage: 'alpha' });
  others(5);
  const backup = [...log];
  await opens();
  await reply('bravo');
  await socket.says({ t: 'event', event: others(400) }); // by its number the greeting shows that the log went back
  await restored(backup, 250);
  await wait(50);
  assert.deepEqual(said(), ['alpha']);
});

test('an answer of hers is said aloud once, also when only her conversation, slower than that answer, tells the page that the log went back', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  note('l', 'hook.Stop', { lastMessage: 'alpha' });
  others(5);
  const backup = [...log];
  await opens();
  await reply('bravo');
  takes = 300;
  await restored(backup, 250);
  await reply('delta');
  await wait(400);
  await reply('echo');
  assert.deepEqual([said(), aloud.mock.calls.map((c) => String(c.arguments[0]))], [['alpha', 'delta', 'echo'], ['bravo', 'delta', 'echo']]);
  aloud.mock.restore();
});

test('what was read, closed or passed by under its numbers says nothing of that log: a reply nobody asked for is marked over her line there too', async () => {
  for (const how of ['the mark is closed', 'the owner is at it in the open conversation'] as const) {
    if (how !== 'the mark is closed') { await p.close(); wsManager.stop(); newPage(); [log, takes] = [[], 10]; socket = hubSocket(); }
    const first = note('l', 'hook.Stop', { lastMessage: 'alpha' });
    hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: first.id, at: first.at, text: 'alpha' } }));
    hub.set('/api/sessions/l/events', () => ({ events: log.filter((e) => e.sessionId === 'l') }));
    others(4);
    const backup = [...log], asksHer = async () => { await socket.says({ t: 'event', event: note('l', 'hook.UserPromptSubmit', { prompt: OUTSIDE, sentBy: 'system' }) }); };
    others(400);
    await opens({ alone: how === 'the mark is closed' });
    await asksHer();
    await reply('bravo');
    const bravo = log.length;
    if (how === 'the mark is closed') await press(p, 'lys-unread-close'); else await happens('keydown', { key: 'a' });
    await p.show(createElement(LysicaView, { alone: true }));
    assert.equal(p.text('lys-unread'), null, how);
    await socket.says({ t: 'event', event: others(10) });
    await restored(backup, 400);
    await wait(50);
    await asksHer();
    await reply('charlie');
    assert.deepEqual([log.length, p.text('lys-unread')], [bravo, 'New from Lysica'], how);
  }
});

test('and her words over the line that are not in that log stand there no more', async () => {
  others(5);
  const backup = [...log];
  others(400);
  hub.set('/api/sessions/l/events', () => ({ events: log.filter((e) => e.sessionId === 'l') }));
  await opens({ alone: true });
  await socket.says({ t: 'event', event: note('l', 'hook.UserPromptSubmit', { prompt: 'is it green?', sentBy: 'human' }) });
  await reply('bravo');
  assert.equal(p.text('lys-said'), 'bravo');
  await restored(backup, 250);
  await wait(50);
  assert.equal(p.text('lys-said'), null);
});
