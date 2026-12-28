// Her answer over her line, where that stands alone under the canvas (LysicaView, `alone`): shown once it comes, or as the page opens where the owner has had it
// in sight on no device; gone once it is answered or closed, never one nobody asked for, and nothing in it is pressed. Under a page she says and hears nothing.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { answered, calls, happens, hub, refusal, seen as looked, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { fleet, fresh, her, OFFER, open, OUTSIDE, press, remembers, says, stop, takes } from './pane.testkit.ts';
import { recorder } from './talk.ts';

/** The newest of her answers the owner has had in sight, as this browser holds it (her.ts, seenReply). */
const seen = { is: (id: number) => localStorage.setItem('fleet.lysica.seen', String(id)), now: () => Number(localStorage.getItem('fleet.lysica.seen')) };
/** Her history as the hub keeps it: what the owner asked, and her answer 40 to it. */
const history = () => hub.set('/api/sessions/l/events', () => ({ events: [{ id: 38, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: 'is it green?', sentBy: 'human' } }, stop(40, 'All green.')] }));

beforeEach(fresh);

test('where her line stands alone her answer is over it: gone once it is answered or closed, never one the owner has seen before, and in the open conversation it is in its place', async () => {
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  remembers(40, 'All green.');
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  assert.equal(p.text('lys-said'), null, 'what the owner saw before the page opened is not laid over her line');
  await says({ t: 'event', event: stop(50, 'Two **workers**.') });
  assert.equal(p.text('lys-said'), 'Two workers.');
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  assert.deepEqual([calls.at(-1)?.body.words, p.text('lys-said')], ['go on', null], 'what is answered was read');
  await says({ t: 'event', event: stop(52, 'Three.') });
  assert.equal(p.text('lys-said'), 'Three.');
  await press(p, 'lys-said-close');
  assert.equal(p.text('lys-said'), null);
  // What she offers is words there, as she wrote them: it is pressed in the conversation, which a tap on her answer opens.
  await says({ t: 'event', event: stop(54, `${OFFER}\n\`\`\`ui-verdict\nok | Nothing else is stale\n\`\`\``) });
  assert.equal(p.text('lys-said'), 'Shall I delete the stale branches?\nYes\nNo\nNothing else is stale');
  location.hash = '#/';
  await press(p, 'Open the conversation');
  assert.equal(location.hash, '#/lysica', 'her address, where the conversation is the page');
  await p.show(createElement(LysicaView, { alone: false }));
  assert.equal(p.text('lys-said'), null);
  assert.match(p.text('lys-thread') ?? '', /Nothing else is stale/);
  // Her line alone again: what was read in the conversation is not laid over it once more.
  await p.show(createElement(LysicaView, { alone: true }));
  assert.equal(p.text('lys-said'), null);
  await p.close();
});

