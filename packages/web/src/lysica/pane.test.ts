// Her conversation beside the canvas (LysicaView), as she is started again, asks, cannot wake, or the hub is gone: what the owner says or
// writes to her meanwhile is never lost, and what needs the hub takes no tap. The owner's messages to her: messages.test.ts, and
// lost.test.ts for one whose reply was lost; her answer over her line where that stands alone: said.test.ts.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { EVENTS_NOTE, NOTE_OPENING } from '@fleet/protocol/browser';
import { ui } from '../data/index.ts';
import { navigate } from '../kit/index.ts';
import { brought, calls, draw, happens, hub, wait } from '../page.testkit.ts';
import { LysicaFace } from './Face.tsx';
import { LysicaView } from './LysicaView.tsx';
import { fleet, fresh, her, open, remembers, says, socket, still, stop, takes } from './pane.testkit.ts';
import { recorder, speaker } from './talk.ts';

beforeEach(fresh);

test('an answer that comes while the owner talks is shown and not read out', async () => {
  const aloud = mock.method(speaker, 'say', async () => undefined);
  remembers(40, 'All green.');
  const p = await open();
  await wait(50);
  await says({ t: 'event', event: stop(50, 'One.') });
  assert.equal(aloud.mock.callCount(), 1);
  recorder.recording = true;
  await says({ t: 'event', event: stop(51, 'Two.') });
  assert.equal(aloud.mock.callCount(), 1);
  assert.match(p.text('lys-thread') ?? '', /One\..*Two\./);
  recorder.recording = false;
  await p.close();
  aloud.mock.restore();
});

test('the hub is gone while the owner talks or writes to her: the microphone can still be shut, and the line stays until they leave it', async (t) => {
  still(t);
  remembers(90, 'All green.');
  const p = await open();
  /** Out of reach is said once a release would have handed over; back, the hub greets. */
  const lost = async (is: boolean) => {
    if (is) { await act(async () => { socket.onclose({ code: 1006 }); }); await wait(1600); } else { await act(async () => { socket.onopen(); }); await fleet(); }
    assert.equal(p.text('lys-status') === 'Out of reach', is);
  };
  await wait(50);
  await fleet(); // the page's last word from the hub, once its clock has begun
  await p.tap('lys-mic');
  await lost(true);
  assert.deepEqual([recorder.recording, p.props('lys-mic')['aria-label'], p.props('lys-mic').disabled], [true, 'Stop and send', false]);
  recorder.cancel();
  await wait(50);
  assert.deepEqual([p.props('lys-input').disabled, p.props('lys-mic').disabled], [true, true], 'nobody is in the line: it takes nothing');
  await lost(false);
  await p.focus('lys-input');
  await p.fire('lys-input', 'onChange', { target: { value: 'and then' } });
  await lost(true);
  assert.deepEqual([p.props('lys-input').value, p.props('lys-input').disabled], ['and then', false]);
  await p.focus(null);
  await wait(400);
  assert.deepEqual([p.props('lys-input').value, p.props('lys-input').disabled], ['and then', true], 'left, it is off, and what was written stays in sight');
  await lost(false);
  await p.fire('lys-input', 'onChange', { target: { value: '' } });
  await p.close();
});

