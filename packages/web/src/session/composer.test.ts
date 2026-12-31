// The box under a session's terminal: on the page of Lysica's own session, what is written there is written to her; and what becomes
// of the owner's words where Claude did not take them.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { followWriting, wordsLost } from '../kit/index.ts';
import { calls, draw, happens, hub, hubSocket, newPage, refusal, wait } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

const view = (s: SessionInfo) => createElement(Composer, { s, asks: null, onGoOn: () => undefined });
beforeEach(async () => { newPage(); const socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens({}); });
afterEach(() => wsManager.stop());

const session = (role: string, name: string) => ({ id: name, name, role, state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z' }) as unknown as SessionInfo;

test('E-12 AC-3: the box on her own session\'s page tells the hub that the owner writes to her; one on a worker\'s does not', async () => {
  for (const [s, told] of [[session('worker', 'api'), 0], [session('supervisor', 'Lysica'), 1]] as const) {
    const p = await draw(view(s));
    await p.fire('composer', 'onChange', { target: { value: 'look at the shop' } });
    assert.equal(calls.filter((c) => c.path === '/api/lysica/writing').length, told, s.name);
    await p.close();
  }
});

test('words that a move to another account took away with its claude are back in the box, before what was written meanwhile, and stay there though that claude had taken them', async () => {
  const s = session('worker', 'api'), took = { ...s, lastPrompt: 'do the thing' };
  let answer = (_: object) => {};
  hub.set('/api/sessions/api/prompt', () => new Promise((is) => { answer = is; }));
  const p = await draw(view(s));
  const send = async (words: string) => { await p.fire('composer', 'onChange', { target: { value: words } }); await p.tap('composer-send'); };
  await send('do the thing');
  assert.equal(p.props('composer').value, '');
  await p.fire('composer', 'onChange', { target: { value: 'and then this' } });
  answer({ accepted: false, cut: true });
  await wait(50);
  await p.show(view(took)); // that it took them can be heard after the answer, or before it
  assert.equal(p.props('composer').value, 'do the thing\nand then this');
  assert.match(p.text('composer-error')!, /moving to another account.*back in the box: send it again once it has moved/);
  await p.tap('composer-send');
  answer({ accepted: true });
  await wait(50);
  assert.deepEqual([p.props('composer').value, p.text('composer-sent'), p.text('composer-error')], ['', null, null], 'sent again, and in');
  await send('do the thing');
  answer({ accepted: false, cut: true });
  await wait(50);
  assert.deepEqual([p.props('composer').value, p.text('composer-error') !== null], ['do the thing', true], 'taken before the answer');
  await p.fire('composer', 'onChange', { target: { value: '' } });
  assert.equal(p.text('composer-error'), null, 'the owner wants it no more: nothing is left to say');
  // Any other that is not confirmed may still be read: it does not come back, to be sent twice, and nothing is left to say once it was.
  for (const [how, said] of [[{ queued: true }, /reads it when it is done/], [{}, /nothing says Claude took it/]] as const) {
    await p.show(view(s));
    await send('do the thing');
    answer({ accepted: false, ...how });
    await wait(50);
    assert.equal(p.props('composer').value, '');
    assert.match(p.text('composer-sent')!, said);
    await p.show(view(took));
    assert.equal(p.text('composer-sent'), null);
  }
  // A login's code is no prompt: it is not kept.
  await p.show(view({ ...s, state: 'gate', gate: 'login' }));
  await send('the code');
  answer({ accepted: false, cut: true });
  await wait(50);
  assert.deepEqual([p.props('composer').value, p.text('composer-sent'), p.text('composer-error')], ['', null, null]);
  await p.close();
});

test('Ctrl+Enter held down is one: words that are refused at once go again only as it is pressed again', async () => {
  hub.set('/api/sessions/api/prompt', () => { throw refusal('it asks something'); });
  const p = await draw(view(session('worker', 'api')));
  const enter = async (repeat: boolean) => { await p.fire('composer', 'onKeyDown', { key: 'Enter', ctrlKey: true, repeat, preventDefault: () => undefined }); await wait(50); };
  const sent = () => calls.filter((c) => c.path === '/api/sessions/api/prompt').length;
  await p.fire('composer', 'onChange', { target: { value: 'at her session' } });
  await enter(false);
  for (let i = 0; i < 5; i++) await enter(true);
  assert.deepEqual([sent(), p.props('composer').value], [1, 'at her session']);
  await enter(false);
  assert.equal(sent(), 2);
  await p.close();
});

test('a session that ends says so for what is being written: with a draft its box is off, without one it goes; the rest of the sentence is no shortcut, however long ago the last letter was', async () => {
  const place = { matches: () => false, contains: () => true }, ends = followWriting();
  for (const how of ['is off', 'goes']) {
    newPage();
    const p = await draw(view(session('worker', 'e1'))), field = { tagName: 'TEXTAREA', isContentEditable: false, isConnected: true, hidden: false, matches: (what: string) => what.startsWith('input, '), closest: () => place };
    await happens('keydown', { target: field, key: 'a' });
    await wait(60_000);
    field.isConnected = false;
    assert.equal(wordsLost(), false);
    if (how === 'is off') await p.show(view({ ...session('worker', 'e1'), state: 'exited' })); else await p.close();
    assert.equal(wordsLost(), true, how);
    if (how === 'is off') await p.close();
    await happens('hashchange', {});
  }
  ends();
});