test('an answer the owner has had in sight on no device stands over her line as the page shows it, once; under a page it waits, and what nobody asked for is not laid there', async () => {
  history();
  remembers(40, 'All green.');
  seen.is(39);
  const p = await open({ alone: true, covered: true });
  await wait(50);
  assert.deepEqual([p.text('lys-said'), seen.now()], [null, 39], 'under a page nothing is in sight');
  await p.show(createElement(LysicaView, { alone: true }));
  assert.deepEqual([p.text('lys-said'), seen.now()], ['All green.', 40]);
  await press(p, 'lys-said-close');
  await p.show(createElement(LysicaView, { alone: false }));
  await p.show(createElement(LysicaView, { alone: true }));
  assert.equal(p.text('lys-said'), null, 'once');
  await p.close();

  // Her answer to Fleet's note that outside events wait: in her conversation, and over her line it is not.
  fresh();
  const note = { id: 44, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: OUTSIDE, sentBy: 'system' } };
  hub.set('/api/sessions/l/events', () => ({ events: [note, stop(45, 'A build failed on main.')] }));
  remembers(45, 'A build failed on main.');
  seen.is(39);
  const q = await open({ alone: true });
  await wait(50);
  // Marked in one line, and seen by that on no device: only once the conversation is opened, or the mark closed.
  assert.deepEqual([q.text('lys-said'), q.text('lys-unread'), seen.now()], [null, 'New from Lysica', 39]);
  await press(q, 'lys-unread-close');
  assert.deepEqual([q.text('lys-unread'), seen.now()], [null, 45]);
  await q.close();
  // Gone to by the mark: seen at once, as the owner came for it, and no mark when her line stands alone again.
  fresh();
  hub.set('/api/sessions/l/events', () => ({ events: [note, stop(45, 'A build failed on main.')] }));
  remembers(45, 'A build failed on main.');
  seen.is(39);
  const r = await open({ alone: true });
  await wait(50);
  assert.equal(r.text('lys-unread'), 'New from Lysica');
  location.hash = '#/';
  await press(r, 'Open the conversation');
  assert.deepEqual([location.hash, seen.now()], ['#/lysica', 45]);
  await r.show(createElement(LysicaView, { alone: false }));
  await r.show(createElement(LysicaView, { alone: true }));
  assert.deepEqual([r.text('lys-unread'), r.text('lys-said')], [null, null]);
  await r.close();
});

test('only a page the owner is at takes her answer for seen: one left open on a desk, or behind another tab, leaves it for the phone, and what this page cannot place is not laid over her line', async () => {
  // Beside the canvas her conversation is in sight whether anybody looks or not: seen once the owner presses a key or the page.
  history();
  remembers(40, 'All green.');
  seen.is(39);
  const desk = await open({ alone: false });
  await wait(50);
  await desk.lay('lys-thread', { clientHeight: 400 });
  assert.equal(seen.now(), 39, 'nobody was at the page');
  await happens('keydown', { key: 'a' });
  assert.equal(seen.now(), 40);
  await desk.close();
  // A page lies over the conversation: a tap there says nothing of what is under it, and counts for nothing once that page is closed.
  fresh();
  history();
  remembers(40, 'All green.');
  seen.is(39);
  const under = await open({ alone: false, covered: true });
  await wait(50);
  await happens('pointerdown');
  await under.show(createElement(LysicaView, { alone: false }));
  await under.lay('lys-thread', { clientHeight: 400 });
  await wait(50);
  assert.equal(seen.now(), 39, 'the tap was on the page that lay over it');
  await happens('pointerdown');
  assert.equal(seen.now(), 40);
  await under.close();
  // Behind another tab nothing is seen, on a phone neither: it stands over her line once the owner is back.
  fresh();
  history();
  remembers(40, 'All green.');
  seen.is(39);
  await looked(false);
  const phone = await open({ alone: true });
  await wait(50);
  assert.deepEqual([phone.text('lys-said'), seen.now()], [null, 39]);
  await looked(true);
  await answered(); // what another device showed meanwhile is asked first
  assert.deepEqual([phone.text('lys-said'), seen.now()], ['All green.', 40]);
  await phone.close();
  // Her history holds nothing her answer answers (it could not be read, or the hub keeps less): not laid over her line, nor taken for seen.
  fresh();
  remembers(40, 'All green.');
  seen.is(39);
  const q = await open({ alone: true });
  await wait(50);
  assert.deepEqual([q.text('lys-said'), q.text('lys-unread'), seen.now()], [null, 'New from Lysica', 39]);
  // Nor in the open conversation, where it does not stand: nobody can look at it there.
  await q.show(createElement(LysicaView, { alone: false }));
  await happens('keydown', { key: 'a' });
  assert.equal(seen.now(), 39);
  await q.close();
  // Her history holds her answer and nothing of what it answers: marked over her line, and seen once the owner is at the open conversation, where it stands among the rest.
  fresh();
  hub.set('/api/sessions/l/events', () => ({ events: [stop(40, 'All green.')] }));
  remembers(40, 'All green.');
  seen.is(39);
  const among = await open({ alone: true });
  await wait(50);
  assert.deepEqual([among.text('lys-said'), among.text('lys-unread'), seen.now()], [null, 'New from Lysica', 39]);
  await among.show(createElement(LysicaView, { alone: false }));
  await among.lay('lys-thread', { clientHeight: 400 });
  await wait(50);
  assert.equal(seen.now(), 39, 'nobody was at the page');
  await happens('keydown', { key: 'a' });
  assert.equal(seen.now(), 40);
  await among.show(createElement(LysicaView, { alone: true }));
  assert.equal(among.text('lys-unread'), null, 'folded to her line again: no mark');
  await among.close();
});