test('she is started again while the owner writes or speaks to her: neither the line nor the microphone goes, and what she was not there for comes back', async () => {
  remembers(95, 'All green.');
  const p = await open();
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

test('words sent while the page has no connection are back in the line at once, before anything the owner writes next', async () => {
  remembers(96, 'All green.');
  const p = await open();
  await wait(50);
  await p.focus('lys-input');
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await act(async () => { socket.onclose({ code: 1006 }); });
  await p.tap('lys-send');
  await wait(50);
  assert.deepEqual([p.props('lys-input').value, calls.filter((c) => c.path.endsWith('/prompt')).length, p.text('lys-pending')], ['start the tests', 0, null]);
  await p.fire('lys-input', 'onChange', { target: { value: '' } });
  await p.close();
});

test('H-9 AC-4: a decision card she asked shows her waiting for the owner on her face and in her conversation, and why the answer has not reached her yet', async () => {
  remembers(10, 'All green.');
  const pane = await open();
  const face = await draw(createElement(LysicaFace));
  const lines = () => [face.text('lys-face-status'), pane.text('lys-status')];
  const card = { id: 'c1', what: 'Release tonight?', why: 'It is ready.', options: [], recommend: 'now', undo: 'Roll back.', asker: { kind: 'session', name: 'Lysica', sessionId: 'l', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' };
  const idle = lines();
  assert.ok(!idle.some((l) => l?.startsWith('Asks you')), String(idle));
  await says({ t: 'cards', cards: [card] });
  assert.deepEqual([...lines(), pane.props('lys-status').className, face.props('lys-face').className], [...Array(2).fill('Asks you: Release tonight?'), 'lys-status tone-warn', 'lys-face tone-warn']);
  await says({ t: 'card', card: { ...card, state: 'answered', told: 'waiting', untold: 'words stand in its prompt box' } });
  assert.deepEqual(lines(), Array(2).fill('Your answer waits: words stand in its prompt box'));
  await says({ t: 'card', card: { ...card, state: 'answered', told: 'told' } });
  assert.deepEqual(lines(), idle, 'heard: she is as she was');
  for (const p of [face, pane]) await p.close();
});

test('H-9: what she asks on a decision card is answered in her conversation: first there, whatever else she asks and whichever part of it is open', async () => {
  remembers(80, 'All green.');
  hub.set('/api/lysica/media', () => ({ items: [] }));
  const p = await open();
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
  assert.equal(p.text('need-open'), null, 'her conversation is already there');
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
  assert.equal(brought.length, 1, 'behind the one on show it moves nothing in her conversation');
  await says({ t: 'card', card: { ...card('c3', 'l', 'And after that?'), state: 'answered' } });
  await says({ t: 'card', card: { ...card('c4', 'l', 'Answered elsewhere?'), state: 'answered', told: 'waiting' } });
  assert.equal(brought.length, 1, 'one that is answered pulls nobody away from the next');
  await wait(500);
  await act(async () => socket.onclose({ code: 1006 }));
  await wait(3000);
  assert.equal(p.props('card-option-now').disabled, true, 'with the hub away an answer would not arrive');
  await p.close();
});

test('she comes to ask for her base camp: «Let her in» takes no tap until it stood there a moment', async () => {
  remembers(80, 'All green.');
  const p = await open();
  await wait(1000);
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
  const trusted = () => calls.filter((c) => c.path.endsWith('/trust')).length;
  await wait(100);
  await p.tap('lys-trust');
  assert.equal(trusted(), 0);
  await wait(400);
  hub.set('/api/sessions/l/trust', () => { throw new Error('desk is away'); });
  await p.tap('lys-trust');
  assert.equal(trusted(), 1);
  assert.deepEqual(ui.get().toasts.filter((x) => x.body === 'desk is away').map((x) => x.title), ['Your answer did not go through'], 'in the words of every answer');
  for (const t of ui.get().toasts) ui.dismiss(t.id);
  hub.delete('/api/sessions/l/trust');
  // F32: one that was refused can be given again at once; her computer refuses a second yes for some seconds, so none is sent.
  for (let at = 0; at < 6900; at += 100) { await p.tap('lys-trust'); await wait(100); }
  assert.equal(trusted(), 2);
  const marks = calls.filter((c) => c.path.endsWith('/trust')).map((c) => c.body.mark);
  assert.deepEqual([marks.every((m) => typeof m === 'string'), new Set(marks).size], [true, 2], 'each yes has a mark of its own, by which it counts once however often the browser sends it');
  // F13: another folder than her camp, as a /cd in her terminal asks about: that button would say yes to the wrong one.
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', otherFolder: true, cwd: '/w/base' } });
  await wait(100);
  assert.equal(p.text('lys-trust'), null);
  const gate = async (at: object) => { await says({ t: 'session', session: { ...her, state: 'gate', ...at } }); return p.text('lys-gate'); };
  assert.deepEqual([await gate({ gate: 'other' }), await gate({ gate: 'login' }), await gate({ gate: 'trust', otherFolder: true })],
    ['', ' (asks to log in)', ' (asks about another folder)'].map((what) => `She needs you in her terminal${what}.Open her terminal`), 'what it asks, where that says more');
  await p.close();
});

test('she waits at a question in her terminal: the line to her says so and a click on it leads there; what was written to her stays in sight', async () => {
  const p = await open();
  await wait(50);
  await says({ t: 'session', session: her });
  assert.equal(p.text('lys-off'), null);
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'other' } });
  assert.equal(p.text('lys-off'), 'Waits at a question in her terminal Open');
  assert.equal(p.text('lys-status'), 'Waits at a question in her terminal', 'read out as before');
  location.hash = '#/';
  await p.tap('lys-off');
  assert.equal(location.hash, '#/session/l');
  // Her camp has a button of its own, over the conversation.
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
  assert.equal(p.text('lys-off'), 'Asks to enter her base camp');
  const field = () => [p.props('lys-input').hidden, p.props('lys-input').disabled, p.props('lys-input').value];
  assert.deepEqual(field(), [true, true, '']);
  await says({ t: 'session', session: her });
  assert.deepEqual(field(), [false, false, '']);
  await p.fire('lys-input', 'onChange', { target: { value: 'look at the shop' } });
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'other' } });
  assert.deepEqual([...field(), p.text('lys-off')], [false, true, 'look at the shop', 'Waits at a question in her terminal Open']);
  await says({ t: 'session', session: her });
  await p.fire('lys-input', 'onChange', { target: { value: '' } });
  await p.close();
  location.hash = '';
});

