// What a session's card has room for. It is one row of the canvas high, always: beside its name and its line two more lines
// fit (mission.css, `.mc-task`), and a third would squash them all.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { HubInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { draw, newPage, withoutStylesheets } from '../page.testkit.ts';
import type { Card } from './scene.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');
beforeEach(newPage);

const session = (more: object) => ({ id: 's1', name: 'shop', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w/shop', createdAt: '2026-01-01T00:00:00Z', lastMessage: 'All green.', ...more }) as unknown as SessionInfo;
const task = { id: 7, objective: 'Put the prices right', status: 'running', sessionId: 's1', nodeId: 'n' } as unknown as TaskInfo;
const LIMIT = 'You\'ve hit your weekly limit · resets Dec 16 at 10pm';

for (const [name, has, shows] of [
  ['nothing besides', {}, [null, null, 'All green.']],
  ['a task', { task }, ['Put the prices right', null, 'All green.']],
  ['an answer that waits', { answerWaits: 'words stand in its prompt box' }, [null, 'Your answer waits: words stand in its prompt box', 'All green.']],
  ['out of usage', { limited: true }, [null, null, LIMIT]],
  ['a task, out of usage', { task, limited: true }, ['Put the prices right', null, null]],
  ['an answer that waits, out of usage', { answerWaits: 'words stand in its prompt box', limited: true }, [null, 'Your answer waits: words stand in its prompt box', null]],
  ['a task and an answer that waits', { task, answerWaits: 'words stand in its prompt box' }, ['Put the prices right', 'Your answer waits: words stand in its prompt box', null]],
  ['a task and an answer that waits, out of usage', { task, answerWaits: 'words stand in its prompt box', limited: true }, ['Put the prices right', 'Your answer waits: words stand in its prompt box', null]],
] as Array<[string, { task?: TaskInfo; answerWaits?: string; limited?: true }, Array<string | null>]>) {
  test(`a session's card shows two lines at most under its folder and account: ${name}`, async () => {
    const card: Card = { id: 's:s1', rows: 1, tone: has.limited ? 'needs-you' : 'quiet', kind: 'session', session: session(has.limited ? { state: 'limited', limitHit: { at: '2026-01-01T00:00:00Z', message: LIMIT } } : {}),
      account: 'main', suggestions: 0, task: has.task ?? null, domain: null, asks: null, answerWaits: has.answerWaits ?? null };
    const p = await draw(createElement(CardView, { card }));
    assert.deepEqual([p.text(task.objective), p.text('answer-waits'), p.text('last-message')], shows);
    if (has.limited) assert.equal(p.text('state-badge'), 'out of usage', 'what it needs is said beside its name');
    await p.close();
  });
}

test('beside the sign that it needs the owner a session\'s card says for what, whatever it is doing besides; on a computer that is away only that nothing is known', async () => {
  const says = async (state: string, tone: 'needs-you' | 'unknown', more: { suggestions?: number; asks?: string }) => {
    const card: Card = { id: 's:s1', rows: 1, tone, kind: 'session', session: session({ state }), account: 'main', suggestions: 0, task: null, domain: null, asks: null, answerWaits: null, ...more };
    const p = await draw(createElement(CardView, { card })), said = p.text('state-badge');
    await p.close();
    return said;
  };
  for (const state of ['idle', 'busy']) {
    assert.equal(await says(state, 'needs-you', { suggestions: 1 }), 'has a suggestion', state);
    assert.equal(await says(state, 'needs-you', { suggestions: 1, asks: 'Put it online?' }), 'asks you', state);
    assert.equal(await says(state, 'unknown', { suggestions: 1 }), 'not known', state);
  }
});

test('Fleet\'s card claims no more than is known: a computer that its owner updates by hand is not said to be up to date', async () => {
  const says = async (behind: number, own: number) => {
    const card: Card = { id: 'release', rows: 1, tone: 'quiet', kind: 'release', hub: { release: 'b'.repeat(40), releasing: false, rollout: null } as unknown as HubInfo, behind, own };
    const p = await draw(createElement(CardView, { card })), said = p.text('release-card');
    await p.close();
    return said;
  };
  assert.match((await says(0, 0))!, /up to date$/);
  assert.match((await says(0, 1))!, /up to date, 1 updated by hand$/);
  assert.match((await says(2, 1))!, /2 behind$/);
});
