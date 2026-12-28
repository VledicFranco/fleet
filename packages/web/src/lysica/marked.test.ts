// The mark over her line («New from Lysica», UX.md rule 10) and what counts as seen hold back until they know enough (A-25, ADR-041; over.ts): one test for each thing they wait for. Which of
// her replies are marked, and what the mark leads to: said.test.ts, leads.test.ts; which are laid over the line instead: over.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { TASKS_NOTE } from '@fleet/protocol/browser';
import { loadSaved, wsManager } from '../data/index.ts';
import { answered, draw, happens, hub, seen as looked, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { fresh, her, open, OUTSIDE, press, says, socket, stop, takes } from './pane.testkit.ts';

const AT = '2026-01-01T00:00:00Z', NOTE = `${TASKS_NOTE.begins}\n- task 4: solved, 1 try\n${TASKS_NOTE.ends}`, NEW = 'New from Lysica';
const seen = { is: (id: number) => localStorage.setItem('fleet.lysica.seen', String(id)), now: () => Number(localStorage.getItem('fleet.lysica.seen')) };
const log = (note: string) => [{ id: 44, at: AT, kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt: note, sentBy: 'system' } }, stop(45, 'A build failed on main.')];
const status = (endedWork: object[] = []) => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: 45, at: AT, text: 'A build failed on main.' }, endedWork });
/** Her newest reply is one nobody asked for, and no device has shown it. */
const holds = () => { hub.set('/api/lysica', () => status()); hub.set('/api/sessions/l/events', () => ({ events: log(OUTSIDE) })); seen.is(39); };

beforeEach(fresh);

test('a page that is out of sight marks nothing, and one that comes back only once the hub has said what another device showed meanwhile', async () => {
  holds();
  await looked(false);
  const p = await open({ alone: true });
  await wait(50);
  assert.equal(p.text('lys-unread'), null);
  let tells = () => undefined as void;
  hub.set('/api/state', () => new Promise((yes) => { tells = () => yes({ values: { 'lysica.seen': 39 } }); }));
  await looked(true);
  await answered();
  assert.equal(p.text('lys-unread'), null, 'the hub has not answered');
  tells();
  await answered();
  assert.equal(p.text('lys-unread'), NEW);
  await p.close();
});

test('while her earlier conversation is on its way nothing is marked: it may hold what her reply answers, and then that is laid over the line', async () => {
  holds();
  let come = (_: object[]) => undefined as void;
  hub.set('/api/sessions/l/events', () => new Promise((yes) => { come = (events) => yes({ events }); }));
  const p = await open({ alone: true });
  await wait(1000);
  assert.deepEqual([p.text('lys-unread'), p.text('lys-said')], [null, null]);
  come(log(OUTSIDE));
  await answered();
  assert.equal(p.text('lys-unread'), NEW);
  await p.close();
});

test('before the hub has said what is of ended work nothing is marked: such a sentence of an earlier session looks like one nobody asked for', async () => {
  holds();
  let tells = () => undefined as void;
  hub.set('/api/lysica', () => new Promise((yes) => { tells = () => yes(status([{ id: 45, at: AT, text: 'The login page is done.', tasks: [4] }])); }));
  const p = await open({ alone: true });
  await wait(1000);
  assert.deepEqual([p.text('lys-unread'), p.text('lys-said'), seen.now()], [null, null, 39]);
  tells();
  await answered();
  assert.deepEqual([p.text('lys-unread'), p.text('lys-said')], [null, 'The login page is done.']);
  await p.close();
});

test('A-25 AC-8: nothing over her line counts as seen before the hub has said all that waits for the owner: a question that comes last folds over it and leaves the words fewer lines', async () => {
  holds();
  hub.set('/api/lysica', () => status([{ id: 45, at: AT, text: 'The login page is done.', tasks: [4] }]));
  await loadSaved();
  wsManager.start();
  await act(async () => { socket.onopen(); });
  await says({ t: 'fleet', nodes: [], accounts: [], sessions: [her], events: [], suggestions: [], hub: null });
  const p = await draw(createElement(LysicaView, { alone: true }));
  await wait(50);
  assert.deepEqual([p.text('lys-said'), seen.now()], ['The login page is done.', 39], 'it stands there, and what else waits is still to come');
  await says({ t: 'pong' });
  await wait(50);
  assert.deepEqual([p.text('lys-said'), seen.now()], ['The login page is done.', 45]);
  await p.close();
});

test('under a page or a dialog nothing is marked: the mark stands there once that is closed', async () => {
  for (const over of [{ covered: true }, { behind: true }]) {
    fresh();
    holds();
    const p = await open({ alone: true, ...over });
    await wait(1000);
    assert.equal(p.text('lys-unread'), null);
    await p.show(createElement(LysicaView, { alone: true }));
    assert.equal(p.text('lys-unread'), NEW);
    await p.close();
  }
});

test('the mark takes no tap that was on its way as it came: closed by one, her reply would count as seen though nobody saw it', async () => {
  holds();
  location.hash = '#/';
  const p = await open({ alone: true });
  await wait(50);
  await p.tap('lys-unread-close');
  await p.tap('Open the conversation');
  assert.deepEqual([p.text('lys-unread'), location.hash, seen.now()], [NEW, '#/', 39]);
  await press(p, 'lys-unread-close');
  assert.deepEqual([p.text('lys-unread'), seen.now()], [null, 45]);
  await p.close();
});

test('A-25 AC-8: a key pressed before she said it is no sign that somebody is at the page now: each reply waits for one of its own', async () => {
  holds();
  const p = await open({ alone: false });
  await wait(50);
  await p.lay('lys-thread', { clientHeight: 400 });
  await happens('keydown', { key: 'a' });
  assert.equal(seen.now(), 45);
  await takes(46, NOTE, 'system');
  await says({ t: 'event', event: stop(47, 'The shop is done too.') });
  await answered();
  await wait(1000);
  assert.equal(seen.now(), 45, 'they went for coffee');
  await happens('pointerdown');
  assert.equal(seen.now(), 47);
  await p.close();
});

test('a number of a log that the hub has no more is not kept as the newest reply seen: what she says next would be hidden behind it', async () => {
  holds();
  seen.is(80);
  const p = await open({ alone: true });
  await wait(50);
  assert.deepEqual([seen.now(), p.text('lys-unread')], [45, null]);
  await takes(46, OUTSIDE, 'system');
  await says({ t: 'event', event: stop(47, 'And one more.') });
  assert.equal(p.text('lys-unread'), NEW);
  await p.close();
});
