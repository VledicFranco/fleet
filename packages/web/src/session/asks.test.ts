// What a session asks above its terminal, over time (UX.md rule 2): nothing that comes by itself takes the tap that was on
// its way to something else, and a suggestion that was answered does not hand its place to the next under a second tap.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo, Suggestion } from '@fleet/protocol';
import { calls, draw, newPage, wait } from '../page.testkit.ts';
import { Asks } from './Asks.tsx';

const session = (over: object) => ({ id: 's', name: 'api', cwd: '/w/api', accountId: 'a', role: 'worker', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
const busy = session({ state: 'busy' }), idle = session({ state: 'idle' });
const asking = session({ state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'npm test', at: '1' } });
const suggestion = (id: number, status = 'pending') => ({ id, sessionId: 's', text: `step ${id}`, status, createdAt: '' }) as unknown as Suggestion;
const view = (s: SessionInfo, ...suggestions: Suggestion[]) => createElement(Asks, { s, online: true, node: 'desk', account: 'main', others: 1, suggestions, asks: null });
const sent = () => calls.map((c) => c.path.replace('/api/', ''));
beforeEach(newPage);

for (const [what, s, button, does] of [
  ['to trust its folder', session({ state: 'gate', gate: 'trust' }), 'trust-folder', 'sessions/s/trust'],
  ['to trust its folder, where no ends it', session({ state: 'gate', gate: 'trust' }), 'trust-refuse', 'sessions/s'],
  ['another account', session({ state: 'limited' }), 'limit-handoff', 'sessions/s/handoff'],
  ['a permission', asking, 'perm-1', 'sessions/s/answer'],
] as const) {
  test(`it comes to ask for ${what} under a finger: that tap answers nothing, and one made after reading does`, async () => {
    const p = await draw(view(busy));
    await wait(1000);
    await p.show(view(s));
    await wait(100);
    await p.tap(button);
    assert.deepEqual(sent(), []);
    await wait(400);
    await p.tap(button);
    assert.deepEqual(sent(), [does]);
    await p.close();
  });
}

for (const [button, does] of [['suggestion-dismiss', 'dismiss'], ['suggestion-accept', 'accept']] as const) {
  test(`two suggestions, and a second tap on «${does}»: the next one, unread, is not answered with it`, async () => {
    const p = await draw(view(idle, suggestion(1), suggestion(2)));
    await wait(500);
    await p.tap(button);
    await wait(100);
    await p.show(view(idle, suggestion(2)));
    // A finger finds the answered one there, off, until 1000 ms; then the second moves up, and is held until 1450.
    for (let at = 100; at < 1400; at += 100) {
      await p.tap(button);
      assert.deepEqual(sent(), [`suggestions/1/${does}`], `a tap ${at} ms after the first`);
      await wait(100);
    }
    await wait(100);
    await p.tap(button);
    assert.deepEqual(sent(), [`suggestions/1/${does}`, `suggestions/2/${does}`]);
    await p.close();
  });
}

test('a permission answered, and the suggestion that takes its place: a second tap sends nothing', async () => {
  const p = await draw(view(asking, suggestion(1)));
  await wait(500);
  await p.tap('perm-1');
  await wait(100);
  await p.show(view(busy, suggestion(1)));
  await wait(920);
  assert.equal(p.text('perm-1'), null);
  await p.tap('suggestion-accept');
  assert.deepEqual(sent(), ['sessions/s/answer']);
  await wait(460);
  await p.tap('suggestion-accept');
  assert.deepEqual(sent(), ['sessions/s/answer', 'suggestions/1/accept']);
  await p.close();
});

test('a website it wants to reach is named, with what the yes that stops the asking is for', async () => {
  const p = await draw(view(session({ state: 'awaiting-permission', pendingPermission: { tool: 'the network', summary: 'files.example.com', always: 'Yes, and don\'t ask again for files.example.com', at: '1' } })));
  assert.equal(p.text('perm-asked'), 'Wants to reach files.example.com\nThe yes that stops asking: «Yes, and don\'t ask again for files.example.com»');
  await p.close();
});
