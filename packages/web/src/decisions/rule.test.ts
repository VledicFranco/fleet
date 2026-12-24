// A rule the owner is offered from an answer they gave (H-10): last in the tray, counted by nothing, granted by the words they read.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { RuleOffer, SessionInfo } from '@fleet/protocol';
import { ui, wsManager as store } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, sentTwice, wait } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { waitingCount } from './decide.ts';
import { decide } from './decide.testkit.ts';

const WORDS = 'Without asking you, end any worker of The bakery, one you started too, once it has done nothing for 24 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';
const offer: RuleOffer = { id: 'c1', words: WORDS, until: '2026-01-02T00:00:00Z' };
const asks = { id: 'api', name: 'api', nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:01Z', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls' } } as unknown as SessionInfo;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
const items = (offers: RuleOffer[], sessions: SessionInfo[] = []) => decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], offers });
const tray = (offers: RuleOffer[], how: { sheet?: boolean; open?: boolean; elsewhere?: boolean } = {}, sessions: SessionInfo[] = []) => { const all = items(offers, sessions); return createElement(Decisions, { items: all, count: waitingCount(all, []), lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts, ...how }); };
beforeEach(newPage);

test('H-10 AC-1: the owner is offered the rule in its whole words, with a yes and a «Not now», behind everything that waits, and it is no thing that needs them', () => {
  const all = items([offer], [asks]);
  assert.deepEqual(all.map((d) => d.kind), ['permission', 'rule']);
  const out = { ...asks, id: 'out', state: 'limited', accountId: 'a', pendingPermission: undefined } as unknown as SessionInfo, stuck = items([offer], [out]);
  assert.deepEqual(stuck.map((d) => [d.kind, d.stuck]), [['limited', 'waits'], ['rule', undefined]], 'also what nothing helps now');
  assert.deepEqual([all[1].what, all[1].options.map((o) => [o.label, o.primary === true, o.rule])], [WORDS, [['Make it a rule', true, { id: 'c1', words: WORDS }], ['Not now', false, { id: 'c1', words: WORDS }]]]);
  assert.match(all[1].effect ?? '', /take it back at any time/);
  assert.deepEqual([waitingCount(all, []), waitingCount(items([offer]), [])], [1, 0]);
});

test('H-10 AC-1: a tap grants the rule by the very words on the page, or says not now, and a refusal is said', async () => {
  for (const [tap, body] of [['rule-grant', { grant: true, words: WORDS }], ['rule-decline', { grant: false }]] as const) {
    newPage();
    const p = await draw(tray([offer]));
    assert.ok(p.text('decision-rule')?.includes(WORDS));
    assert.match(p.text('needs-you-toggle') ?? '', /^Nothing needs you$/);
    await wait(500);
    await p.tap(tap);
    assert.deepEqual(calls.map(({ path, body: { mark, ...rest } }) => [path, rest, typeof mark]), [['/api/cards/c1/rule', body, 'string']]);
    await p.close();
  }
  hub.set('/api/cards/c1/rule', () => { throw new Error('the rule reads otherwise now: read it again'); });
  const p = await draw(tray([offer]));
  await wait(500);
  await p.tap('rule-grant');
  await wait(50);
  assert.notEqual(p.props('rule-grant').disabled, true, 'it can be answered again');
  await p.close();
});

test('H-10 AC-1: a yes to a rule or a «Not now» that the browser sent twice counted, and nothing says that it did not; one whose reply was lost is said to be not given only where the rule is still offered', async () => {
  const said = () => ui.get().toasts.filter((x) => x.tone !== 'ok').map((x) => [x.title, x.body]);
  for (const tap of ['rule-grant', 'rule-decline']) {
    newPage();
    const p = await draw(tray([offer]));
    sentTwice('/api/cards/c1/rule');
    await wait(500);
    await p.tap(tap);
    await wait(8000);
    assert.deepEqual(said(), [], tap);
    await p.close();
  }
  newPage();
  const socket = hubSocket();
  await wait(10);
  store.start();
  try {
    for (const tap of ['rule-grant', 'rule-decline']) for (const counted of [true, false]) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const p = await draw(tray([offer]));
      await socket.opens({});
      await socket.says({ t: 'rules', rules: [], offers: [offer] });
      hub.set('/api/cards/c1/rule', () => { throw new TypeError('Failed to fetch'); });
      await wait(1000);
      await p.tap(tap);
      await socket.gone();
      await wait(1100);
      assert.deepEqual([said(), p.props(tap).disabled], [[], true], 'not known yet: neither said nor given twice');
      await socket.opens({});
      await socket.says({ t: 'rules', rules: [], offers: counted ? [] : [offer] });
      await wait(8000);
      assert.deepEqual(said(), counted ? [] : [['Your answer did not go through', 'No answer came back, and it is still asked: answer again.']], `${tap}, ${counted}`);
      await p.close();
    }
  } finally { store.stop(); }
});

test('H-10 AC-1: the head of the tray names a rule that is alone in it where none of its words are in sight, and never says that nothing needs the owner while something is asked beside it', async () => {
  const heads: Array<[string, string, Parameters<typeof tray>[1], SessionInfo[]?]> = [
    ['open', 'Nothing needs you', {}],
    ['folded beside the canvas', 'Nothing needs youA rule?', { open: false }],
    ['folded on a phone, its words under it', 'Nothing needs you', { open: false, sheet: true }],
    ['open, her folder asked about in the dock', 'A rule?', { elsewhere: true }],
    ['folded, the same', 'A rule?', { elsewhere: true, open: false }],
    ['folded behind a question', '1thing needs you', { open: false }, [asks]],
  ];
  for (const [what, says, how, sessions] of heads) {
    const p = await draw(tray([offer], how, sessions));
    assert.equal(p.text('needs-you-toggle'), says, what);
    await p.close();
  }
});

test('H-10 AC-1: the head of the tray says «A rule?» only where one is offered: not over a question that was just answered and still stands there, with her folder asked about in the dock', async () => {
  for (const open of [false, true]) {
    const p = await draw(tray([], { sheet: true, open, elsewhere: true }, [asks]));
    assert.equal(p.text('needs-you-toggle'), '1thing needs you');
    await p.show(tray([], { sheet: true, open, elsewhere: true }));
    assert.deepEqual([p.text('needs-you-toggle'), p.text('quick-approve')], ['', 'Approve']);
    await p.show(tray([offer], { sheet: true, open, elsewhere: true }));
    assert.equal(p.text('needs-you-toggle'), 'A rule?');
    await p.close();
  }
});
