// What she said stays on her page while it is open: however much the rest of the fleet does, and when the hub was out of reach while she
// spoke. The fleet's own list is the newest events of every session, and begins anew with each connection (data/ws.ts). With it the owner's messages
// that were on their way as the hub went, and what goes by an event's number once the hub is back with an older log (a backup restored).
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { NOTE_OPENING } from '@fleet/protocol/browser';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, refusal, takesPrompts, wait, type Drawn } from '../page.testkit.ts';
import { Dock } from './Dock.tsx';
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
const tells = (event: object) => says({ t: 'event', event });
const note = (kind: string, sessionId: string, data: object = {}) => { const e = { id: log.length + 1, at: new Date().toISOString(), kind, sessionId, data }; log.push(e); return e; };
const says = (msg: object) => act(async () => { socket.onmessage({ data: JSON.stringify(msg) }); });
/** Each event reaches the page as it happens, or (`unheard`) is only in the log. */
const reply = async (text: string, unheard = false) => { const event = note('hook.Stop', 'l', { lastMessage: text }); if (!unheard) await says({ t: 'event', event }); };
const others = async (n: number, unheard = false) => { for (let k = 0; k < n; k++) { const event = note('hook.PreToolUse', 'w', { tool: 'Bash' }); if (!unheard) await says({ t: 'event', event }); } };
/** The hub greets with what it does: the newest 200 of all (hub fleet/hub.ts). */
const greet = () => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events: log.slice(-200), suggestions: [], hub: null });
const away = () => act(async () => { socket.onclose({ code: 1006 }); });
const back = async () => { await wait(1100); await act(async () => { socket.onopen(); }); await greet(); await wait(50); };
/** Asked once it is connected, it has greeted before this comes. */
const answers = () => hub.set('/api/sessions/l/events', async () => { await new Promise((r) => { setTimeout(r, 10); }); return { events: log.filter((e) => e.sessionId === 'l').slice(-400) }; });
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
const type = async (value: string) => { await p.fire('lys-input', 'onChange', { target: { value } }); await p.tap('lys-send'); };
/** She takes the owner's words. */
const takes = (prompt: string, sentBy = 'human') => note('hook.UserPromptSubmit', 'l', { prompt, sentBy });
/** All that stands on her page: hers, the owner's «go on», and what is said of a message. */
const stands = () => (p.text('lys-thread') ?? '').match(/alpha|bravo|charlie|delta|echo|go on|sending…|not sent/g) ?? [];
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

test('her voice goes on after such an older log, on her page and in her dock, where the owner\'s words go as she answers and a new answer has its mark', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  const spoke = () => { const all = aloud.mock.calls.map((c) => String(c.arguments[0])); aloud.mock.resetCalls(); return all; };
  const restored = async () => {
    await others(20);
    const backup = [...log];
    for (const text of ['bravo', 'charlie']) await reply(text);
    assert.deepEqual(spoke(), ['bravo', 'charlie']);
    await away();
    log = backup;
    await back();
  };
  await open();
  await restored();
  for (const text of ['delta', 'echo']) await reply(text);
  assert.deepEqual(spoke(), ['delta', 'echo']);
  await p.close();
  hub.set('/api/lysica', () => { const e = log.findLast((x) => x.kind === 'hook.Stop')!; return { session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: e.id, at: e.at, text: (e.data as { lastMessage: string }).lastMessage } }; });
  p = await draw(createElement(Dock, { lost: false }));
  await wait(50);
  await restored();
  takesPrompts('l');
  await type('go on');
  await wait(50);
  assert.match(p.text('lys-dock') ?? '', /go on/);
  await tells(takes('go on'));
  await reply('delta');
  await wait(50);
  assert.deepEqual([spoke(), p.text('lys-dock-last'), /go on/.test(p.text('lys-dock') ?? ''), p.text('lys-unread')], [['delta'], 'delta', false, null]);
  await p.close();
  await reply('echo', true);
  p = await draw(createElement(Dock, { lost: false }));
  await wait(50);
  assert.equal(p.props('lys-dock-open').title, 'echo');
  assert.notEqual(p.text('lys-unread'), null);
  aloud.mock.restore();
});