test('E-12: her answer to Fleet\'s note about outside events is not read out, and takes nothing from what the owner asked: it is in her conversation', async () => {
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
  assert.deepEqual([aloud.mock.callCount(), p.text('lys-pending')], [1, 'and the docs?sending…'], 'what the owner asked still stands there, on its way');
  assert.match(p.text('lys-thread') ?? '', /A build failed; I noted it\./);
  await took(153, 'and the docs?', 'human');
  await says({ t: 'event', event: stop(154, 'The docs are done.') });
  assert.deepEqual([aloud.mock.callCount(), p.text('lys-pending')], [2, null]);
  assert.match(p.text('lys-thread') ?? '', /The docs are done\./);
  // A note of Fleet's about anything else, one that took the owner's words in with it, and the same words from anybody else are answered aloud.
  let id = 160;
  for (const [prompt, by] of [[`${NOTE_OPENING}, not the owner: news.`, 'system'], [`${note}\nand the shop?`, 'system'], [note, 'human']] as const) {
    await took(id++, prompt, by);
    await says({ t: 'event', event: stop(id++, `Answer ${id}.`) });
    assert.match(p.text('lys-thread') ?? '', new RegExp(`Answer ${id}\\.`));
  }
  assert.equal(aloud.mock.callCount(), 5);
  await p.close();
  // Opened anew nothing is said either, and it stands in the conversation.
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

test('the hub is out of reach: her conversation says so, and what needs the hub takes no tap', async (t) => {
  still(t);
  remembers(10, 'All green.');
  const p = await open();
  await wait(50);
  await fleet(); // the page's last word from the hub, once its clock has begun
  /** Her switches are behind her own tab, her line in the conversation. */
  const off = async () => {
    await p.tap('lys-tab-her');
    const hers = ['lys-sleep', 'lys-drive'].map((id) => !!p.props(id).disabled);
    await p.tap('lys-tab-chat');
    return [...hers, !!p.props('lys-input').disabled];
  };
  assert.deepEqual([p.text('lys-status') === 'Out of reach', await off()], [false, [false, false, false]]);
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(1000);
  assert.deepEqual(await off(), [false, false, false], 'a release hands over in less');
  await wait(600);
  assert.deepEqual([p.text('lys-status'), await off()], ['Out of reach', [true, true, true]]);
  await act(async () => { socket.onopen(); });
  await says({ t: 'session', session: { ...her, state: 'gate', gate: 'trust', cwd: '/w/base' } });
  await wait(1000);
  await act(async () => { socket.onclose({ code: 1006 }); });
  await wait(1600);
  await p.tap('lys-trust');
  assert.equal(calls.filter((c) => c.path.endsWith('/trust')).length, 0);
  await p.close();
});

test('she cannot wake: her conversation offers «Try now» only when a try can help, and says why one failed; asleep, «Wake her» is always there', async (t) => {
  still(t);
  const account = (status: string) => ({ id: 'a', nodeId: 'n', name: 'main', status });
  const none = (keeper: object, accounts: object[]) => { hub.set('/api/lysica', () => ({ session: null, gemini: true, retired: [], allReported: true, keeper: { enabled: true, lastError: null, nextTryAt: null, reason: 'no account on desk has headroom for her', state: 'waiting', ...keeper } })); return { t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts, sessions: [], events: [], suggestions: [], hub: null }; };
  none({}, []);
  const p = await open();
  const shows = async (msg: object) => { await says(msg); await wait(4100); return p.text('lys-wake-btn')?.trim() ?? null; };
  assert.equal(await shows(none({}, [account('depleted')])), null);
  assert.deepEqual([p.text('lys-status'), p.text('lys-keeper-reason')], ["Can't wake yet", 'no account on desk has headroom for her']);
  assert.equal(p.text('lys-input'), null, 'no line to a Lysica who is not there');
  assert.notEqual(p.text('lys-fresh-btn'), null, 'her conversation is still the owner\'s to give up');
  assert.equal(await shows(none({}, [account('ready')])), 'Try now');
  hub.set('/api/lysica', () => { throw new Error('desk did not answer'); });
  await p.tap('lys-wake-btn');
  await wait(50);
  assert.equal(p.text('lys-wake-error'), 'desk did not answer');
  assert.equal(await shows(none({ state: 'asleep', reason: null }, [account('depleted')])), 'Wake her');
  // Who commands and whether she drives every worker are the owner's to change before she starts: there are no tabs to find them behind.
  assert.deepEqual([p.text('lys-tab-her'), p.text('lys-persona')?.trim(), p.props('lys-drive').checked], [null, 'Change', false]);
  await p.tap('lys-persona');
  assert.equal(ui.get().dialog?.kind, 'personas');
  await act(async () => ui.close());
  await p.close();
  // Where her line is alone under the canvas, why is said in one piece with no title over it; asleep, the title is what says it.
  const brief = await open({ alone: true });
  await says(none({}, [account('ready')]));
  await wait(4100);
  assert.deepEqual([brief.text('lys-keeper-reason'), brief.text('lys-wake-title')], ["Can't wake yet: no account on desk has headroom for her", null]);
  await says(none({ state: 'asleep', reason: null }, []));
  await wait(4100);
  assert.equal(brief.text('lys-wake-title'), 'Lysica is asleep');
  await brief.close();
});

// Her line alone under the canvas (a phone, a low window): what she answers stands over it.
test('what she waits for is answered on every tab of her conversation: behind her own tab and her stickers the question stands there too, once', async (t) => {
  still(t);
  remembers(10, 'All green.');
  const p = await open();
  await says({ t: 'session', session: { ...her, state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'npm test', at: '2026-01-01T00:00:00Z' } } });
  await wait(50);
  assert.equal(p.text('lys-asked'), 'npm test');
  for (const tab of ['lys-tab-her', 'lys-tab-stickers', 'lys-tab-chat']) {
    await p.tap(tab);
    assert.equal(p.text('lys-asked'), 'npm test', `asked behind ${tab}`);
    assert.notEqual(p.props('lys-allow').onClick, undefined, `and answered there: ${tab}`);
  }
  // Answered where it stood: the hub hears one yes.
  await p.tap('lys-tab-her');
  await wait(500);
  await p.tap('lys-allow');
  await wait(50);
  assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, 1);
  await p.close();
});

