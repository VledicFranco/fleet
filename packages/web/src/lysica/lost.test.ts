// What the owner told Lysica, or answered her, and no reply came back for: in her conversation beside the canvas it is never said to be unsent once she
// read it, never stands as «sending…» for ever, and what never reached her is back in her line, with why.
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { takeUp, ui, wsManager } from '../data/index.ts';
import { draw, hub, hubSocket, microphone, newPage, put, refusal, takesPrompts, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { tell } from './talk.ts';

const socket = hubSocket();
microphone(); // and the rest her page looks for in a browser

const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
/** She on her computer, which is there or away. */
const fleet = (events: object[] = [], sessions: object[] = [her], online = true) => ({ nodes: [{ id: 'n', name: 'desk', online }], sessions, events });
const stop = (id: number, lastMessage: string) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'hook.Stop', sessionId: 'l', data: { lastMessage } });
/** Her newest answer, as the hub's database has it. */
const remembers = (id: number, text: string) => hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id, at: '', text } }));
const open = async () => { wsManager.start(); await socket.opens(fleet()); return draw(createElement(LysicaView)); };
beforeEach(() => { wsManager.stop(); newPage(); });

/** For a test longer than the time between two blinks of hers: a reader who asked for less motion sees none. */
const still = (t: TestContext) => {
  const was = matchMedia;
  put('matchMedia', (q: string) => ({ ...was(q), matches: q.includes('reduced-motion') }));
  t.after(() => put('matchMedia', was));
};

test('words she read whose record died with the hub do not stand as «sending…» for ever', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  await wait(100);
  const at = takesPrompts('l');
  at.lost = 'back';
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await p.tap('lys-send');
  await socket.gone();
  await wait(60_000);
  assert.deepEqual([p.text('lys-pending'), p.text('lys-thread')!.split('sending…').length - 1], ['start the testssending…', 1], 'once, though it is sent again');
  at.lost = null;
  await socket.opens(fleet([stop(10, 'All green.'), stop(12, 'They run.')]));
  await wait(3500);
  assert.deepEqual([p.text('lys-pending'), p.props('lys-input').value, at.typed], [null, '', ['start the tests']]);
  await p.close();
});

for (const alone of [false, true]) test(`her conversation, opened anew, shows what the page before it sent her for as long as it is not known whether she has it${alone ? ': over her line where that stands alone' : ''}`, async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  await (await open()).close();
  localStorage.setItem('fleet.sending', JSON.stringify([{ mark: '1', box: 'lysica', session: 'l', text: 'start the tests', at: Date.now() }]));
  const at = takesPrompts('l');
  at.lost = 'there';
  const p = await draw(createElement(LysicaView, { alone }));
  await wait(1000);
  // Where her line stands alone the conversation is not drawn (pane.css): the words are over the line, as the line before this design had them.
  assert.deepEqual([p.text('lys-pending'), p.text('lys-going')], ['start the testssending…', alone ? 'On its way to her: start the tests' : null]);
  at.lost = null;
  await wait(3500);
  assert.deepEqual([p.text('lys-pending'), p.text('lys-going'), p.props('lys-input').value, at.typed], [null, null, '', ['start the tests']]);
  await p.close();
});

test('words to her whose answer was lost as the hub died are not said to be unsent: she has them once, and they are back in the line only where nobody can tell', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  const at = takesPrompts('l');
  await (await open()).close();
  const p = await draw(createElement(LysicaView));
  await wait(100);
  const said = () => ui.get().toasts.map((x) => x.title).filter((x) => /sent|arrived/.test(x));
  for (const x of ui.get().toasts) ui.dismiss(x.id); // the same words said again would stand there once
  const before = said().length, value = () => p.props('lys-input').value;
  const asItDies = async (words: string) => {
    at.lost = words === 'start the tests' ? 'back' : 'there';
    await p.fire('lys-input', 'onChange', { target: { value: words } });
    await p.tap('lys-send');
    await socket.gone();
    await wait(60_000);
    assert.deepEqual([localStorage.getItem('fleet.draft.lysica'), said().length], [null, before], 'not known yet, so not said');
  };
  const back = async () => { at.lost = null; await socket.opens(fleet([stop(10, 'All green.')])); await wait(3500); };
  await asItDies('start the tests');
  await back();
  assert.deepEqual([value(), said().length], ['', before]);
  await asItDies('and the docs');
  await back();
  assert.deepEqual([value(), said().length, at.typed], ['', before, ['start the tests', 'and the docs']]);
  await asItDies('and the shop');
  at.says = () => { throw refusal('nobody can tell', 409, { unknown: true }); };
  await back();
  assert.deepEqual([value(), said().slice(before)], ['and the shop', ['Nobody can tell whether your message arrived']]);
  await p.fire('lys-input', 'onChange', { target: { value: '' } });
  await p.close();
});

