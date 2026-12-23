// The dock's mark for an answer nobody has seen: it holds however busy the fleet is, and goes once the answer was read. Also what her dock
// and her panel do as she is started again or asks, and the owner's messages on their way in her panel.
import { beforeEach, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { EVENTS_NOTE, NOTE_OPENING } from '@fleet/protocol/browser';
import { saved, ui, wsManager } from '../data/index.ts';
import { brought, calls, draw, hub, microphone, newPage, put, wait } from '../page.testkit.ts';
import { Dock } from './Dock.tsx';
import { LysicaFace } from './Face.tsx';
import { LysicaView } from './LysicaView.tsx';
import { recorder, speaker } from './talk.ts';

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

const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
const says = (msg: object) => act(async () => { socket.onmessage({ data: JSON.stringify(msg) }); });
const fleet = (events: object[] = []) => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events, suggestions: [], hub: null });
const stop = (id: number, lastMessage: string) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'hook.Stop', sessionId: 'l', data: { lastMessage } });
/** Her newest answer, as the hub's database has it. */
const remembers = (id: number, text: string) => hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id, at: '', text } }));
const open = async () => { wsManager.start(); await act(async () => { socket.onopen(); }); await fleet(); return draw(createElement(Dock, { lost: false })); };
beforeEach(() => { wsManager.stop(); recorder.cancel(); newPage(); });

test('an answer long out of the recent events is still marked, on a page just opened and on one that comes back', async () => {
  remembers(40, 'All green.');
  const p = await open();
  await wait(50);
  assert.notEqual(p.text('lys-unread'), null);
  assert.equal(p.props('lys-dock-open').title, 'All green.');
  await p.tap('lys-dock-open');
  await fleet();
  assert.deepEqual([p.text('lys-unread'), saved('lysica.seen', 0)], [null, 40]);
  // The phone slept through her next answer, and through all that happened since.
  remembers(60, 'Merged.');
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(1100);
  await act(async () => { socket.onopen(); });
  await fleet();
  await wait(50);
  assert.notEqual(p.text('lys-unread'), null);
  await p.close();
});

test('an answer read over the dock and answered is seen, and stays known once the page has dropped its event', async () => {
  remembers(40, 'All green.');
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  const p = await open();
  remembers(50, 'Two workers.');
  await says({ t: 'event', event: stop(50, 'Two **workers**.') });
  assert.deepEqual([p.text('lys-dock-last'), p.text('lys-unread')], ['Two workers.', null]);
  await fleet();
  await wait(50);
  assert.deepEqual([p.props('lys-dock-open').title, p.text('lys-unread')], ['Two workers.', null]);
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  assert.deepEqual([calls.at(-1)?.body.text, p.text('lys-dock-last'), p.text('lys-unread'), saved('lysica.seen', 0)], ['go on', null, null, 50]);
  await p.close();
});

test('an answer that comes while the owner talks is shown and not read out', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  remembers(40, 'All green.');
  const p = await open();
  await wait(50);
  await says({ t: 'event', event: stop(50, 'One.') });
  assert.equal(aloud.mock.callCount(), 1);
  recorder.recording = true;
  await says({ t: 'event', event: stop(51, 'Two.') });
  assert.deepEqual([aloud.mock.callCount(), p.text('lys-dock-last')], [1, 'Two.']);
  recorder.recording = false;
  await p.close();
  aloud.mock.restore();
});

test('an answer that comes while the owner talks is not marked read by those words: it stays until words begun after it', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'and check the docs' }));
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  remembers(60, 'All green.');
  const p = await open();
  await wait(50);
  const before = saved('lysica.seen', 0);
  await p.tap('lys-mic');
  await wait(500);
  remembers(61, 'The build is broken: shall I roll back?');
  await says({ t: 'event', event: stop(61, 'The build is broken: shall I roll back?') });
  await wait(200);
  await p.tap('lys-mic');
  await wait(50);
  assert.deepEqual([calls.filter((c) => c.path.endsWith('/prompt')).map((c) => c.body.text), p.text('lys-dock-last'), saved('lysica.seen', 0)], [['and check the docs'], 'The build is broken: shall I roll back?', before]);
  await p.tap('lys-mic');
  await wait(200);
  await p.tap('lys-mic');
  await wait(50);
  assert.deepEqual([p.text('lys-dock-last'), saved('lysica.seen', 0)], [null, 61]);
  await p.close();
});

