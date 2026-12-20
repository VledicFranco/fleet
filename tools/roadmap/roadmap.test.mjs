// The roadmap's rules (model.mjs), on made-up issues: no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byId, footer, lanes, lintAll, lintIssue, nextId, ready, render, sections, titleIds, waves } from './model.mjs';

const task = (over = {}) => ({ id: 'H-9', outcome: 'The owner answers any decision in one tap.', moves: ['Decide'], screen: 'Fewer questions.', ac: ['When a card is asked, Fleet shall show its options.'], check: '`npm test -w @fleet/hub`', touches: ['hub/cards', 'web'], appetite: 'M', ...over });
const issue = (number, title, over = {}) => ({ number, title, state: 'OPEN', labels: ['roadmap', 'now'], body: render(task({ id: titleIds(title)[0] })), parent: 1, blockedBy: [], ...over });
const epic = { number: 1, title: 'B-1: decision cards', state: 'OPEN', labels: ['roadmap', 'epic', 'now'], body: render(task({ id: 'B-1', check: undefined })), parent: null, blockedBy: [] };

test('a title leads with its IDs', () => {
  assert.deepEqual(titleIds('N-8: packaging'), ['N-8']);
  assert.deepEqual(titleIds('V-6, V-7, O-9: run it live'), ['V-6', 'V-7', 'O-9']);
  assert.deepEqual(titleIds('Seven tests fail'), []);
  assert.deepEqual(titleIds('N-8 packaging'), []);
});

test('render and sections agree, and links are never text in the body', () => {
  const body = render(task({ bounds: ['Not built here: money cards'], questions: ['Which store?'], done: 'the shape', left: 'the page' }));
  const s = sections(body);
  assert.match(s.Outcome, /one tap[\s\S]*\*\*Moves:\*\* Decide\. Fewer questions\./);
  assert.match(s.Acceptance, /^- \*\*AC-1\*\* When a card/);
  assert.match(s.State, /Done so far:\*\* the shape[\s\S]*What is left:\*\* the page/);
  assert.equal(s['Open questions'].split('\n').length, 2);
  assert.deepEqual(footer(body), { touches: ['hub/cards', 'web'], appetite: 'M' });
  assert.doesNotMatch(body, /blocked by|parent/i);
});

test('a now task in shape passes; each missing part is named', () => {
  assert.deepEqual(lintIssue(issue(2, 'H-9: one card shape')), []);
  const bad = (over, re) => assert.match(lintIssue(issue(2, 'H-9: one card shape', over)).join('\n'), re);
  bad({ title: 'one card shape' }, /task ID/);
  bad({ labels: ['roadmap'] }, /0 horizon labels/);
  bad({ labels: ['roadmap', 'now', 'next'] }, /2 horizon labels/);
  bad({ parent: null }, /no parent epic/);
  bad({ body: render(task({ ac: [] })) }, /numbered acceptance/);
  bad({ body: render(task({ check: '' })) }, /Done check/);
  bad({ body: render(task({ appetite: 'L' })) }, /appetite L/);
  bad({ body: render(task({ touches: [] })) }, /touches/);
  bad({ body: render(task({ questions: ['Which store?'] })) }, /open questions/);
  bad({ body: render(task({ moves: [] })) }, /north-star test/);
  bad({ body: `${render(task())}\nwrite to someone@example.org` }, /email address/);
  bad({ labels: ['roadmap', 'next', 'building'] }, /not `now`/);
});

test('later and next tasks need only an outcome, a horizon and an epic; an open question may wait for the owner', () => {
  const thin = render({ id: 'W-4', outcome: 'Workflows heal.', moves: ['Act'], appetite: 'L' });
  assert.deepEqual(lintIssue(issue(3, 'W-4: workflows heal', { labels: ['roadmap', 'later'], body: thin })), []);
  assert.deepEqual(lintIssue(issue(3, 'H-9: x', { labels: ['roadmap', 'now', 'needs-owner'], body: render(task({ questions: ['Which?'] })) })), []);
});

