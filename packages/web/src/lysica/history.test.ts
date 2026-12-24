// What she said stays on her page while it is open: however much the rest of the fleet does, and when the hub was out of reach while she
// spoke. The fleet's own list is the newest events of every session, and begins anew with each connection (data/ws.ts).
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, wait, type Drawn } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { speaker } from './talk.ts';

let socket: Socket;
class Socket {
  static OPEN = 1;
  readyState = 1;
  onopen = () => undefined as void;
  onclose = (_: { code: number }) => undefined as void;
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { socket = this; }
  send() { /* nobody listens */ }
  close() { /* closed */ }
}
put('WebSocket', Socket);
microphone();
// These go on for longer than the time between two blinks of hers, which come by chance: a reader who asked for less motion sees none.
const media = matchMedia;
put('matchMedia', (q: string) => ({ ...media(q), matches: q.includes('reduced-motion') }));

const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
/** The hub's log, one row of numbers for every session: hers, and `w`, a worker's. */
let log: Array<{ id: number; at: string; kind: string; sessionId: string; data: object }>;
const note = (kind: string, sessionId: string, data: object = {}) => { const e = { id: log.length + 1, at: new Date().toISOString(), kind, sessionId, data }; log.push(e); return e; };
const says = (msg: object) => act(async () => { socket.onmessage({ data: JSON.stringify(msg) }); });
/** Each event reaches the page as it happens, or (`unheard`) is only in the log. */
const reply = async (text: string, unheard = false) => { const event = note('hook.Stop', 'l', { lastMessage: text }); if (!unheard) await says({ t: 'event', event }); };
const others = async (n: number, unheard = false) => { for (let k = 0; k < n; k++) { const event = note('hook.PreToolUse', 'w', { tool: 'Bash' }); if (!unheard) await says({ t: 'event', event }); } };
/** The hub greets with what it does: the newest 200 of all (hub fleet/hub.ts). */
const greet = () => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events: log.slice(-200), suggestions: [], hub: null });
const away = () => act(async () => { socket.onclose({ code: 1006 }); });
const back = async () => { await wait(1100); await act(async () => { socket.onopen(); }); await greet(); await wait(50); };
const answers = () => hub.set('/api/sessions/l/events', () => ({ events: log.filter((e) => e.sessionId === 'l').slice(-400) }));
const asked = () => calls.filter((c) => c.path === '/api/sessions/l/events').length;
let p: Drawn;
/** Her page with one answer from before it was opened, `alpha`. */
const open = async (): Promise<void> => {
  hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: null }));
  answers();
  note('hook.Stop', 'l', { lastMessage: 'alpha' });
  wsManager.start();
  await act(async () => { socket.onopen(); });
  await greet();
  p = await draw(createElement(LysicaView));
  await wait(50);
};
/** What she said, as it stands on her page, from the first to the last. */
const said = () => (p.text('lys-thread') ?? '').match(/alpha|bravo|charlie|delta|echo|foxtrot|x\d+x/g) ?? [];
/** They read further up, at her first answer. What it returns says how far that has moved in their view since. */
const reads = async () => {
  let top = 0;
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 900, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
  await p.lay('lys-thread', { scrollTop: top = 100 });
  const stood = p.down('lys-her') - top;
  return () => p.down('lys-her') - top - stood;
};
beforeEach(() => { wsManager.stop(); newPage(); log = []; });
afterEach(() => p.close());

test('what she said stays on her page however much the rest of the fleet does beside it, with no need to ask the hub again', async () => {
  await open();
  await reply('bravo');
  await others(520);
  await reply('charlie');
  assert.deepEqual([said(), asked()], [['alpha', 'bravo', 'charlie'], 1]);
});

test('the hub was out of reach while she spoke and the fleet went on: when it is back her page has what she said before and meanwhile, each once and in order', async () => {
  await open();
  await reply('bravo');
  const before = asked();
  await away();
  await reply('charlie', true);
  await others(210, true);
  await wait(900);
  assert.equal(asked(), before, 'not while it is away');
  await back();
  assert.equal(asked(), before + 1);
  await reply('delta');
  assert.deepEqual([said(), p.props('lys-thread')['data-history']], [['alpha', 'bravo', 'charlie', 'delta'], 'loaded']);
});

test('an answer missed while the hub was away is said to have come, for who reads further up, also when the hub greeted with something later of hers', async () => {
  await open();
  await reply('bravo');
  const moved = await reads();
  await away();
  await reply('charlie', true);
  await others(210, true);
  note('hook.PreToolUse', 'l', { tool: 'Read' });
  hub.set('/api/sessions/l/events', async () => { await new Promise((r) => { setTimeout(r, 30); }); return { events: log.filter((e) => e.sessionId === 'l') }; });
  await back();
  await wait(50);
  assert.deepEqual([said(), p.text('lys-new')?.trim(), moved()], [['alpha', 'bravo', 'charlie'], 'New', 0]);
});