test('she was let into her folder though the reply was lost: that is not told as failed; still asked for once her computer is back, it is', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  await (await open()).close();
  const gate = { ...her, state: 'gate', gate: 'trust', cwd: '/camp' };
  const said = () => ui.get().toasts.filter((x) => x.title === 'Your answer did not go through').map((x) => x.body);
  for (const x of ui.get().toasts) ui.dismiss(x.id);
  hub.set('/api/sessions/l/trust', () => { throw new TypeError('Failed to fetch'); });
  await socket.says({ t: 'session', session: gate });
  const p = await draw(createElement(LysicaView));
  for (const counted of [true, false]) {
    await socket.says({ t: 'session', session: gate });
    await wait(1000);
    await p.tap('lys-trust');
    await socket.gone();
    await wait(1100);
    await socket.opens(fleet([], [gate], false));
    await wait(9000);
    assert.deepEqual(said(), [], 'her computer is not back');
    await socket.says({ t: 'node', node: { id: 'n', name: 'desk', online: true } });
    await socket.says({ t: 'session', session: counted ? her : gate });
    await wait(6900);
    assert.deepEqual(said(), [], 'her computer refuses a second yes for as long');
    await wait(1100);
    assert.deepEqual(said(), counted ? [] : ['No answer came back, and it is still asked: answer again.']);
  }
  await p.close();
});

test('while it is looked for whether she was let in, her conversation takes other taps: her computer may never come back, and she be started on another', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  await (await open()).close();
  const gate = { ...her, state: 'gate', gate: 'trust', cwd: '/camp' }, elsewhere = { ...gate, id: 'l2', nodeId: 'm', createdAt: '2026-01-02T00:00:00Z' };
  hub.set('/api/sessions/l2/events', () => ({ events: [] }));
  hub.set('/api/sessions/l/trust', () => { throw new TypeError('Failed to fetch'); });
  await socket.says({ t: 'session', session: gate });
  const p = await draw(createElement(LysicaView)), off = (id: string) => p.props(id).disabled;
  await wait(1000);
  await p.tap('lys-trust');
  await wait(1000);
  assert.equal(off('lys-trust'), true, 'this one was answered');
  hub.set('/api/lysica', () => ({ session: null, gemini: true, retired: [], keeper: { state: 'asleep' }, lastReply: null }));
  await socket.says({ t: 'node', node: { id: 'n', name: 'desk', online: false } });
  await wait(5000);
  assert.equal(off('lys-wake-btn'), false);
  await socket.says({ t: 'node', node: { id: 'm', name: 'lap', online: true } });
  await socket.says({ t: 'session', session: elsewhere });
  await wait(1000);
  assert.equal(off('lys-trust'), false);
  await p.close();
});

test('what a page before this one sent her: a sticker of which nobody can tell is no words in the line; a command she did not take is back, and said to be that', async () => {
  for (const [text, says, line, title, body] of [
    ['[sticker: wave]', () => { throw refusal('nobody can tell', 409, { unknown: true }); }, '', 'Nobody can tell whether your message arrived', 'Look at what she does before you send it again.'],
    ['[sticker: hug]', () => ({ accepted: false }), '', 'She did not take that up', 'Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.'],
    ['/nothing-takes-this', () => ({ accepted: false }), '/nothing-takes-this', 'She did not take that up', 'Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.'],
  ] as const) {
    remembers(10, 'All green.');
    hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
    takesPrompts('l').says = says;
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    localStorage.setItem('fleet.sending', JSON.stringify([{ mark: text, box: 'lysica', session: 'l', text, at: Date.now(), ...(line ? {} : { own: false }) }]));
    const p = await open();
    await wait(1000);
    assert.deepEqual([p.props('lys-input').value, ui.get().toasts.map((x) => [x.title, x.body])], [line, [[title, body]]]);
    await p.fire('lys-input', 'onChange', { target: { value: '' } });
    await p.close();
    wsManager.stop();
  }
});

