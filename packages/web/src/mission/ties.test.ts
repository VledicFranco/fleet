// What ties a session to its account in words, on the cards as the page draws them (H-14): the account on the session, how
// much of it is used on the account, and which computer's it is where two have the same name.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo, Usage } from '@fleet/protocol';
import { draw, newPage, wait, withoutStylesheets } from '../page.testkit.ts';
import { onAccount, sceneOf, type Card } from './scene.ts';
import { usageLine, usageNow } from '../kit/index.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');
beforeEach(newPage);

/** The page's clock starts at 0 (page.testkit). */
const after = (ms: number) => new Date(ms).toISOString();
const node = (id: string) => ({ id, name: id, online: true }) as unknown as NodeInfo;
const account = (name: string, nodeId: string, usage: Partial<Usage> | null, status: AccountInfo['status'] = 'ready') => ({ id: `${nodeId}-${name}`, name, nodeId, status, usage }) as unknown as AccountInfo;
const session = (id: string, nodeId: string, accountId: string) => ({ id, name: id, nodeId, accountId, role: 'worker', state: 'idle', cwd: `/w/${id}`, createdAt: after(0) }) as unknown as SessionInfo;
const cardsOf = (accounts: AccountInfo[], work: SessionInfo[] = [], moves: Array<{ session: string; from: string; to: string }> = []): Card[] => sceneOf({
  nodes: [node('laptop'), node('desk')], accounts, hub: null, plugins: [], tasks: [], work, her: null, logins: [], suggestions: new Map(), moves,
}).flatMap((z) => z.cards).filter((c) => c.kind === 'session' || c.kind === 'account');

/** What a card says, all of its faces one after another, and what is heard of it. */
async function said(card: Card): Promise<{ words: string; heard: string }> {
  const p = await draw(createElement(CardView, { card }));
  const id = card.kind === 'session' ? `session-card-${card.session.name}` : card.kind === 'account' ? `account-card-${card.account.name}` : '';
  const at = { words: p.text(id) ?? '', heard: String(p.props('card-open')['aria-label']) };
  await p.close();
  return at;
}

test('H-14 AC-1: from mid-way a session says its account, and an account what is used of both its limits, each at its level, and when that was read', async () => {
  const accounts = [account('personal', 'laptop', { weekPct: 38, sessionPct: 12 }), account('work', 'laptop', { weekPct: 71, sessionPct: 95.4 })];
  const [api, personal, work] = cardsOf(accounts, [session('api', 'laptop', 'laptop-work')]);
  assert.match((await said(api)).words, /^apiwork/, 'the first face, its name and then its account');
  assert.match((await said(personal)).words, /^personalWeek 38%5 h 12%/);
  assert.match((await said(work)).words, /^workWeek 71%5 h 95%/);
  assert.equal((await said(work)).heard, 'work: Week 71% used, 5 h 95% used, near its limit. Open');
  const [read] = cardsOf([account('personal', 'laptop', { weekPct: 38, observedAt: after(-240_000) })]);
  assert.match((await said(read)).words, /^personalWeek 38%5 h —read 4m ago/);
  assert.equal((await said(read)).heard, 'personal: Week 38% used, read 4m ago. Open');
  const two = cardsOf([account('p', 'laptop', { weekPct: 38, observedAt: after(-240_000) }), account('p', 'server', null)]);
  assert.equal((await said(two[0])).words.split('read 4m ago').length - 1, 1, 'from near its head has the name and whose it is, and no room for more');
  const [spent, out, fresh] = cardsOf([account('a', 'laptop', { weekPct: 100, observedAt: after(-60_000) }, 'depleted'), account('b', 'laptop', { weekPct: 10 }, 'needs-login'), account('c', 'laptop', null)]);
  assert.deepEqual([(await said(spent)).heard, (await said(out)).heard, (await said(fresh)).heard], ['a: out of usage, Week 100% used, read 1m ago. Open', 'b: needs a login. Open', 'c: not measured. Open']);
  assert.match((await said(spent)).words, /^aWeek 100%5 h —out of usage/);
  assert.match((await said(out)).words, /^bneeds a login/, 'no figure where nobody is logged in');
  assert.match((await said(fresh)).words, /^cWeek —5 h —not measured/);
});

