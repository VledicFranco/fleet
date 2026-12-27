// Which browser a new session works in (ADR-040 §6): its own unless the owner says otherwise, a profile as before, or one
// picked among the sessions that run on that computer.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { answered } from '../page.testkit.ts';
import { answer, newForm, open, start, starts } from './form.testkit.ts';

beforeEach(newForm);

const live = (id: string, more: object = {}) => ({ id, name: id, nodeId: 'n1', role: 'worker', state: 'busy', cwd: `/w/${id}`, createdAt: `2026-01-0${id.length}T00:00:00Z`, browser: { profile: null }, ...more }) as unknown as SessionInfo;
const started = async (p: Awaited<ReturnType<typeof open>>) => {
  await start(p);
  const body = starts().at(-1)!;
  await answer({ id: 'new', name: 'w' });
  return body;
};

test('every session has a browser of its own unless another is chosen: the form says so and asks the hub for nothing', async () => {
  const p = await open({ sessions: [] });
  await answered();
  assert.equal(p.props('ns-browser-own')['aria-checked'], true);
  assert.match(p.text('ns-browser-hint') ?? '', /A browser of its own.*keeps nothing/);
  assert.equal(p.text('ns-browser-shared'), null, 'nothing to share: the choice is not there');
  assert.equal('browser' in await started(p), false);
  await p.close();
});

test('ADR-040 §6: Shared is offered where a session with a browser of its own runs on the chosen computer, and its host is picked, not typed', async () => {
  const sessions = [live('shop', { browsing: { site: 'example.com', held: false } }), live('mailer'), live('guest', { browser: { profile: null, join: 'shop' } }), live('far', { nodeId: 'n2' }), live('done', { state: 'exited' })];
  const p = await open({ sessions });
  await answered();
  assert.equal(p.text('ns-browser-shared'), 'Shared');
  assert.equal(p.text('ns-browser-hosts'), null, 'not until it is chosen');
  await p.tap('ns-browser-shared');
  assert.equal(p.text('ns-browser-hosts'), 'shop · example.commailer', 'those with a browser of their own on that computer, with where they are');
  assert.equal(p.props('ns-browser-join-shop')['aria-checked'], true, 'the first is chosen: a working default');
  assert.match(p.text('ns-browser-hint') ?? '', /It works in shop's browser on mini: the same tabs and logins/);
  await p.tap('ns-browser-join-mailer');
  assert.deepEqual((await started(p)).browser, { profile: null, join: 'mailer' });
  await p.close();
});

test('ADR-040 §6: opened from a session\'s browser, the form starts with that browser chosen; a host that ended meanwhile stops Start, with the reason', async () => {
  ui.open({ kind: 'new-session', nodeId: 'n1', join: 'shop' });
  const p = await open({ sessions: [live('shop'), live('mailer')], initialNodeId: 'n1' });
  await answered();
  assert.equal(p.props('ns-browser-shared')['aria-checked'], true);
  assert.equal(p.props('ns-browser-join-shop')['aria-checked'], true);
  assert.equal(p.text('ns-why'), null);
  await p.show(null);
  await p.close();
  ui.open({ kind: 'new-session', nodeId: 'n1', join: 'shop' });
  const late = await open({ sessions: [live('shop', { state: 'exited' })], initialNodeId: 'n1' });
  await answered();
  assert.match(late.text('ns-why') ?? '', /no longer runs on that computer/);
  assert.equal(late.props('ns-submit').disabled, true);
  await late.tap('ns-browser-own');
  assert.equal(late.text('ns-why'), null);
  await late.close();
});
