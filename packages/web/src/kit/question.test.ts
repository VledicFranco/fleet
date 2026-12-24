// A question in a panel, over time (UX.md rule 2): a tap meant for one question never answers the next.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { errorText, post, ui, wsManager as store } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, put, refusal, wait, type Drawn } from '../page.testkit.ts';
import { useQuestion } from './question.ts';
import { AnswerButton } from './widgets.tsx';

const asks = (summary: string, at: string) => ({ id: 's', nodeId: 'n', createdAt: '2026-01-01T00:00:00Z', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary, at } }) as unknown as SessionInfo;
const first = asks('npm test', '2026-01-01T00:00:01Z'), second = asks('rm -rf build', '2026-01-01T00:00:02Z');
const sent = () => calls.map((c) => (c.body.asked as { summary: string }).summary);

function Panel({ s }: { s: SessionInfo | null }) {
  const q = useQuestion(s);
  return q && createElement('div', { 'data-testid': q.gone ? 'gone' : 'asks' }, q.asked?.summary, createElement(AnswerButton, { ...q.press(1), 'data-testid': 'yes' }));
}
const view = (s: SessionInfo | null) => createElement(Panel, { s });
beforeEach(newPage);

test('an answered question stays 0.9 s, off, and the next takes no tap for a moment more', async () => {
  const p = await draw(view(first));
  await p.tap('yes');
  assert.deepEqual(sent(), [], 'it just came, where something else may have been tapped');
  await wait(500);
  await p.tap('yes');
  assert.deepEqual([sent(), p.text('gone')], [['npm test'], 'npm test'], 'off from the tap on');
  await p.tap('yes');
  await wait(150);
  await p.show(view(null));
  await wait(150);
  await p.show(view(second));
  // The first went at 150 ms: it stands there until 1050, and the second is held until 1500.
  for (let at = 300; at < 1500; at += 100) {
    await p.tap('yes');
    assert.deepEqual(sent(), ['npm test'], `a tap ${at} ms after the first`);
    assert.deepEqual([p.text('gone'), p.text('asks')], at < 1050 ? ['npm test', null] : [null, 'rm -rf build'], `${at} ms`);
    await wait(100);
  }
  await wait(50);
  await p.tap('yes');
  assert.deepEqual(sent(), ['npm test', 'rm -rf build'], 'read, and then answered');
  await p.close();
});

test('while the hub is out of reach nothing can be answered, in a panel opened then too, and it can again once it is back', async () => {
  let live!: { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void };
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { live = this as unknown as typeof live; } send() { /* a hub that listens */ } close() { /* gone */ } });
  const off = (d: Drawn) => d.props('yes').disabled;
  await wait(10); // the page's clock starts at 0, which reads as never
  store.start();
  const p = await draw(view(first));
  try {
    await act(async () => { live.onopen(); live.onmessage({ data: JSON.stringify({ t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [] }) }); });
    await wait(500);
    assert.equal(off(p), false);
    await act(async () => live.onclose({ code: 1006 }));
    assert.equal(off(p), false, 'a release hands over in less than a moment');
    await wait(1600);
    assert.equal(off(p), true);
    const later = await draw(view(second));
    assert.equal(off(later), true, 'opened while it is away: known from the start');
    await later.close();
    await act(async () => { live.onopen(); });
    assert.equal(off(p), false);
  } finally { store.stop(); await p.close(); }
});

test('no answer at all is said as that, and what the hub refuses in its own words', async () => {
  const says = async (r: () => unknown) => { put('fetch', async () => r()); return post('/api/x').then(() => '', errorText); };
  const was = globalThis.fetch;
  try {
    for (const words of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) assert.equal(await says(() => { throw new TypeError(words); }), 'Fleet is out of reach: nothing came back.', words);
    assert.equal(await says(() => new Response('<h1>502</h1>', { status: 502, statusText: 'Bad Gateway' })), 'Fleet is out of reach: nothing came back.', 'a proxy before a hub that is down');
    assert.equal(await says(() => new Response(JSON.stringify({ error: 'its computer is away' }), { status: 503 })), 'its computer is away');
  } finally { put('fetch', was); }
});

test('an answer that is refused says why and can be given again; one that changes nothing can, after a while', async () => {
  hub.set('/api/sessions/s/answer', () => { throw new Error('its computer is away'); });
  const p = await draw(view(first));
  await wait(500);
  await p.tap('yes');
  assert.deepEqual([p.text('asks'), ui.get().toasts.at(-1)?.title, ui.get().toasts.at(-1)?.body], ['npm test', 'Your answer did not go through', 'its computer is away']);
  await p.tap('yes');
  assert.equal(ui.get().toasts.filter((x) => x.body === 'its computer is away').length, 1, 'said again, it stands there once');
  hub.clear();
  await p.tap('yes');
  await wait(1000);
  await p.tap('yes');
  assert.deepEqual([sent().length, p.text('gone')], [3, 'npm test']);
  await wait(1100);
  await p.tap('yes');
  assert.equal(sent().length, 4);
  await p.close();
});

test('an answer whose reply was lost says nothing once its question goes, and that it is still asked when it stays', async () => {
  const socket = hubSocket();
  await wait(10);
  store.start();
  const p = await draw(view(first)), said = () => ui.get().toasts.filter((x) => /still asked/.test(x.body ?? '')).length;
  try {
    const nodes = [{ id: 'n', online: true }];
    await socket.opens({ nodes, sessions: [first] });
    await wait(500);
    hub.set('/api/sessions/s/answer', () => { throw new TypeError('Failed to fetch'); });
    await p.tap('yes');
    await socket.gone();
    await wait(1000);
    await socket.opens({ nodes, sessions: [{ ...first, state: 'busy', pendingPermission: null }] });
    await p.show(view(null));
    await wait(7000);
    assert.equal(ui.get().toasts.filter((x) => /nothing came back/.test(x.body ?? '')).length + said(), 0);
    await socket.says({ t: 'session', session: second });
    await p.show(view(second));
    await wait(1000);
    await p.tap('yes');
    await wait(7000);
    assert.equal(said(), 1);
  } finally { store.stop(); await p.close(); }
});

test('nor does the hub know what became of an answer where it lost the session\'s computer over it, or never heard back from it: that is not told as failed either, unless it is still asked', async () => {
  const socket = hubSocket(), nodes = [{ id: 'n', online: true }];
  await wait(10);
  store.start();
  for (const [status, error] of [[503, 'node disconnected'], [504, 'node rpc session.answer timed out']] as const) {
    for (const counted of [true, false]) {
      const p = await draw(view(first)), before = ui.get().toasts.length;
      try {
        await socket.opens({ nodes, sessions: [first] });
        await wait(500);
        hub.set('/api/sessions/s/answer', () => { throw refusal(error, status); });
        await p.tap('yes');
        await wait(1000);
        assert.equal(ui.get().toasts.length, before, 'nobody can tell yet');
        if (counted) await socket.says({ t: 'session', session: { ...first, state: 'busy', pendingPermission: null } });
        await wait(6000);
        const told = ui.get().toasts.slice(before).map((x) => [x.title, x.body]);
        assert.deepEqual(told, counted ? [] : [['Your answer did not go through', 'No answer came back, and it is still asked: answer again.']], `${error}, ${counted ? 'counted' : 'still asked'}`);
      } finally { for (const x of ui.get().toasts) ui.dismiss(x.id); await p.close(); }
    }
  }
  store.stop();
});