test('words she did not take mark nothing read: her answer comes back for the next try', async () => {
  let fate = (_: unknown) => undefined as void;
  hub.set('/api/sessions/l/prompt', () => new Promise((_, no) => { fate = () => no(new Error('she is restarting')); }));
  remembers(70, 'All green.');
  const p = await open();
  await wait(50);
  const before = saved('lysica.seen', 0);
  remembers(71, 'Merge it?');
  await says({ t: 'event', event: stop(71, 'Merge it?') });
  await wait(1000);
  await p.fire('lys-input', 'onChange', { target: { value: 'yes' } });
  await p.tap('lys-send');
  assert.equal(p.text('lys-dock-last'), null, 'the words stand there while they are on their way');
  fate(null);
  await wait(50);
  assert.deepEqual([p.text('lys-dock-last'), saved('lysica.seen', 0), p.props('lys-input').value], ['Merge it?', before, 'yes']);
  // Sent, and not taken up either.
  hub.set('/api/sessions/l/prompt', () => ({ accepted: false }));
  await p.tap('lys-send');
  assert.deepEqual([p.text('lys-dock-last'), saved('lysica.seen', 0), p.props('lys-input').value], ['Merge it?', before, 'yes']);
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  await p.tap('lys-send');
  assert.deepEqual([p.text('lys-dock-last'), saved('lysica.seen', 0)], [null, 71]);
  await p.close();
});

test('the hub is gone while the owner talks or writes to her: the microphone can still be shut, and the line stays until they leave it', async () => {
  remembers(90, 'All green.');
  const p = await open();
  const lost = (is: boolean) => p.show(createElement(Dock, { lost: is }));
  await wait(50);
  await p.tap('lys-mic');
  await lost(true);
  assert.deepEqual([recorder.recording, p.props('lys-mic')['aria-label'], p.props('lys-mic').disabled], [true, 'Stop and send', false]);
  recorder.cancel();
  await wait(50);
  assert.equal(p.text('lys-input'), null, 'nobody is in the line');
  await lost(false);
  await p.focus('lys-input');
  await p.fire('lys-input', 'onChange', { target: { value: 'and then' } });
  await lost(true);
  assert.deepEqual([p.props('lys-input').value, p.props('lys-input').disabled], ['and then', false]);
  await p.focus(null);
  await wait(400);
  assert.equal(p.text('lys-input'), null);
  await p.close();
});

for (const [where, view] of [['dock', Dock], ['panel', LysicaView]] as const) {
  test(`she is started again while the owner writes or speaks in her ${where}: neither the line nor the microphone goes, and what she was not there for comes back`, async () => {
    remembers(95, 'All green.');
    hub.set('/api/sessions/l/events', () => ({ events: [] }));
    await (await open()).close();
    const p = await draw(createElement(view as typeof Dock, { lost: false }));
    const computer = (online: boolean) => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online }], accounts: [], sessions: [her], events: [], suggestions: [], hub: null });
    const state = (s: string) => says({ t: 'session', session: { ...her, state: s } });
    const enter = () => p.fire('lys-input', 'onKeyDown', { key: 'Enter', preventDefault: () => undefined, nativeEvent: {} });
    const prompts = () => calls.filter((c) => c.path.endsWith('/prompt')).length;
    await wait(50);
    await p.focus('lys-input');
    await p.fire('lys-input', 'onChange', { target: { value: 'look at the shop' } });
    for (const [gone, back] of [[() => computer(false), () => computer(true)], [() => state('exited'), () => state('idle')]]) {
      await gone();
      assert.deepEqual([p.props('lys-input').value, p.props('lys-input').disabled], ['look at the shop', false]);
      await enter();
      await wait(50);
      assert.deepEqual([p.props('lys-input').value, prompts()], ['look at the shop', 0]);
      await back();
    }
    await p.focus(null);
    await p.tap('lys-mic');
    await state('exited');
    assert.deepEqual([recorder.recording, p.props('lys-mic')['aria-label']], [true, 'Stop and send']);
    recorder.cancel();
    await wait(400);
    assert.equal(p.text('lys-input'), null, 'with nobody in it there is no line to a Lysica who is away');
    await p.close();
  });
}

