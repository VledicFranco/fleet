// A decision card takes less of the screen (UX.md rule 2): on a phone's closed sheet why it is asked is two lines that say how many more
// there are, and a tap shows them where they stand. It is cut only where that spares the owner something: one line alone, or words that
// scroll already, are whole. What a glance needs stays whole at all times: the question, how it is undone, every answer.
// And what gives such a card room on the page gives it for as long as it is drawn.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { DecisionCard, SessionInfo } from '@fleet/protocol';
import { calls, draw, newPage, put, wait } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const LINE = 18;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
const WHY = 'It has been idle for hours. The only thing it ever received was a notice about the cluster, and it has no task. I did not start it, so it may be yours.';
const card = (): DecisionCard => ({
  id: 'c1', what: 'End the worker that stands still?', why: WHY, recommend: 'end', undo: 'An ended session can be started again from its folder.',
  options: [{ id: 'end', label: 'End it', cost: 'nothing: it holds no work' }, { id: 'keep', label: 'Keep it, it is mine', cost: 'about 250 MB of memory' }],
  asker: { kind: 'session', name: 'builder', sessionId: 'builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open',
}) as DecisionCard;
/** How often the reason's lines were measured: only while it is cut, or may be. */
let measured = 0;
/** The sheet at the foot of a phone, closed, with that card first in it; its letters are `LINE` high. */
const closed = async () => {
  measured = 0;
  put('getComputedStyle', (e: { attributes?: Record<string, string> }) => { if ((e.attributes?.class ?? '').includes('decision-why')) measured++; return { lineHeight: `${LINE}px`, visibility: 'visible' }; });
  const items = decide({ online: new Set(['n']), sessions: [], suggestions: new Map(), tasks: [], cards: [card()] });
  const p = await draw(createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet: true, open: false, onOpen: () => undefined, plugins: acts }));
  /** Why it is asked, as the browser laid it out: so many lines in all, so many of them in sight. */
  const why = (all: number, view: number) => p.lay('decision-why', { scrollHeight: all * LINE, clientHeight: view * LINE });
  return { p, why, drawn: () => [p.props('decision-why').className, p.text('decision-more')] };
};
beforeEach(newPage);

test('why a card is asked says how many more lines it has where it is cut; a tap shows them where they stand and answers nothing, then or later; whole, it says nothing', async () => {
  const { p, why, drawn } = await closed();
  assert.deepEqual([p.text('decision-why'), ...drawn()], [WHY, 'decision-why', null], 'all of it is in the page, and nothing is said before it is laid out');
  await why(6, 2);
  assert.equal(p.text('decision-more'), '4 more lines');
  await why(2, 2);
  assert.equal(p.text('decision-more'), null, 'what fits is whole: nothing to open');
  await why(6, 2);
  assert.equal(p.text('decision-more'), '4 more lines');
  await p.tap('decision-more');
  assert.deepEqual(drawn(), ['decision-why open', null], 'opened by that tap alone, before anything is laid out again, and nothing is left to open');
  // What would answer late is that tap passed on to an answer: none is given once the card stood still again (kit, AnswerButton).
  await p.fire('needs-you', 'onPointerEnter');
  await wait(500);
  assert.equal(calls.length, 0, 'that tap gave no answer');
  // And its answers are still there to be given.
  await p.tap('card-option-keep');
  assert.deepEqual(calls.map((c) => [c.path, c.body]), [['/api/cards/c1/answer', { option: 'keep' }]]);
  await p.close();
});

test('one line alone is never hidden: the words that would say so take the room it does, so it is shown, and so it stays whatever room the card\'s words have', async () => {
  const { p, why, drawn } = await closed();
  await why(3, 2);
  assert.deepEqual(drawn(), ['decision-why open', null]);
  // Shown for good, like one a tap opened: were it shown only for want of room, room would cut it, one line would show it, and so on without end.
  // It is not measured again, so nothing can turn it.
  const was = measured;
  for (const view of [114, 300]) await p.lay('decision-body', { scrollHeight: 300, clientHeight: view });
  assert.deepEqual([drawn(), measured - was], [['decision-why open', null], 0]);
  await p.close();
});

test('while the card\'s words scroll it is whole: cut there, it would cost a tap more and spare no swipe; with their room back it is cut again', async () => {
  const { p, why, drawn } = await closed();
  /** The card's words over its answers, as the browser laid them out: so high in all, so much of it in sight. */
  const body = (all: number, view: number) => p.lay('decision-body', { scrollHeight: all, clientHeight: view });
  await why(6, 2);
  await body(150, 150);
  assert.deepEqual(drawn(), ['decision-why', '4 more lines'], 'cut while the words over the answers have their room');
  // Her conversation is dragged high under the sheet: the answers stay whole, and the words over them scroll.
  await body(150, 114);
  assert.deepEqual(drawn(), ['decision-why open', null]);
  // Whole, they are higher; the room grows, and is still less than they needed with it cut, or no more than just that.
  for (const view of [114, 140, 150, 153]) { await body(222, view); assert.deepEqual(drawn(), ['decision-why open', null], `whole with ${view} px`); }
  // The conversation is lowered again: the words would have their room with it cut, so it is, and says again how much more there is.
  await body(222, 154);
  assert.deepEqual(drawn(), ['decision-why', '4 more lines']);
  await p.close();
});

test('a reason that a tap opened stays whole whatever room the card\'s words have, and one that fits is not touched where they scroll', async () => {
  const { p, why, drawn } = await closed();
  await why(2, 2);
  await p.lay('decision-body', { scrollHeight: 150, clientHeight: 114 });
  assert.deepEqual(drawn(), ['decision-why', null], 'nothing of it was cut: nothing to open');
  await why(6, 2);
  assert.deepEqual(drawn(), ['decision-why open', null], 'cut where the words scroll already: whole at once');
  await p.close();
  const again = await closed();
  await again.why(6, 2);
  await again.p.tap('decision-more');
  for (const [all, view] of [[222, 114], [222, 222]] as const) { await again.p.lay('decision-body', { scrollHeight: all, clientHeight: view }); assert.deepEqual(again.drawn(), ['decision-why open', null]); }
  await again.p.close();
});

test('the page is told of a decision card on the folded sheet for as long as one is drawn there, the one just answered too, and of none while the tray is open or another kind is first', async () => {
  const told: boolean[] = [], RESTS = { id: 'web', name: 'web', nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', state: 'busy', pendingPermission: null } as unknown as SessionInfo;
  const ASKS = { ...RESTS, state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls', at: '2026-01-01T00:00:01Z' } } as SessionInfo;
  const at = (open: boolean, cards: DecisionCard[], ...sessions: SessionInfo[]) => {
    const items = decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], cards });
    return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet: true, open, onOpen: () => undefined, onCard: (is: boolean) => { told.push(is); }, plugins: acts });
  };
  const p = await draw(at(false, [], ASKS));
  await wait(500);
  await p.show(at(false, [card()], ASKS));
  assert.deepEqual(told, [false], 'the permission keeps its place, and the card waits behind it');
  await p.show(at(false, [card()], RESTS));
  await wait(1000);
  assert.deepEqual(told, [false, true], 'its turn');
  await p.show(at(true, [card()]));
  await p.show(at(false, [card()]));
  assert.deepEqual(told.splice(0), [false, true, false, true], 'not under the opened tray');
  await p.show(at(false, []));
  await wait(800);
  assert.deepEqual([told, /End the worker/.test(p.text('needs-you') ?? '')], [[], true], 'answered, it is still drawn');
  await wait(200);
  assert.deepEqual([told, p.text('needs-you')], [[false], null]);
  await p.close();
});