test('an epic proves its outcome and has no parent; an idea is not on the roadmap; a decision waits for the owner', () => {
  assert.deepEqual(lintIssue(epic), []);
  assert.match(lintIssue({ ...epic, parent: 9 }).join(), /no parent/);
  assert.match(lintIssue({ ...epic, body: render(task({ ac: [] })) }).join(), /how its outcome is proven/);
  assert.deepEqual(lintIssue({ number: 5, title: 'a thought', state: 'OPEN', labels: ['idea'], body: '', parent: null, blockedBy: [] }), []);
  assert.match(lintIssue({ number: 5, title: 'a thought', state: 'OPEN', labels: ['idea', 'roadmap'], body: '', parent: null, blockedBy: [] }).join(), /both an idea/);
  const d = issue(6, 'D-3, D-5: decisions still open', { parent: null, labels: ['roadmap', 'next'] });
  assert.match(lintIssue(d).join(), /needs-owner/);
  assert.deepEqual(lintIssue({ ...d, labels: ['roadmap', 'next', 'needs-owner'] }), []);
});

test('the whole roadmap: duplicate IDs, a blocker off the roadmap, a cycle and too much in progress', () => {
  const a = issue(2, 'H-9: a'), b = issue(3, 'H-10: b', { blockedBy: [{ number: 2, state: 'OPEN' }] });
  assert.deepEqual(lintAll([epic, a, b]), []);
  assert.match(lintAll([epic, a, issue(4, 'H-9: again')]).join(), /H-9 is also #2/);
  assert.match(lintAll([epic, issue(2, 'H-9: a', { blockedBy: [{ number: 99, state: 'OPEN' }] })]).join(), /not on the roadmap/);
  assert.match(lintAll([epic, { ...a, blockedBy: [{ number: 3, state: 'OPEN' }] }, b]).join(), /cycle/);
  const many = [1, 2, 3, 4, 5, 6].map((n) => issue(10 + n, `H-${10 + n}: t`, { labels: ['roadmap', 'now', 'building'] }));
  assert.match(lintAll([epic, ...many]).join(), /6 tasks are being built/);
  assert.deepEqual(lintAll([epic, { ...issue(7, 'no id'), state: 'CLOSED' }]), [], 'a closed issue is not held to the shape');
});

test('ready: no open blocker, nobody building it, never an epic; now comes first', () => {
  const a = issue(2, 'H-9: a', { labels: ['roadmap', 'next'] });
  const b = issue(3, 'H-10: b', { blockedBy: [{ number: 2, state: 'OPEN' }] });
  const c = issue(4, 'H-11: c', { blockedBy: [{ number: 9, state: 'CLOSED' }] });
  const d = issue(5, 'H-12: d', { labels: ['roadmap', 'now', 'building'] });
  assert.deepEqual(ready([epic, a, b, c, d]).map((i) => i.number), [4, 2]);
});

test('lanes: tasks that share a component are one lane, the rest run side by side', () => {
  const t = (n, touches) => issue(n, `H-${n}: t`, { body: render(task({ touches })) });
  const groups = lanes([t(1, ['hub/cards']), t(2, ['web/map']), t(3, ['hub/cards/store']), t(4, ['node']), t(5, ['web/map', 'node'])]);
  assert.deepEqual(groups.map((g) => g.map((i) => i.number)).sort(), [[1, 3], [2, 4, 5]]);
  assert.equal(lanes([t(1, ['hub']), t(2, []), t(3, ['web'])]).length, 1, 'a task that names no component may touch anything');
});

test('waves follow the blockers; a closed blocker blocks nothing', () => {
  const a = issue(2, 'H-9: a'), b = issue(3, 'H-10: b', { blockedBy: [{ number: 2, state: 'OPEN' }] });
  const c = issue(4, 'H-11: c', { blockedBy: [{ number: 3, state: 'OPEN' }, { number: 8, state: 'CLOSED' }] });
  assert.deepEqual(waves([epic, c, b, a]).waves.map((w) => w.map((i) => i.number)), [[2], [3], [4]]);
});

test('the next ID is above every one the letter ever had, closed issues and the old RFC included', () => {
  const all = [issue(2, 'H-9: a'), { ...issue(3, 'H-14: gone'), state: 'CLOSED' }, issue(4, 'E-1: door')];
  assert.equal(nextId(all, 'H'), 'H-15');
  assert.equal(nextId(all, 'E'), 'E-2');
  assert.equal(nextId(all, 'W'), 'W-1');
  assert.equal(nextId(all, 'N'), 'N-9');
  assert.throws(() => nextId(all, 'D'), /not a task letter/);
  assert.equal(byId(all, 'H-14').number, 3);
  assert.equal(byId(all, 'H-99'), null);
});