test('the hub came back with an older log (a backup restored), whose numbers begin again lower: what the page had from before hides nothing she says now', async () => {
  await open();
  await others(20);
  const backup = [...log];
  await reply('bravo');
  await reply('charlie');
  await away();
  log = backup;
  await back();
  for (const text of ['delta', 'echo', 'foxtrot']) await reply(text);
  assert.deepEqual(said(), ['alpha', 'delta', 'echo', 'foxtrot']);
});

test('and where another session\'s events have those numbers: what she said that the hub no longer has is not on her page, nor is one of hers missing', async () => {
  await open();
  await others(20);
  const backup = [...log];
  for (const text of ['bravo', 'charlie']) await reply(text);
  await away();
  log = backup;
  await others(2, true);
  await reply('delta', true);
  await back();
  assert.deepEqual(said(), ['alpha', 'delta']);
});

test('a line of hers is drawn once, not at each event of another session nor each second; a time says its day once that is over', async (t) => {
  await open();
  for (const text of ['bravo', 'charlie']) await reply(text);
  const written = t.mock.method(Date.prototype, 'toLocaleTimeString');
  await others(20);
  await wait(3000);
  assert.equal(written.mock.callCount(), 0);
  await reply('delta');
  assert.ok(written.mock.callCount() > 0, 'which is where it would be seen');
  assert.doesNotMatch(p.text('lys-her') ?? '', /yesterday/);
  mock.timers.setTime(Date.now() + 86_400_000);
  await wait(1000);
  assert.match(p.text('lys-her') ?? '', /yesterday/);
});

test('a message of the owner\'s that she took while the hub was out of reach is no longer «sending…» once it is back', async () => {
  await open();
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  await wait(50);
  assert.match(p.text('lys-thread') ?? '', /sending…/);
  await away();
  note('hook.UserPromptSubmit', 'l', { prompt: 'go on', sentBy: 'human' });
  await others(210, true);
  await back();
  assert.doesNotMatch(p.text('lys-thread') ?? '', /sending…/);
  assert.match(p.text('lys-thread') ?? '', /go on/);
});

test('her voice, as the hub is back: an answer it greets with is said once, one from longer ago is only shown, and none is said again', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  const spoke = () => aloud.mock.calls.map((c) => String(c.arguments[0]));
  await open();
  await reply('bravo');
  await away();
  await reply('charlie', true);
  await back();
  assert.deepEqual(spoke(), ['bravo', 'charlie']);
  await away();
  await reply('delta', true);
  await others(210, true);
  await back();
  assert.deepEqual([spoke(), said()], [['bravo', 'charlie'], ['alpha', 'bravo', 'charlie', 'delta']]);
  await reply('echo');
  assert.deepEqual(spoke(), ['bravo', 'charlie', 'echo']);
  aloud.mock.restore();
});

test('what she said meanwhile does not come when the hub is back: her page says so, keeps what it had, and moves nobody; the next time it is back, or «Try again», brings it', async () => {
  await open();
  await reply('bravo');
  const moved = await reads();
  const shows = () => [said(), p.text('lys-history-retry'), moved()];
  const missed = async (text: string) => {
    hub.set('/api/sessions/l/events', () => { throw new Error('hub busy'); });
    await away();
    await reply(text, true);
    await others(210, true);
    await back();
  };
  await missed('charlie');
  assert.deepEqual(shows(), [['alpha', 'bravo'], 'Try again', 0]);
  answers();
  await away();
  await back();
  assert.deepEqual(shows(), [['alpha', 'bravo', 'charlie'], null, 0]);
  await missed('delta');
  assert.deepEqual(shows(), [['alpha', 'bravo', 'charlie'], 'Try again', 0]);
  answers();
  await p.tap('lys-history-retry');
  await wait(50);
  assert.deepEqual(shows().slice(0, 2), [['alpha', 'bravo', 'charlie', 'delta'], null]);
});

test('she did more meanwhile than her page asks for: it is as one just opened, with no gap that nobody is told of', async () => {
  await open();
  await reply('bravo');
  await away();
  for (let k = 0; k < 450; k++) await reply(`x${k}x`, true);
  await back();
  await reply('charlie');
  assert.deepEqual([said().length, said()[0], said().at(-1)], [401, 'x50x', 'charlie']);
});