test('that a message to her waits is said by a late answer only while it may: she read it since, or does nothing any more, and nothing stands as «sending…»', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  await (await open()).close();
  for (const [then, said] of [[{ state: 'idle' }, []], [{ state: 'busy', lastPrompt: 'start the tests' }, []], [{ state: 'busy', lastPrompt: 'and the docs' }, ['She will read it when she is done']]] as const) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    const at = takesPrompts('l');
    at.says = () => ({ accepted: false, queued: true });
    at.lost = 'back';
    const p = await draw(createElement(LysicaView));
    await wait(100);
    await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
    await p.tap('lys-send');
    await socket.gone();
    await wait(60_000);
    at.lost = null;
    await socket.opens(fleet([stop(10, 'All green.')], [{ ...her, ...then }]));
    await wait(3500);
    assert.deepEqual([ui.get().toasts.map((x) => x.title), p.text('lys-pending') !== null, p.props('lys-input').value], [said, said.length > 0, ''], JSON.stringify(then));
    await p.close();
    await socket.opens(fleet([stop(10, 'All green.')]));
  }
});

test('a sticker whose reply is lost is kept as one, so that a page opened anew does not put it in the line', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  let keeps: unknown;
  hub.set('/api/sessions/l/prompt', () => { keeps = (JSON.parse(localStorage.getItem('fleet.sending')!) as { own: boolean }[]).map((x) => x.own); return { accepted: true }; });
  const p = await open();
  await wait(100);
  for (const [words, own] of [['[sticker: wave]', false], ['go on', true]] as const) {
    await act(async () => { await tell('l', words); });
    assert.deepEqual(keeps, [own]);
  }
  await p.close();
});

test('why words to her came back stands at her line for as long as they do, long after its toast, and also where her line was not there as they came back', async (t) => {
  still(t);
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  const STOP = 'A Stop came after this was sent, so nothing was typed: send it again if you still want it', ASKS = 'It asks for a permission: answer that first', at = takesPrompts('l');
  await (await open()).close();
  const show = () => draw(createElement(LysicaView)), toasts = () => ui.get().toasts.map((x) => x.title);
  for (const x of ui.get().toasts) ui.dismiss(x.id);
  let p = await show();
  const type = (value: string) => p.fire('lys-input', 'onChange', { target: { value } }), shows = () => [p.props('lys-input').value, p.text('lys-back')];
  for (const [title, says, why] of [
    ['Your message was not sent', () => { throw refusal(STOP); }, STOP],
    ['Your message was not sent', () => ({ accepted: false, cut: true }), 'The session was moving to another account, so this does not count as sent. It is back in the box: send it again once it has moved.'],
    ['Your message was not sent', () => ({ accepted: false, reason: ASKS }), ASKS],
    ['She did not take that up', () => ({ accepted: false }), 'She did not take that up. Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.'],
    ['Nobody can tell whether your message arrived', () => { throw refusal('nobody can tell', 409, { unknown: true }); }, 'Nobody can tell whether your message arrived. It is back in the line. Look at what she does before you send it again.'],
  ] as const) {
    at.says = says;
    await type('start the tests');
    await p.tap('lys-send');
    await wait(11_000);
    assert.deepEqual([toasts(), shows()], [[title], ['start the tests', why]]);
    await wait(20_000);
    assert.deepEqual([toasts(), shows()], [[], ['start the tests', why]], 'the toast is gone');
    await type('start the tests now');
    assert.deepEqual(shows(), ['start the tests now', why]);
    await type('');
    assert.deepEqual(shows(), ['', null]);
  }
  // Two under way at once that come back for two reasons: each by its words.
  const route = hub.get('/api/sessions/l/prompt')!, refuse: Array<() => void> = [];
  hub.set('/api/sessions/l/prompt', ({ mark }) => new Promise((_, no) => { const why = refuse.length ? ASKS : STOP; refuse.push(() => no(refusal(why, 409, { mark }))); }));
  for (const words of ['start the tests', 'and the docs']) { await type(words); await p.tap('lys-send'); }
  for (const no of refuse) { no(); await wait(100); }
  assert.deepEqual(shows(), ['start the tests\nand the docs', `«start the tests»${STOP}«and the docs»${ASKS}`]);
  hub.set('/api/sessions/l/prompt', route);
  await type('');
  // Never sent: she came to a question while the owner wrote, or the page has just lost the hub.
  await p.focus('lys-input');
  await type('start the tests');
  await socket.says({ t: 'session', session: { ...her, state: 'awaiting-permission' } });
  await p.fire('lys-input', 'onKeyDown', { key: 'Enter', nativeEvent: {}, preventDefault: () => undefined });
  await wait(100);
  assert.deepEqual([shows(), toasts().at(-1)], [['start the tests', 'She could not take that. Waiting for your permission'], 'She could not take that']);
  await socket.says({ t: 'session', session: her });
  await type('');
  await socket.gone();
  await type('start the tests');
  await p.tap('lys-send');
  await wait(100);
  assert.deepEqual(shows(), ['start the tests', 'She was out of reach. This page had no connection to Fleet: nothing was sent.']);
  await wait(1100); // it dials again
  await socket.opens(fleet([stop(10, 'All green.')]));
  await type('');
  await p.close();
  // Kept by a page before this one, which opens on a view without her line.
  at.says = () => { throw refusal(STOP); };
  localStorage.setItem('fleet.sending', JSON.stringify([{ mark: 'kept', box: 'lysica', session: 'l', text: 'start the tests', at: Date.now() }]));
  takeUp();
  await wait(31_000);
  p = await show();
  await wait(100);
  assert.deepEqual([toasts(), shows()], [[], ['start the tests', STOP]]);
  await type('');
  await p.close();
});

