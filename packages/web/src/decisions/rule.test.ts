// A rule the owner is offered from an answer they gave (H-10): last in the tray, counted by nothing, granted by the words they read.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { RuleOffer, SessionInfo, StandingRule } from '@fleet/protocol';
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
const tray = (offers: RuleOffer[], how: { sheet?: boolean; open?: boolean; elsewhere?: boolean } = {}, sessions: SessionInfo[] = []) => { const all = items(offers, sessions); return createElement(Decisions, { items: all, count: waitingCount(all, []), calm: waitingCount(all, []) ? null : 'No decision waits.', lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts, ...how }); };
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
    assert.match(p.text('needs-you-toggle') ?? '', /^No decision waits\.$/);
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

test('H-10 AC-1: a yes to a rule or a «Not now» that the browser sent twice counted, and nothing says that it did not; of one whose reply was lost that is said where a rule in those words is still offered, or, of a yes, where none stands', async () => {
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
    const stands = { id: 'c1', words: WORDS, limit: { perDay: 5 }, used: 0, endsAt: '2026-01-31T00:00:00Z' } as unknown as StandingRule;
    const still = 'No answer came back, and it is still asked: answer again.';
    for (const [tap, what, rules, offers, says] of [
      ['rule-grant', 'it stands', [stands], [], null], ['rule-grant', 'still offered', [], [offer], still],
      ['rule-grant', 'the offer went, another rule stands', [{ ...stands, id: 'c0', words: 'Another one.' }], [], 'No answer came back, and the rule you said yes to does not stand.'],
      ['rule-decline', 'offered no more', [], [], null], ['rule-decline', 'still offered', [], [offer], still],
    ] as const) {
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
      await socket.says({ t: 'rules', rules, offers });
      await wait(8000);
      assert.deepEqual(said(), says === null ? [] : [['Your answer did not go through', says]], `${tap}, ${what}`);
      await p.close();
    }
    // The owner knows a rule by its words. That this offer went is no sign that their answer counted: a later card may offer the same again, or its day be over.
    const again = { ...offer, id: 'c2' }, ASKED = 'it is still asked: answer again.', NONE = 'the rule you said yes to does not stand.', other = { id: 'c2', words: WORDS.replace('At most 5', 'At most 9') };
    for (const [what, tap, now, why] of [
      ['a yes, and a later card offers the same', 'rule-grant', { rules: [], offers: [again] }, ASKED],
      ['«Not now», and a later card offers the same', 'rule-decline', { rules: [], offers: [again] }, ASKED],
      ['the same one was granted from there', 'rule-grant', { rules: [{ id: 'c2', words: WORDS }], offers: [] }, null],
      ['its day is over', 'rule-grant', { rules: [], offers: [] }, NONE],
      ['another one is offered', 'rule-grant', { rules: [], offers: [{ ...offer, ...other }] }, NONE],
      ['another one stands', 'rule-grant', { rules: [other], offers: [] }, NONE],
    ] as const) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const p = await draw(tray([offer]));
      await socket.says({ t: 'rules', rules: [], offers: [offer] });
      await wait(1000);
      await p.tap(tap);
      await socket.says({ t: 'rules', ...now });
      await wait(8000);
      assert.deepEqual(said(), why === null ? [] : [['Your answer did not go through', `No answer came back, and ${why}`]], what);
      await p.close();
    }
  } finally { store.stop(); }
});

test('H-10 AC-1: the head of the tray names a rule that is alone in it where none of its words are in sight, and never says that no decision waits while something is asked beside it', async () => {
  const heads: Array<[string, string, Parameters<typeof tray>[1], SessionInfo[]?]> = [
    ['open', 'No decision waits.', {}],
    ['folded beside the canvas', 'No decision waits.A rule?', { open: false }],
    ['folded on a phone, its words under it', 'No decision waits.', { open: false, sheet: true }],
    ['open, her folder asked about in her conversation', 'A rule?', { elsewhere: true }],
    ['folded, the same', 'A rule?', { elsewhere: true, open: false }],
    ['folded behind a question', '1thing needs you', { open: false }, [asks]],
  ];
  for (const [what, says, how, sessions] of heads) {
    const p = await draw(tray([offer], how, sessions));
    assert.equal(p.text('needs-you-toggle'), says, what);
    await p.close();
  }
});

test('H-10 AC-1: the head of the tray says «A rule?» only where one is offered: not over a question that was just answered and still stands there, with her folder asked about in her conversation', async () => {
  for (const open of [false, true]) {
    const p = await draw(tray([], { sheet: true, open, elsewhere: true }, [asks]));
    assert.equal(p.text('needs-you-toggle'), '1thing needs you');
    await p.show(tray([], { sheet: true, open, elsewhere: true }));
    assert.deepEqual([p.text('needs-you-toggle'), p.text('quick-approve')], ['Answered', 'Approve'], 'named for who hears the page, by what stands there');
    await p.show(tray([offer], { sheet: true, open, elsewhere: true }));
    assert.equal(p.text('needs-you-toggle'), 'A rule?');
    await p.close();
  }
});