test('what waits for one tap behind her own tab is counted on the tab, from the conversation too, and no more once it is answered', async () => {
  remembers(10, 'All green.');
  const page = (offers: object[]) => ({ on: true, notes: { hour: 0, day: 0 }, preferences: [], offers });
  hub.set('/api/idle/page', () => page([{ id: '4', text: 'End them yourself.', from: 'words', quote: 'end them' }]));
  hub.set('/api/idle/offers/4', () => page([]));
  const p = await open();
  await wait(20);
  assert.deepEqual([p.text('lys-tab-her'), p.text('lys-tab-waits'), p.text('lys-workers-waits')], ['Lysica 1 to confirm', '1 to confirm', null], 'said on the tab: what waits is behind it');
  await p.tap('lys-tab-her');
  assert.deepEqual([p.text('lys-tab-waits'), p.text('lys-workers-waits')], ['1 to confirm', '1 to confirm']);
  await wait(470);
  await p.tap('offer-count');
  await wait(20);
  assert.deepEqual([p.text('lys-tab-waits'), p.text('lys-workers-waits'), p.text('lys-offer')], [null, null, null], 'answered: the tab says nothing more');
  await p.close();
});

test('what she is looking at is watched over the page it was opened on: as the address goes on to another, the view is closed, for her conversation stays where it is and the view would lie over that page', async () => {
  const p = await open({ alone: false });
  await says({ t: 'session', session: { ...her, browser: { profile: null }, browsing: { site: 'example.com', held: false } } });
  await p.tap('lys-tab-her');
  await p.tap('her-browser');
  assert.deepEqual(ui.get().dialog, { kind: 'her-browser' });
  // It does not go with the tab its button is behind: a question that folds the conversation to her line, or a phone that is turned, leaves the view open.
  await p.show(createElement(LysicaView, { alone: true }));
  assert.deepEqual([p.text('her-browser'), p.text('her-browser-view') !== null, ui.get().dialog], [null, true, { kind: 'her-browser' }]);
  await p.show(createElement(LysicaView, { alone: false }));
  assert.deepEqual([p.text('her-browser') !== null, ui.get().dialog], [true, { kind: 'her-browser' }]);
  // A toast that leads elsewhere, a session started from the view: the address is another.
  await act(async () => { navigate('/list'); });
  await happens('hashchange');
  assert.equal(ui.get().dialog, null);
  // Another dialog is not hers to close.
  await act(async () => { ui.open({ kind: 'shortcuts' }); });
  await act(async () => { navigate('/'); });
  await happens('hashchange');
  assert.deepEqual(ui.get().dialog, { kind: 'shortcuts' });
  await act(async () => { ui.close(); });
  await p.close();
});

