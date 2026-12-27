// A session's browser on the map (W-2 AC-1): a mark and a line while it is open, no picture, and the mark leads to it.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { draw, newPage, withoutStylesheets } from '../page.testkit.ts';
import type { Card } from './scene.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');
const { sceneOf } = await import('./scene.ts');
const { usePane } = await import('../browser/index.ts');
beforeEach(newPage);

const session = (id: string, more: object = {}) => ({ id, name: id, nodeId: 'n', role: 'worker', state: 'busy', cwd: `/w/${id}`, accountId: 'a', createdAt: '2026-01-01T00:00:00Z', lastMessage: 'All green.', browser: { profile: null }, ...more }) as unknown as SessionInfo;
const task = { id: 7, objective: 'Put the prices right', status: 'running', sessionId: 'shop', nodeId: 'n' } as unknown as TaskInfo;
const card = (s: SessionInfo, more: object = {}): Card => ({ id: `s:${s.id}`, rows: 1, tone: 'working', kind: 'session', session: s, account: 'main', suggestions: 0, task: null, domain: null, asks: null, answerWaits: null, ...more });

test('W-2 AC-1: the scene gives a session whose browser is open its line, a guest the name of its host, and one without none', () => {
  const sessions = [session('shop', { browsing: { site: 'example.com', held: false } }), session('helper', { browser: { profile: null, join: 'shop' } }), session('quiet'), session('mine', { browsing: { site: 'example.org', held: true } })];
  const zone = sceneOf({ nodes: [{ id: 'n', name: 'laptop', online: true }] as unknown as NodeInfo[], accounts: [], hub: null, plugins: [], tasks: [], work: sessions, her: null, logins: [], suggestions: new Map() })[0];
  assert.deepEqual(zone.cards.map((c) => (c.kind === 'session' ? [c.session.id, c.browsing] : null)), [['helper', 'in shop\'s browser'], ['mine', 'you hold its browser'], ['quiet', null], ['shop', 'browsing example.com']]);
});

test('W-2 AC-1: a session\'s card shows the mark and the line on one of its two lines; with both taken the mark alone; without a browser open neither', async () => {
  const s = session('shop'), shows = async (c: Card) => {
    const p = await draw(createElement(CardView, { card: c }));
    const got = { mark: p.text('browsing-mark') !== null, mid: p.text('browsing-mark-mid') !== null, line: p.text('browsing'), last: p.text('last-message'), task: p.text(task.objective), says: p.props('card-open')['aria-label'] };
    await p.close();
    return got;
  };
  assert.deepEqual(await shows(card(s)), { mark: false, mid: false, line: null, last: 'All green.', task: null, says: 'shop: working. Open' });
  assert.deepEqual(await shows(card(s, { browsing: 'browsing example.com' })), { mark: true, mid: true, line: 'browsing example.com', last: 'All green.', task: null, says: 'shop: working, browsing example.com. Open' });
  const busy = await shows(card(s, { browsing: 'browsing example.com', task }));
  assert.deepEqual([busy.mark, busy.task, busy.line, busy.last], [true, task.objective, 'browsing example.com', null], 'two lines at most');
  const full = await shows(card(s, { browsing: 'you hold its browser', task, answerWaits: 'words stand in its prompt box' }));
  assert.deepEqual([full.mark, full.mid, full.line, full.last], [true, true, null, null], 'no room for the line: the mark stays, and the pointer says it');
});

test('W-2 AC-1: the mark on a card leads to that session\'s page with its browser open', async () => {
  const s = session('shop', { browsing: { site: 'example.com', held: false } });
  const p = await draw(createElement(CardView, { card: card(s, { browsing: 'browsing example.com' }) }));
  assert.equal(p.props('browsing-mark')['aria-label'], 'shop browsing example.com. Watch its browser');
  await p.tap('browsing-mark');
  await p.close();
  let open = false;
  const Probe = () => { open = usePane(s, [s]).open; return null; };
  const page = await draw(createElement(Probe));
  assert.equal(open, true);
  await page.close();
});