test('H-14 AC-1: an account never says a figure that is over, nor a zero nobody read', async () => {
  const says = (usage: Partial<Usage> | null, status: AccountInfo['status'] = 'ready', now = 0) => usageLine(account('a', 'laptop', usage, status), now);
  assert.equal(says(null), 'not measured', 'a new account');
  assert.equal(says({ weekPct: 40, sessionPct: 100 }), 'Week 40% used', 'it was out of usage and is back: the 100% is from before');
  assert.equal(says({ weekPct: 100, sessionPct: 100 }), 'not measured');
  assert.equal(says({ weekPct: 100, sessionPct: 100 }, 'depleted'), 'out of usage');
  assert.equal(says({ weekPct: 10 }, 'needs-login'), 'needs a login');
  assert.equal(says({ weekPct: 0, sessionPct: 0 }), 'Week 0% used', 'read, and none of it used');
  const reset = { weekPct: 40, sessionPct: 90, sessionResetsAt: after(60_000), weekResetsAt: after(3_600_000) };
  assert.deepEqual([says(reset), says(reset, 'ready', 60_000)], ['5 h 90% used', 'Week 40% used'], 'its five hours started again');
  assert.deepEqual(usageNow(account('a', 'laptop', reset), 60_000), { week: 40, fiveHours: null }, 'from near too');
  // The card says it by itself, without a word from the hub.
  const p = await draw(createElement(CardView, { card: cardsOf([account('a', 'laptop', reset)])[0] }));
  assert.match(p.text('account-card-a') ?? '', /^aWeek 40%5 h 90%/);
  await wait(90_000);
  assert.match(p.text('account-card-a') ?? '', /^aWeek 40%5 h —/);
  await p.close();
});

test('H-14 AC-1: a figure read after the last reset that is known is said, until its own window is over', async () => {
  const HOUR = 3_600_000, says = (usage: Partial<Usage>, hours: number) => usageLine(account('a', 'laptop', usage), hours * HOUR);
  // The statusline said the five hours start again at 1 h; the account idled, and its usage was checked at 3 h, which reads no time of a reset.
  const checked: Partial<Usage> = { source: 'probe', observedAt: after(3 * HOUR), sessionPct: 85, weekPct: 41 };
  const older = { ...checked, sessionResetsAt: after(HOUR), weekResetsAt: after(2 * HOUR) };
  for (const [node, usage] of [['this node', checked], ['one from before, which leaves the old times beside it', older]] as const) {
    assert.deepEqual([3, 7.9, 8, 170.9, 171].map((h) => says(usage, h)), ['5 h 85% used', '5 h 85% used', 'Week 41% used', 'Week 41% used', 'not measured'], node);
  }
  assert.equal(says({ ...older, source: 'statusline' }, 3), 'not measured', 'a statusline says each figure with its reset: that one is of the window before');
  const p = await draw(createElement(CardView, { card: cardsOf([account('a', 'laptop', { ...checked, observedAt: after(0) })])[0] }));
  assert.match(p.text('account-card-a') ?? '', /^aWeek 41%5 h 85%.*5 h85%/);
  await p.close();
});

test('H-14 AC-1: where two computers have an account of one name, each says whose it is, and so does Lysica; one with a name of its own does not', async () => {
  const accounts = [account('personal', 'desk', { weekPct: 40 }), account('personal', 'laptop', { weekPct: 38 }), account('spare', 'laptop', { weekPct: 4 })];
  const [desk, laptop, spare] = cardsOf(accounts);
  assert.deepEqual([(await said(desk)).heard, (await said(laptop)).heard, (await said(spare)).heard], ['personal: on desk, Week 40% used. Open', 'personal: on laptop, Week 38% used. Open', 'spare: Week 4% used. Open']);
  assert.match((await said(laptop)).words, /^personalWeek 38%5 h —.* · on laptop/, 'from mid-way too');
  const nodes = [node('laptop'), node('desk')], her = (id: string) => onAccount(session('her', 'laptop', id), accounts, [], nodes);
  assert.deepEqual([her('laptop-personal'), her('laptop-spare')], [{ account: 'personal on laptop' }, { account: 'spare' }]);
});

test('H-14 AC-2: while its move shows, a session\'s card says from which account to which, at both distances; not from one that was removed since', async () => {
  const accounts = [account('spare', 'laptop', null), account('work', 'laptop', null)];
  const api = session('api', 'laptop', 'laptop-spare');
  const moved = await said(cardsOf(accounts, [api], [{ session: 'api', from: 'laptop-work', to: 'laptop-spare' }])[0]);
  assert.equal(moved.words.split('work→spare').length, 3, moved.words);
  const gone = await said(cardsOf(accounts.slice(0, 1), [api], [{ session: 'api', from: 'laptop-work', to: 'laptop-spare' }])[0]);
  assert.doesNotMatch(gone.words, /→/);
  assert.match(gone.words, /^apispare/);
});
