// A question in a panel, over time (UX.md rule 2): a tap meant for one question never answers the next.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { calls, draw, hub, newPage, wait } from '../page.testkit.ts';
import { useQuestion } from './question.ts';
import { AnswerButton } from './widgets.tsx';

const asks = (summary: string, at: string) => ({ id: 's', createdAt: '2026-01-01T00:00:00Z', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary, at } }) as unknown as SessionInfo;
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

test('an answer that is refused says why and can be given again; one that changes nothing can, after a while', async () => {
  hub.set('/api/sessions/s/answer', () => { throw new Error('its computer is away'); });
  const p = await draw(view(first));
  await wait(500);
  await p.tap('yes');
  assert.deepEqual([p.text('asks'), ui.get().toasts.at(-1)?.body], ['npm test', 'its computer is away']);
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