test('a message that waits for her turn over such an older log does not stand as «sending…» once she took it, though the numbers began again lower', async () => {
  for (const hers of [true, false]) {
    await open();
    await others(20);
    const backup = [...log];
    if (hers) await reply('bravo'); // else only what others did tells that the log went back
    await others(5);
    takesPrompts('l').says = () => ({ accepted: false, queued: true });
    await type('go on');
    await wait(50);
    await away();
    log = backup;
    await back();
    assert.deepEqual(stands(), ['alpha', 'go on', 'sending…']);
    await tells(takes('go on'));
    await reply('delta');
    assert.deepEqual(stands(), ['alpha', 'go on', 'delta'], `she had said more: ${hers}`);
    await p.close();
    wsManager.stop();
    newPage();
    log = [];
  }
  await open();
});

test('a refusal that a toast said before such an older log hides no other one that has its number now', async () => {
  await open();
  await others(20);
  const backup = [...log], why = 'It asks for a permission';
  const refused = () => Object.assign(note('audit.prompt', 'l', { text: 'go on', refused: why }), { actor: 'human' });
  let number = 0;
  hub.set('/api/sessions/l/prompt', ({ mark }) => { number = refused().id; throw refusal(why, 409, { mark, refusedEvent: number }); });
  await type('go on');
  await tells(log.at(-1)!);
  await wait(50);
  assert.deepEqual(stands(), ['alpha']);
  await away();
  log = backup;
  await back();
  const other = refused();
  await tells(other);
  assert.deepEqual([other.id, stands()], [number, ['alpha', 'go on', 'not sent']]);
});

test('a message whose answer was lost stands once, in its place among what she said meanwhile, before the hub was asked again and after; over an older log too', async () => {
  for (const older of [false, true]) {
    await open();
    await others(20);
    const backup = [...log], at = takesPrompts('l');
    await reply('bravo');
    at.lost = 'back';
    await type('go on');
    await away();
    if (older) log = backup;
    await reply('charlie', true);
    takes('go on');
    await reply('delta', true);
    await others(210, true);
    await back();
    const once = [...(older ? ['alpha'] : ['alpha', 'bravo']), 'charlie', 'go on', 'delta'];
    assert.deepEqual(stands(), once);
    at.lost = null;
    await wait(10_000);
    assert.deepEqual([stands(), at.asked.length > 1], [once, true]);
    await p.close();
    wsManager.stop();
    newPage();
    log = [];
  }
  await open();
});

test('one she read, of which the older log knows nothing: it is looked for again, and once her computer said that it went in nothing more is said of it', async () => {
  await open();
  await others(20);
  const backup = [...log], at = takesPrompts('l');
  at.lost = 'back';
  await type('go on');
  await tells(takes('go on'));
  await reply('bravo');
  assert.deepEqual(stands(), ['alpha', 'go on', 'bravo']);
  await away();
  log = backup;
  await back();
  assert.deepEqual(stands(), ['alpha', 'go on', 'sending…']);
  at.lost = null;
  await wait(10_000);
  assert.deepEqual([stands(), at.typed, p.text('lys-back'), p.props('lys-input').value], [['alpha'], ['go on'], null, '']);
});

test('the older log has nothing of hers at all (a backup from before she was started): none of what she said then is left, and what she says now is shown and said, each once', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  for (let k = 0; k < 5; k++) note('hook.PreToolUse', 'w', { tool: 'Bash' });
  const backup = [...log];
  await open();
  for (const text of ['bravo', 'charlie']) await reply(text);
  aloud.mock.resetCalls();
  await away();
  log = backup;
  await back();
  assert.deepEqual([said(), p.props('lys-thread')['data-history']], [[], 'loaded']);
  for (const text of ['delta', 'echo', 'foxtrot']) await reply(text);
  assert.deepEqual([said(), aloud.mock.calls.map((c) => String(c.arguments[0]))], [['delta', 'echo', 'foxtrot'], ['delta', 'echo', 'foxtrot']]);
  aloud.mock.restore();
});