test('her address leads to her line however it is gone to (Y, her face, a link): left on her studio or her own tab, the conversation is the tab again as the address becomes hers; there, and back at the canvas, the tabs are the owner\'s, and Back to her address finds the one they left open', async () => {
  remembers(40, 'All green.');
  hub.set('/api/lysica/media', () => ({ items: [] }));
  const p = await open({ alone: false }), to = async (path: string) => { await act(async () => { navigate(path); }); await happens('hashchange'); };
  /** Back or Forward: the browser changes the address, to an entry that has its mark. */
  const back = async (hash: string) => { location.hash = hash; await happens('hashchange'); };
  for (const tab of ['studio', 'her']) {
    await p.tap(`lys-tab-${tab}`);
    assert.deepEqual([p.props('lysica-view')['data-tab'], p.text('lys-input')], [tab, null], 'no line to her behind that tab');
    await to('/lysica');
    assert.deepEqual([p.props('lysica-view')['data-tab'], p.text('lys-input') !== null], ['chat', true], `left on ${tab}`);
    await p.tap(`lys-tab-${tab}`);
    await to('/');
    assert.equal(p.props('lysica-view')['data-tab'], tab, 'opened at her address, and still open back at the canvas');
    await to('/list');
    assert.equal(p.props('lysica-view')['data-tab'], tab, 'another page changes nothing');
    await back('#/lysica');
    assert.equal(p.props('lysica-view')['data-tab'], tab, 'come back to, her address is as the owner left it');
    await to('/');
  }
  await p.close();
});

test('the switch that lets her drive every worker takes no tap that was on its way as it came, nor the second one of who thinks the first did not count: where her tab or the conversation opens under a finger, the tap was for what stood there before; off is taken at once', async () => {
  remembers(40, 'All green.');
  hub.set('/api/lysica/drive', (body) => ({ driveAll: body.drive === true }));
  const p = await open({ alone: false }), asked = () => calls.filter((c) => c.path === '/api/lysica/drive').map((c) => c.body);
  await wait(500);
  await p.tap('lys-tab-her');
  const tap = (checked = true) => p.fire('lys-drive', 'onChange', { target: { checked } });
  await tap();
  assert.deepEqual([asked(), p.props('lys-drive').checked, p.props('lys-drive')['aria-disabled']], [[], false, true], 'it just came: off, as it was, and it shows that it takes nothing');
  await wait(600);
  await tap();
  assert.deepEqual([asked(), p.props('lys-drive')['aria-disabled']], [[], true], 'tapped again 600 ms later, when what asks would take a tap (450 ms): it gives too much for that');
  await wait(320);
  assert.equal(p.props('lys-drive')['aria-disabled'], undefined);
  await tap();
  await wait(20);
  assert.deepEqual([asked(), p.props('lys-drive').checked], [[{ drive: true }], true], 'once it stands: the owner\'s');
  await p.tap('lys-tab-chat');
  await p.tap('lys-tab-her');
  assert.equal(p.props('lys-drive')['aria-disabled'], undefined, 'on, and it just came again: nothing says that it would wait');
  await tap(false);
  await wait(20);
  assert.deepEqual([asked(), p.props('lys-drive').checked], [[{ drive: true }, { drive: false }], false], 'off is taken at once: the owner takes her power back');
  await p.close();
});

test('what the owner wrote in her studio is there again after another tab was open or the conversation was folded to her line: a wish for a picture is a draft, as a word to her is', async () => {
  remembers(40, 'All green.');
  hub.set('/api/lysica/media', () => ({ items: [] }));
  const p = await open({ alone: false }), wish = 'a fox at dusk, seen from below';
  await p.tap('lys-tab-studio');
  await p.fire('lys-paint-input', 'onChange', { target: { value: wish } });
  await p.tap('lys-tab-chat');
  assert.equal(p.text('lys-paint-input'), null, 'the studio is not drawn behind another tab');
  await p.tap('lys-tab-studio');
  assert.equal(p.props('lys-paint-input').value, wish);
  await p.show(createElement(LysicaView, { alone: true }));
  await p.show(createElement(LysicaView, { alone: false }));
  assert.equal(p.props('lys-paint-input').value, wish, 'folded to her line and opened again');
  await p.close();
});