test('words sent while the page has no connection are back in the line at once, before anything the owner writes next', async () => {
  remembers(96, 'All green.');
  const p = await open();
  await wait(50);
  await p.focus('lys-input');
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await act(async () => { socket.onclose({ code: 1006 }); });
  await p.tap('lys-send');
  await wait(50);
  assert.deepEqual([p.props('lys-input').value, calls.filter((c) => c.path.endsWith('/prompt')).length], ['start the tests', 0]);
  await p.close();
});

test('H-9 AC-4: a decision card she asked shows her waiting for the owner on her face and her dock, and why the answer has not reached her yet', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  const dock = await open();
  const face = await draw(createElement(LysicaFace));
  const panel = await draw(createElement(LysicaView));
  const lines = () => [dock.text('lys-dock-status'), face.text('lys-face-status'), panel.text('lys-status')];
  const card = { id: 'c1', what: 'Release tonight?', why: 'It is ready.', options: [], recommend: 'now', undo: 'Roll back.', asker: { kind: 'session', name: 'Lysica', sessionId: 'l', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' };
  const idle = lines();
  assert.ok(!idle.some((l) => l?.startsWith('Asks you')), String(idle));
  await says({ t: 'cards', cards: [card] });
  assert.deepEqual([...lines(), dock.props('lys-dock').className, face.props('lys-face').className], [...Array(3).fill('Asks you: Release tonight?'), 'lys lys-dock tone-warn', 'lys-face tone-warn']);
  await says({ t: 'card', card: { ...card, state: 'answered', told: 'waiting', untold: 'words stand in its prompt box' } });
  assert.deepEqual(lines(), Array(3).fill('Your answer waits: words stand in its prompt box'));
  await says({ t: 'card', card: { ...card, state: 'answered', told: 'told' } });
  assert.deepEqual(lines(), idle, 'heard: she is as she was');
  for (const p of [dock, face, panel]) await p.close();
});

test('H-9: what she asks on a decision card is answered on her own page, which covers the tray: first there, whatever else she asks and whichever part of it is open', async () => {
  remembers(80, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  hub.set('/api/lysica/media', () => ({ items: [] }));
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  const card = (id: string, sessionId: string, what: string) => ({ id, what, why: 'It is ready.', options: [{ id: 'now', label: 'Release it', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }], recommend: 'now', undo: 'Roll back.', asker: { kind: 'session', name: 'Lysica', sessionId, nodeId: 'n' }, by: 'supervisor', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' });
  assert.equal(p.text('asked-here'), null, 'nothing is asked: nothing stands there');
  // It moves the conversation down on a phone, and the line the owner is writing in stays in sight.
  await p.focus('lys-input');
  await says({ t: 'cards', cards: [card('w1', 'w', 'A worker\'s own')] });
  assert.deepEqual([p.text('asked-here'), brought.length], [null, 0]);
  await says({ t: 'cards', cards: [card('w1', 'w', 'A worker\'s own'), card('c1', 'l', 'Release tonight?')] });
  assert.equal(brought.length, 1);
  await says({ t: 'card', card: card('w2', 'w', 'Another of the worker') });
  assert.equal(brought.length, 1, 'a card of another session moves nothing here: who went up to read hers stays there');
  await p.focus(null);
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
  assert.match(p.text('asked-here') ?? '', /^\s*Lysica\s*Release tonight\?It is ready\.Undo: Roll back\.\s*Release it Recommended\s*Costs: a minute\s*WaitCosts: nothing$/);
  assert.equal(p.text('need-open'), null, 'her page is already open');
  const all = p.text('lysica-view')!;
  assert.ok(all.indexOf('Release tonight?It is ready.') < all.indexOf('folder check for her base camp'), all);
  await p.tap('lys-tab-studio');
  await p.tap('card-option-later');
  const answers = () => calls.filter((c) => c.path.startsWith('/api/cards/')).map((c) => [c.path, c.body]);
  assert.deepEqual(answers(), [], 'a tap the moment it appeared is no tap (UX.md rule 2)');
  await wait(500);
  await p.tap('card-option-later');
  assert.deepEqual(answers(), [['/api/cards/c1/answer', { option: 'later' }]]);
  await says({ t: 'card', card: { ...card('c1', 'l', 'Release tonight?'), state: 'answered' } });
  await wait(1000);
  assert.equal(p.text('asked-here'), null);
  // One Fleet itself made, of her work that a restart cut twice (ADR-035): hers as any other.
  await says({ t: 'card', card: { ...card('c2', 'l', 'Lysica was cut twice. Should it go on?'), by: 'system' } });
  assert.match(p.text('asked-here') ?? '', /Should it go on\?.*Release it Recommended/);
  assert.equal(brought.length, 1, 'nobody writes');
  await p.tap('lys-tab-chat');
  await p.focus('lys-input');
  await says({ t: 'card', card: card('c3', 'l', 'And after that?') });
  assert.equal(brought.length, 2);
  await says({ t: 'card', card: { ...card('c3', 'l', 'And after that?'), state: 'answered' } });
  await says({ t: 'card', card: { ...card('c4', 'l', 'Answered elsewhere?'), state: 'answered', told: 'waiting' } });
  assert.equal(brought.length, 2, 'one that is answered pulls nobody away from the next');
  await wait(500);
  await act(async () => socket.onclose({ code: 1006 }));
  await wait(3000);
  assert.equal(p.props('card-option-now').disabled, true, 'with the hub away an answer would not arrive');
  await p.close();
});

for (const [where, view, button] of [['dock', Dock, 'lys-dock-trust'], ['panel', LysicaView, 'lys-trust']] as const) {
  test(`she comes to ask for her base camp: «Let her in» of her ${where} takes no tap until it stood there a moment`, async () => {
    remembers(80, 'All green.');
    hub.set('/api/sessions/l/events', () => ({ events: [] }));
    await (await open()).close();
    const p = await draw(createElement(view as typeof Dock, { lost: false }));
    await wait(1000);
    await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
    const trusted = () => calls.filter((c) => c.path.endsWith('/trust')).length;
    await wait(100);
    await p.tap(button);
    assert.equal(trusted(), 0);
    await wait(400);
    hub.set('/api/sessions/l/trust', () => { throw new Error('desk is away'); });
    await p.tap(button);
    assert.equal(trusted(), 1);
    assert.deepEqual(ui.get().toasts.filter((x) => x.body === 'desk is away').map((x) => x.title), ['Your answer did not go through'], 'in the words of every answer');
    for (const t of ui.get().toasts) ui.dismiss(t.id);
    hub.delete('/api/sessions/l/trust');
    // F32: one that was refused can be given again at once; her computer refuses a second yes for some seconds, so none is sent.
    for (let at = 0; at < 6900; at += 100) { await p.tap(button); await wait(100); }
    assert.equal(trusted(), 2);
    // F13: another folder than her camp, as a /cd in her terminal asks about: that button would say yes to the wrong one.
    await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', otherFolder: true, cwd: '/w/base' } });
    await wait(100);
    assert.equal(p.text(button), null);
    if (view === LysicaView) {
      const gate = async (at: object) => { await says({ t: 'session', session: { ...her, state: 'gate', ...at } }); return p.text('lys-gate'); };
      assert.deepEqual([await gate({ gate: 'other' }), await gate({ gate: 'login' }), await gate({ gate: 'trust', otherFolder: true })],
        ['', ' (asks to log in)', ' (asks about another folder)'].map((what) => `She needs you in her terminal${what}.Open her terminal`), 'what it asks, where that says more');
    }
    await p.close();
  });
}

test('her panel keeps each message of the owner\'s as its own: one failed takes back only itself, none is taken by a prompt from before it, and one she read inside a note of Fleet\'s says so, «Send as yours» sending it again', async () => {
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
  const told = () => calls.filter((c) => c.path.endsWith('/prompt')).map((c) => c.body.text);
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

test('a message refused with nothing typed is said once on her panel that sent it, in its toast; another page, or this one opened anew, says it in her conversation', async () => {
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

test('E-12: her answer to Fleet\'s note about outside events is not read out nor laid over the canvas, and takes nothing from what the owner asked: it is in her conversation, marked unread', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  const note = `${EVENTS_NOTE.begins}\n1 outside event waits, up to event 7: 1 from webhook.ci.\n${EVENTS_NOTE.ends}`;
  const took = (id: number, prompt: string, sentBy: string) => says({ t: 'event', event: { id, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt, sentBy } } });
  hub.set('/api/sessions/l/prompt', () => ({ queued: true, accepted: false }));
  remembers(140, 'All green.');
  const p = await open();
  await wait(50);
  await says({ t: 'event', event: stop(150, 'Two workers.') });
  await took(151, note, 'system');
  await p.fire('lys-input', 'onChange', { target: { value: 'and the docs?' } });
  await p.tap('lys-send');
  await says({ t: 'event', event: stop(152, 'A build failed; I noted it.') });
  assert.deepEqual([aloud.mock.callCount(), p.text('lys-dock-last')], [1, null], 'what the owner asked still stands there, on its way');
  assert.notEqual(p.text('lys-unread'), null);
  assert.equal(p.props('lys-dock-open').title, 'A build failed; I noted it.');
  await took(153, 'and the docs?', 'human');
  await says({ t: 'event', event: stop(154, 'The docs are done.') });
  assert.deepEqual([aloud.mock.callCount(), p.text('lys-dock-last')], [2, 'The docs are done.']);
  // A note of Fleet's about anything else, one that took the owner's words in with it, and the same words from anybody else are answered aloud.
  let id = 160;
  for (const [prompt, by] of [[`${NOTE_OPENING}, not the owner: news.`, 'system'], [`${note}\nand the shop?`, 'system'], [note, 'human']] as const) {
    await took(id++, prompt, by);
    await says({ t: 'event', event: stop(id++, `Answer ${id}.`) });
    assert.equal(p.text('lys-dock-last'), `Answer ${id}.`);
  }
  assert.equal(aloud.mock.callCount(), 5);
  await p.close();
  // In her panel nothing is said either, and it stands in the conversation.
  hub.set('/api/sessions/l/events', () => ({ events: [stop(id - 1, 'The last answer.')] }));
  const q = await draw(createElement(LysicaView));
  await wait(50);
  await took(170, note, 'system');
  await says({ t: 'event', event: stop(171, 'Nothing waited any more.') });
  assert.equal(aloud.mock.callCount(), 5);
  assert.match(q.text('lys-thread') ?? '', /Nothing waited any more\./);
  await q.close();
  aloud.mock.restore();
});

/** For a test longer than the time between two blinks of hers: a reader who asked for less motion sees none. */
const still = (t: TestContext) => {
  const was = matchMedia;
  put('matchMedia', (q: string) => ({ ...was(q), matches: q.includes('reduced-motion') }));
  t.after(() => put('matchMedia', was));
};

test('the hub is out of reach: her panel says so as her dock does, and what needs the hub takes no tap', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  await wait(50);
  await fleet(); // the page's last word from the hub, once its clock has begun
  const off = () => ['lys-sleep', 'lys-drive', 'lys-input'].map((id) => !!p.props(id).disabled);
  assert.deepEqual([p.text('lys-status') === 'Out of reach', off()], [false, [false, false, false]]);
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(1000);
  assert.deepEqual(off(), [false, false, false], 'a release hands over in less');
  await wait(600);
  assert.deepEqual([p.text('lys-status'), off()], ['Out of reach', [true, true, true]]);
  await act(async () => { socket.onopen(); });
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
  await wait(1000);
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(1600);
  await p.tap('lys-trust');
  assert.equal(calls.filter((c) => c.path.endsWith('/trust')).length, 0);
  await p.close();
});

test('she cannot wake: her dock and her page offer «Try now» only when a try can help; asleep, «Wake her» is always there', async (t) => {
  still(t);
  const account = (status: string) => ({ id: 'a', nodeId: 'n', name: 'main', status });
  const none = (keeper: object, accounts: object[]) => { hub.set('/api/lysica', () => ({ session: null, gemini: true, retired: [], allReported: true, keeper: { enabled: true, lastError: null, nextTryAt: null, reason: 'no account on desk has headroom for her', state: 'waiting', ...keeper } })); return { t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts, sessions: [], events: [], suggestions: [], hub: null }; };
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  none({}, []);
  const dock = await open(), page = await draw(createElement(LysicaView));
  const shows = async (msg: object) => { await says(msg); await wait(4100); return [dock.text('lys-dock-wake')?.trim() ?? null, page.text('lys-wake-btn')?.trim() ?? null]; };
  assert.deepEqual(await shows(none({}, [account('depleted')])), [null, null]);
  assert.deepEqual([dock.text('lys-dock-status'), page.text('lys-status'), page.text('lys-keeper-reason')], ["Can't wake yet: no account on desk has headroom for her", "Can't wake yet", 'no account on desk has headroom for her']);
  assert.notEqual(page.text('lys-fresh-btn'), null, 'her conversation is still the owner\'s to give up');
  assert.deepEqual(await shows(none({}, [account('ready')])), ['Try now', 'Try now']);
  hub.set('/api/lysica', () => { throw new Error('desk did not answer'); });
  await dock.tap('lys-dock-wake');
  await wait(50);
  assert.deepEqual(ui.get().toasts.filter((x) => x.body === 'desk did not answer').map((x) => x.title), ['She could not be woken']);
  assert.deepEqual(await shows(none({ state: 'asleep', reason: null }, [account('depleted')])), ['Wake her', 'Wake her']);
  for (const p of [dock, page]) await p.close();
});

test('a message to her that a question of hers overtook is said to have been taken, and when she reads it', async () => {
  remembers(10, 'All green.');
  let answer = (_: object) => undefined as void;
  hub.set('/api/sessions/l/prompt', () => new Promise((r) => { answer = r; }));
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

test('words she read whose record died with the hub do not stand as «sending…» for ever', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  await wait(100);
  hub.set('/api/sessions/l/prompt', () => { throw new TypeError('Failed to fetch'); });
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await p.tap('lys-send');
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(2000);
  assert.equal(p.text('lys-pending'), 'start the testssending…');
  await act(async () => { socket.onopen(); });
  await fleet([stop(10, 'All green.'), stop(12, 'They run.')]);
  await says({ t: 'session', session: { ...her, lastPrompt: 'start the tests' } });
  await wait(1000);
  assert.deepEqual([p.text('lys-pending'), p.props('lys-input').value], [null, '']);
  await p.close();
});

test('her dock and her panel, opened anew, show what the page before them sent her for as long as it is not known whether she has it', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  await (await open()).close();
  localStorage.setItem('fleet.sending', JSON.stringify([{ id: '1', box: 'lysica', session: 'l', text: 'start the tests', after: 10, at: Date.now() }]));
  const dock = await draw(createElement(Dock, { lost: false })), panel = await draw(createElement(LysicaView));
  await wait(1000);
  assert.deepEqual([dock.text('lys-dock')?.includes('start the tests'), panel.text('lys-pending')], [true, 'start the testssending…']);
  await says({ t: 'event', event: { id: 12, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: 'start the tests' } } });
  await wait(500);
  assert.deepEqual([dock.text('lys-dock')?.includes('start the tests'), panel.text('lys-pending'), dock.props('lys-input').value], [false, null, '']);
  for (const p of [dock, panel]) await p.close();
});

for (const [where, view] of [['dock', Dock], ['panel', LysicaView]] as const) {
  test(`words to her whose reply was lost as the hub died are never said to be unsent once she read them, and are back in the line if she never got them (${where})`, async (t) => {
    still(t);
    remembers(10, 'All green.');
    const events = (...more: object[]) => hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.'), ...more] }));
    events();
    await (await open()).close();
    const p = await draw(createElement(view as typeof Dock, { lost: false }));
    await wait(100);
    const said = () => ui.get().toasts.map((x) => x.title).filter((x) => /sent|arrived/.test(x));
    for (const x of ui.get().toasts) ui.dismiss(x.id); // the same words said again would stand there once
    const before = said().length, value = () => p.props('lys-input').value;
    const asItDies = async (words: string) => {
      hub.set('/api/sessions/l/prompt', () => { throw new TypeError('Failed to fetch'); });
      await p.fire('lys-input', 'onChange', { target: { value: words } });
      await p.tap('lys-send');
      await act(async () => { socket.onclose({ code: 1006 }); });
      await wait(4000);
      assert.deepEqual([localStorage.getItem('fleet.draft.lysica'), said().length], [null, before], 'not known yet, so not said');
    };
    const back = async () => { await act(async () => { socket.onopen(); }); await fleet([stop(10, 'All green.')]); await wait(3500); };
    await asItDies('start the tests');
    events({ id: 11, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: 'start the tests' } });
    await back();
    assert.deepEqual([value(), said().length], ['', before]);
    await asItDies('and the docs');
    await back();
    assert.deepEqual([value(), said().slice(before)], ['and the docs', ['Nothing says your message arrived']]);
    await p.fire('lys-input', 'onChange', { target: { value: '' } });
    await p.close();
  });
}