test('what she says after such an older log, before the hub has answered with her conversation and under a number of before, stays on her page as anything else does', async () => {
  await open();
  await others(210); // so that nothing else of hers is among the newest of the whole fleet
  const backup = [...log];
  for (const text of ['bravo', 'charlie']) await reply(text);
  await away();
  log = backup;
  const then = { events: log.filter((e) => e.sessionId === 'l') };
  hub.set('/api/sessions/l/events', async () => { await new Promise((r) => { setTimeout(r, 200); }); return then; });
  await back();
  await reply('delta');
  await wait(300);
  await others(520);
  assert.deepEqual(said(), ['alpha', 'delta']);
});

test('the same words, read before such an older log, or since, and sent again: they wait for her as she is, not for a line that was there', async () => {
  await open();
  await others(20);
  const backup = [...log], at = takesPrompts('l');
  await type('go on');
  await tells(takes('go on'));
  await reply('bravo');
  at.says = () => ({ accepted: false, queued: true });
  await type('go on');
  await wait(50);
  await away();
  log = backup;
  await back();
  assert.deepEqual(stands(), ['alpha', 'go on', 'sending…']);
  await tells(takes('go on'));
  assert.deepEqual(stands(), ['alpha', 'go on']);
  await type('go on');
  await reply('delta');
  assert.deepEqual(stands(), ['alpha', 'go on', 'delta', 'go on', 'sending…']);
});

test('such an older log that so much was added to since that the hub greets with nothing the page can tell it by: her conversation tells it, and what she took then waits no more', async () => {
  await open();
  await others(20);
  const backup = [...log];
  for (const text of ['bravo', 'charlie']) await reply(text);
  takesPrompts('l').says = () => ({ accepted: false, queued: true });
  await type('go on');
  await wait(50);
  await away();
  log = backup;
  takes('go on');
  await reply('delta', true);
  await others(210, true);
  await back();
  assert.deepEqual(stands(), ['alpha', 'go on', 'delta']);
});

test('sent from her dock and its answer lost: one from before such an older log stands once as she took it, one from after it waits, though she read the same words since', async () => {
  const at = takesPrompts('l');
  const dock = async () => { await p.close(); p = await draw(createElement(Dock, { lost: false })); await wait(50); };
  const panel = async () => { await p.close(); p = await draw(createElement(LysicaView)); await wait(50); };
  await open();
  await others(20);
  const backup = [...log];
  await reply('bravo');
  await dock();
  at.lost = 'back';
  await type('go on');
  await away();
  log = backup;
  takes('go on');
  await reply('delta', true);
  await back();
  await panel();
  assert.deepEqual(stands(), ['alpha', 'go on', 'delta']);
  at.lost = null;
  await wait(10_000);
  await dock();
  at.lost = 'back';
  await type('go on');
  await panel();
  assert.deepEqual(stands(), ['alpha', 'go on', 'delta', 'go on', 'sending…']);
  at.lost = null;
  await wait(10_000);
});

test('nor does one that was sent from elsewhere, her dock or a page before this one, stand twice; and one she read inside a note of Fleet\'s keeps «Send as yours» as the hub says that it went in', async () => {
  const at = takesPrompts('l');
  at.lost = 'back';
  await open();
  await type('go on');
  await away();
  await p.close();
  takes('go on');
  await reply('bravo', true);
  p = await draw(createElement(LysicaView));
  await back();
  assert.deepEqual(stands(), ['alpha', 'go on', 'bravo']);
  at.lost = null;
  await wait(10_000);
  assert.deepEqual(stands(), ['alpha', 'go on', 'bravo']);
  at.lost = 'back';
  await type('go on');
  await away();
  takes(`${NOTE_OPENING} Your card ended.\ngo on`, 'system');
  await others(210, true);
  await back();
  assert.equal(p.text('lys-send-as-yours'), 'Send as yours');
  at.lost = null;
  await wait(10_000);
  assert.equal(p.text('lys-send-as-yours'), 'Send as yours');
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
