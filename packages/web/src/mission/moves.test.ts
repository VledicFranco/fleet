// A session that moves to another account shows on the map for 12 s of looking (H-14): on a page without a browser, whose
// clock and whose owner the test moves.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, seen, wait } from '../page.testkit.ts';
import { usePageShown } from '../kit/index.ts';
import { movesSince, useMoves } from './moves.ts';

beforeEach(newPage);

const on = (accounts: Record<string, string>) => Object.entries(accounts).map(([id, accountId]) => ({ id, accountId }) as unknown as SessionInfo);
/** The map, told which sessions there are and whether a page covers it. */
const Map_ = ({ sessions, open = true }: { sessions: SessionInfo[]; open?: boolean }) => {
  const shown = usePageShown();
  return h('i', { 'data-testid': 'moves' }, useMoves(sessions, shown && open).map((m) => `${m.session}: ${m.from} > ${m.to}`).join(', '));
};

test('H-14 AC-2: a session on another account than the page last had has moved; one the page never had has not', () => {
  const before = new Map([['api', 'work'], ['site', 'work']]);
  assert.deepEqual(movesSince(before, on({ api: 'spare', site: 'work', fresh: 'spare' })), [{ session: 'api', from: 'work', to: 'spare' }]);
  assert.deepEqual(movesSince(new Map(), on({ api: 'spare' })), [], 'the page just opened');
});

test('H-14 AC-2: a move shows for 12 s, and again as long after the next one; from where it was first to where it is, and not at all once it is back', async () => {
  const at = (accounts: Record<string, string>) => p.show(h(Map_, { sessions: on(accounts) }));
  const p = await draw(h(Map_, { sessions: [] }));
  await at({ api: 'work', site: 'work' });
  assert.equal(p.text('moves'), '', 'what the page learns as it opens is no move');
  await at({ api: 'spare', site: 'work' });
  assert.equal(p.text('moves'), 'api: work > spare');
  await wait(11_000);
  await at({ api: 'third', site: 'spare' });
  assert.equal(p.text('moves'), 'api: work > third, site: work > spare');
  await wait(11_900);
  assert.notEqual(p.text('moves'), '', '12 s from the last one, for all');
  await wait(200);
  assert.equal(p.text('moves'), '');
  await at({ api: 'work', site: 'spare' });
  await at({ api: 'third', site: 'spare' });
  assert.equal(p.text('moves'), '', 'back where it was: nothing moved');
  await p.close();
});

test('H-14 AC-2: a move waits for the owner: the 12 s run only while the map can be seen, and a session the hub left out for a moment is still known', async () => {
  const at = (accounts: Record<string, string>, open = true) => p.show(h(Map_, { sessions: on(accounts), open }));
  const p = await draw(h(Map_, { sessions: on({ api: 'work' }) }));
  await seen(false);
  await at({});
  await at({ api: 'spare' });
  await wait(60_000);
  assert.equal(p.text('moves'), 'api: work > spare', 'the phone was in a pocket');
  await seen(true);
  await wait(6000);
  await at({ api: 'spare' }, false);
  await wait(60_000);
  assert.equal(p.text('moves'), 'api: work > spare', 'a page was open over the map');
  await at({ api: 'spare' });
  await wait(11_900);
  assert.equal(p.text('moves'), 'api: work > spare', 'the owner came back: 12 s again');
  await wait(200);
  assert.equal(p.text('moves'), '');
  await p.close();
});