test('that nobody can tell whether a message to her arrived is said no longer than it stands in the line', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  takesPrompts('l').says = () => { throw refusal('nobody can tell', 409, { unknown: true }); };
  const p = await open(), said = () => ui.get().toasts.filter((x) => x.title === 'Nobody can tell whether your message arrived').length;
  for (const x of ui.get().toasts) ui.dismiss(x.id);
  await wait(100);
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await p.tap('lys-send');
  await wait(1000);
  assert.deepEqual([p.props('lys-input').value, said()], ['start the tests', 1]);
  await p.fire('lys-input', 'onChange', { target: { value: '' } });
  await wait(500);
  assert.deepEqual([p.props('lys-input').value, said()], ['', 0]);
  await p.close();
});

test('over her line alone, words she read inside a note of Fleet\'s are not said to be on their way: that she read them as Fleet\'s is said there, and leads to the conversation, where they are sent as the owner\'s', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  takesPrompts('l');
  await (await open()).close();
  const p = await draw(createElement(LysicaView, { alone: true })), over = () => [p.text('lys-going'), p.text('lys-read-as-fleets-line')];
  await wait(100);
  await p.fire('lys-input', 'onChange', { target: { value: 'start the tests' } });
  await p.tap('lys-send');
  await wait(100);
  assert.deepEqual(over(), ['On its way to her: start the tests', null]);
  await socket.says({ t: 'event', event: { id: 12, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: '[Fleet] Your card ended.\nstart the tests', sentBy: 'system' } } });
  await wait(2000);
  assert.deepEqual(over(), [null, 'She read it as Fleet\'s, not as yours: start the tests']);
  await p.tap('lys-read-as-fleets-line');
  assert.equal(location.hash, '#/lysica');
  await p.close();
});

test('«Send as yours» that did not go in leaves the message where its button is and her line as it was, and its toast does not say that the words are in the line; those that are, it says so of', async () => {
  remembers(10, 'All green.');
  hub.set('/api/sessions/l/events', () => ({ events: [stop(10, 'All green.')] }));
  const at = takesPrompts('l'), MOVING = 'The session was moving to another account, so this does not count as sent.';
  await (await open()).close();
  const p = await draw(createElement(LysicaView)), last = () => { const x = ui.get().toasts.at(-1)!; return [x.title, x.body]; };
  const type = (value: string) => p.fire('lys-input', 'onChange', { target: { value } }), line = () => p.props('lys-input').value;
  await wait(100);
  await type('start the tests');
  await p.tap('lys-send');
  await wait(100);
  await socket.says({ t: 'event', event: { id: 12, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: '[Fleet] Your card ended.\nstart the tests', sentBy: 'system' } } });
  await type('and then');
  for (const [says, told] of [
    [() => ({ accepted: false, cut: true }), ['Your message was not sent', `${MOVING} Send it again once it has moved.`]],
    [() => { throw refusal('It asks for a permission: answer that first'); }, ['Your message was not sent', 'It asks for a permission: answer that first']],
    [() => ({ accepted: false }), ['She did not take that up', 'Nothing says she read it. A command for Claude Code (/…) belongs in her terminal.']],
    [() => { throw refusal('nobody can tell', 409, { unknown: true }); }, ['Nobody can tell whether your message arrived', 'It is back in the line. Look at what she does before you send it again.']],
  ] as const) {
    at.says = says;
    await wait(1000);
    await p.tap('lys-send-as-yours');
    await wait(100);
    assert.deepEqual([last(), line(), p.text('lys-send-as-yours')], [told, told[1].includes('in the line') ? 'start the tests\nand then' : 'and then', 'Send as yours']);
  }
  at.says = () => ({ accepted: false, cut: true });
  await type('and the docs');
  await p.tap('lys-send');
  await wait(100);
  assert.deepEqual([last(), line()], [['Your message was not sent', `${MOVING} It is back in the box: send it again once it has moved.`], 'and the docs'], 'sent from her line, it is there');
  await type('');
  await p.close();
});