test('under a page, or the tray a phone opened over her line, an open microphone is shut with what it took: nothing is sent from where no button is in sight', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'delete the branch' }));
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  remembers(60, 'All green.');
  const p = await open({ alone: true });
  await wait(50);
  await p.tap('lys-mic');
  await wait(300);
  assert.equal(recorder.recording, true);
  await p.show(createElement(LysicaView, { alone: true, covered: true }));
  await wait(300);
  assert.equal(recorder.recording, false);
  assert.deepEqual(calls.filter((c) => /\/(prompt|transcribe)$/.test(c.path)), []);
  await p.close();
});

test('an answer that comes while the owner talks is not read by those words: over her line it stays until words begun after it', async () => {
  hub.set('/api/lysica/transcribe', () => ({ text: 'and check the docs' }));
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  remembers(60, 'All green.');
  const p = await open({ alone: true });
  await wait(50);
  await p.tap('lys-mic');
  await wait(500);
  await says({ t: 'event', event: stop(61, 'The build is broken: shall I roll back?') });
  await wait(200);
  await p.tap('lys-mic');
  await wait(50);
  // Under it the owner's own words, for as long as she has not taken them.
  assert.deepEqual([calls.filter((c) => c.path.endsWith('/prompt')).map((c) => c.body.words), p.text('lys-said'), p.text('lys-going')], [['and check the docs'], 'The build is broken: shall I roll back?', 'On its way to her: and check the docs']);
  await p.tap('lys-mic');
  await wait(200);
  await p.tap('lys-mic');
  await wait(50);
  assert.equal(p.text('lys-said'), null);
  await p.close();
});

test('words she did not take read nothing: her answer is over her line again for the next try', async () => {
  let fate = (_: unknown) => undefined as void;
  hub.set('/api/sessions/l/prompt', () => new Promise((_, no) => { fate = () => no(new Error('she is restarting')); }));
  remembers(70, 'All green.');
  const p = await open({ alone: true });
  await wait(50);
  await says({ t: 'event', event: stop(71, 'Merge it?') });
  await wait(1000);
  await p.fire('lys-input', 'onChange', { target: { value: 'yes' } });
  await p.tap('lys-send');
  assert.equal(p.text('lys-said'), null, 'it gives way to the words on their way');
  fate(null);
  await wait(50);
  assert.deepEqual([p.text('lys-said'), p.props('lys-input').value], ['Merge it?', 'yes']);
  // Sent, and not taken up either.
  hub.set('/api/sessions/l/prompt', () => ({ accepted: false }));
  await p.tap('lys-send');
  assert.deepEqual([p.text('lys-said'), p.props('lys-input').value], ['Merge it?', 'yes']);
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  await p.tap('lys-send');
  assert.equal(p.text('lys-said'), null);
  await p.close();
});

test('E-12: her answer to Fleet\'s note about outside events is not laid over her line, and takes nothing from the one the owner asked for', async () => {
  remembers(140, 'All green.');
  const p = await open({ alone: true });
  await wait(50);
  await says({ t: 'event', event: stop(150, 'Two workers.') });
  await takes(151, OUTSIDE, 'system');
  await says({ t: 'event', event: stop(152, 'A build failed; I noted it.') });
  assert.equal(p.text('lys-said'), 'Two workers.');
  assert.match(p.text('lys-thread') ?? '', /A build failed; I noted it\./);
  await p.close();
});

