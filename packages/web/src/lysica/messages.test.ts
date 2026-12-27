// The owner's messages to her on their way: in her conversation each is its own, one that was refused is said once, and one that a question of hers
// overtook was taken. What her conversation does otherwise: pane.test.ts. What became of a message whose reply was lost: lost.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, microphone, newPage, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';

const { opens, says } = hubSocket();
microphone();

const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
const fleet = (events: object[] = []) => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events, suggestions: [], hub: null });
/** Her newest answer, as the hub's database has it. */
const remembers = (id: number, text: string) => hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id, at: '', text } }));
const open = async () => { wsManager.start(); await opens(null); await fleet(); return draw(createElement(LysicaView)); };
beforeEach(() => { wsManager.stop(); newPage(); });

test('her conversation keeps each message of the owner\'s as its own: one failed takes back only itself, none is taken by a prompt from before it, and one she read inside a note of Fleet\'s says so, «Send as yours» sending it again', async () => {
  remembers(10, 'All green.');
  let history = (_: unknown) => undefined as void;
  hub.set('/api/sessions/l/events', () => new Promise((r) => { history = r; })); // her history is on its way
  let posts = 0;
  hub.set('/api/sessions/l/prompt', () => { if (++posts === 2) throw new Error('she is restarting'); return { accepted: true }; });
  await (await open()).close();
  await fleet([{ id: 9, at: '2026-01-01T00:00:00Z', kind: 'session.state', sessionId: 'w', data: {} }]); // the hub's newest event, a worker's
  const p = await draw(createElement(LysicaView));
  const send = async (text: string) => { await p.fire('lys-input', 'onChange', { target: { value: text } }); await p.tap('lys-send'); await wait(50); };
  const sending = () => (p.text('lys-thread') ?? '').split('sending…').length - 1;
  const told = () => calls.filter((c) => c.path.endsWith('/prompt')).map((c) => c.body.words);
  await wait(50);
  await send('yes');
  await send('yes');
  assert.deepEqual([told(), sending()], [['yes', 'yes'], 1], 'the second failed: the first still waits');
  // Her history comes: a «yes» of hers from before this one was sent.
  history({ events: [{ id: 4, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: 'yes', sentBy: 'human' } }] });
  await wait(50);
  assert.equal(sending(), 1, 'a prompt from before it was sent is not it');
  await says({ t: 'event', event: { id: 12, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: '[Fleet] Your card ended.\nyes', sentBy: 'system' } } });
  assert.deepEqual([sending(), p.text('lys-read-as-fleets') !== null], [0, true], 'read inside a note of Fleet\'s, and said so');
  await wait(1000);
  await p.tap('lys-send-as-yours');
  await wait(50);
  assert.deepEqual([told(), sending(), p.text('lys-read-as-fleets')], [['yes', 'yes', 'yes'], 1, null], 'sent again, in its place');
  await p.close();
});

test('a message refused with nothing typed is said once in her conversation that sent it, in its toast; another page, or this one opened anew, says it in her conversation', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  const why = 'another prompt of Fleet\'s is already under way into it, and one typed now would go in with it as one: send it again once that one is in';
  hub.set('/api/sessions/l/prompt', () => { throw Object.assign(new Error(why), { body: { refusedEvent: 12 } }); }); // the hub names its record of it
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  await wait(50);
  await p.fire('lys-input', 'onChange', { target: { value: 'and the docs' } });
  await p.tap('lys-send');
  await wait(50);
  // The hub's record of it, which reaches every page, this one too.
  await says({ t: 'event', event: { id: 12, at: '2026-01-01T00:00:00Z', kind: 'audit.prompt', sessionId: 'l', actor: 'human', data: { text: 'and the docs', refused: why, waitedMs: 40 } } });
  assert.equal(ui.get().toasts.filter((x) => x.title === 'Your message was not sent' && x.body === why).length, 1, 'said in its toast, with why under it');
  assert.doesNotMatch(p.text('lys-thread') ?? '', /was not sent/, 'and not again in her conversation');
  // Refused again by the hub before it wrote any record (the answer names none); the same words refused from the phone, written down, still show.
  hub.set('/api/sessions/l/prompt', () => { throw new Error(why); });
  await p.fire('lys-input', 'onChange', { target: { value: 'and the docs' } });
  await p.tap('lys-send');
  await wait(50);
  await says({ t: 'event', event: { id: 13, at: '2026-01-01T00:00:01Z', kind: 'audit.prompt', sessionId: 'l', actor: 'human', data: { text: 'and the docs', refused: why, waitedMs: 40 } } });
  assert.equal(calls.filter((c) => c.path === '/api/sessions/l/prompt').length, 2, 'sent, and refused');
  assert.equal(p.text('lys-thread')?.match(/was not sent/g)?.length, 1, 'the phone\'s, which this page did not say');
  await p.close();
  const q = await draw(createElement(LysicaView));
  await wait(50);
  assert.match(q.text('lys-thread') ?? '', /Your message «and the docs» was not sent: another prompt of Fleet's is already under way/);
  await q.close();
});

test('a message to her that a question of hers overtook is said to have been taken, and when she reads it', async () => {
  remembers(10, 'All green.');
  let answer = (_: object) => undefined as void;
  hub.set('/api/sessions/l/prompt', () => new Promise((r) => { answer = r; }));
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  const p = await open();
  await says({ t: 'session', session: { ...her, state: 'busy' } });
  for (const [state, said] of [['busy', 'She will read it when she is done'], ['awaiting-permission', 'She will read it once you have answered her']]) {
    await p.fire('lys-input', 'onChange', { target: { value: 'and the docs' } });
    await p.tap('lys-send');
    await says({ t: 'session', session: { ...her, state } });
    await act(async () => { answer({ accepted: false, queued: true }); });
    await wait(50);
    assert.equal(ui.get().toasts.at(-1)?.title, said);
  }
  await p.close();
});