{
  test('what she offers to be pressed is of her newest words only: once she took anything after them, or works, it is a list, and no tap sends it', async () => {
    hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
    remembers(40, 'All green.');
    /** What the owner asked, by the hub's record: only what answers that is pressed. */
    const asked = { id: 49, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: 'what about the branches?', sentBy: 'human' } };
    const p = await open();
    await wait(50);
    await takes(49, 'what about the branches?', 'human');
    await says({ t: 'event', event: stop(50, OFFER) });
    await wait(600);
    assert.equal(p.text('el-choice'), 'Yes');
    // She works on something else: a tap would wait behind what she says next.
    await says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [{ ...her, state: 'busy' }], events: [asked, stop(50, OFFER)], suggestions: [], hub: null });
    assert.deepEqual([p.text('el-choice'), p.text('el-choices-plain')], [null, 'YesNo']);
    await fleet([asked, stop(50, OFFER)]);
    assert.equal(p.text('el-choice'), 'Yes');
    // Fleet's note, and what she answers to it, which is not laid over her line: the offer over it is of an older answer now.
    await takes(51, OUTSIDE, 'system');
    assert.deepEqual([p.text('el-choice'), p.text('el-choices-plain')], [null, 'YesNo']);
    await says({ t: 'event', event: stop(52, 'A build failed on main. Shall I revert the last merge and push it?') });
    assert.deepEqual([p.text('el-choice'), p.text('el-choices-plain')], [null, 'YesNo']);
    assert.deepEqual(calls.filter((c) => c.path.endsWith('/prompt')), []);
    await p.close();
  });
}

test('a tap on what stands over her line leads to the conversation itself, whichever tab she was last left on: there her answer is read, and only there the mark takes it for seen', async () => {
  // Her history holds her answer and nothing of what it answers: it is marked over her line.
  hub.set('/api/sessions/l/events', () => ({ events: [stop(40, 'All green.')] }));
  remembers(40, 'All green.');
  seen.is(39);
  location.hash = '#/'; // on the canvas, as her line alone only ever stands
  const p = await open({ alone: false });
  await p.tap('lys-tab-her');
  assert.equal(p.text('lys-thread'), null, 'left on her own tab');
  await p.show(createElement(LysicaView, { alone: true }));
  assert.equal(p.text('lys-unread'), 'New from Lysica');
  await press(p, 'Open the conversation');
  await happens('hashchange'); // the browser tells of the address it was led to: there the conversation is the tab again
  await p.show(createElement(LysicaView, { alone: false }));
  assert.deepEqual([location.hash, p.props('lysica-view')['data-tab'], p.text('lys-her')?.includes('All green.'), seen.now()], ['#/lysica', 'chat', true, 40]);
  await p.close();
  // What she answered to the owner, over her line: the same way.
  fresh();
  history();
  remembers(40, 'All green.');
  seen.is(39);
  location.hash = '#/';
  const q = await open({ alone: false });
  await q.tap('lys-tab-her');
  await q.show(createElement(LysicaView, { alone: true }));
  await wait(50);
  assert.equal(q.text('lys-said'), 'All green.');
  await press(q, 'Open the conversation');
  await happens('hashchange');
  await q.show(createElement(LysicaView, { alone: false }));
  assert.deepEqual([location.hash, q.props('lysica-view')['data-tab']], ['#/lysica', 'chat']);
  await q.close();
  // Her earlier conversation could not be read: the mark leads there all the same, and nothing is taken for seen that the page does not show.
  fresh();
  hub.set('/api/sessions/l/events', () => { throw refusal('the hub is busy', 503); });
  remembers(40, 'All green.');
  seen.is(39);
  location.hash = '#/';
  const r = await open({ alone: true });
  await wait(50);
  assert.equal(r.text('lys-unread'), 'New from Lysica');
  await press(r, 'Open the conversation');
  assert.deepEqual([location.hash, seen.now(), r.text('lys-unread')], ['#/lysica', 39, null]);
  await r.close();
});
