// The roadmap's rules (model.mjs), on made-up issues: no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byId, claimFaults, fields, footer, lanes, lintAll, lintIssue, nextId, ready, render, sections, titleIds, waitingForOwner, waves } from './model.mjs';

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
  assert.deepEqual(footer(body), { id: 'H-9', touches: ['hub/cards', 'web'], appetite: 'M', builder: null });
  assert.doesNotMatch(body, /blocked by|parent/i);
  assert.equal(footer(render(task({ builder: 'a b; rm -rf x' }))).builder, null, 'a name that is not plain is never repeated');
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
  for (const odd of ['hub/', 'Hub', './hub', '/hub', 'hub//cards', 'the hub']) bad({ body: render(task({ touches: [odd] })) }, /nobody could compare/);
  bad({ body: render(task({ questions: ['Which store?'] })) }, /open questions/);
  bad({ body: render(task({ moves: [] })) }, /north-star test/);
  bad({ body: `${render(task())}\nwrite to jane.doe${'@'}acme.io` }, /email address/);
  bad({ labels: ['roadmap', 'next', 'building'] }, /not `now`/);
  bad({ labels: ['roadmap', 'now', 'building'] }, /names nobody/);
  bad({ body: render(task({ builder: 'tree-a' })) }, /not labelled `building`/);
  bad({ body: render(task({ left: `ask @${'somebody'}, @${'somebody/team'}` })) }, /would notify/);
  for (const said of ['.@x', '-@x', 'cc/@x', '_@x_', '(@x)', 'a ~~~ @x ~~~', '`a @x``', 'use`a`@x', 'b\n```c``` @x\n\n```\nd\n```']) bad({ body: render(task({ left: `so ${said}` })) }, /would notify @x/);
  assert.deepEqual(lintIssue(issue(2, 'H-9: x', { body: render(task({ left: '`npm test -w @fleet/hub`, ``a ` @x``, me@example.com and\n```sh\n@x\n```' })) })), [], 'code and addresses notify nobody');
});

test('later and next tasks need only an outcome, a horizon and an epic; an open question may wait for the owner', () => {
  const thin = render({ id: 'W-4', outcome: 'Workflows heal.', moves: ['Act'], appetite: 'L' });
  assert.deepEqual(lintIssue(issue(3, 'W-4: workflows heal', { labels: ['roadmap', 'later'], body: thin })), []);
  assert.deepEqual(lintIssue(issue(3, 'H-9: x', { labels: ['roadmap', 'now', 'needs-owner'], body: render(task({ questions: ['Which?'], owner: 'The choice.' })) })), []);
});

test('an epic proves its outcome and has no parent; an idea is not on the roadmap; a decision waits for the owner', () => {
  assert.deepEqual(lintIssue(epic), []);
  assert.match(lintIssue({ ...epic, parent: 9 }).join(), /no parent/);
  assert.match(lintIssue({ ...epic, body: render(task({ ac: [] })) }).join(), /how its outcome is proven/);
  assert.deepEqual(lintIssue({ number: 5, title: 'a thought', state: 'OPEN', labels: ['idea'], body: '', parent: null, blockedBy: [] }), []);
  assert.match(lintIssue({ number: 5, title: 'a thought', state: 'OPEN', labels: ['idea', 'roadmap'], body: '', parent: null, blockedBy: [] }).join(), /both an idea/);
  const d = issue(6, 'D-3, D-5: decisions still open', { parent: null, labels: ['roadmap', 'next'] });
  assert.match(lintIssue(d).join(), /needs-owner/);
  assert.match(lintIssue({ ...d, labels: ['roadmap', 'next', 'needs-owner'] }).join(), /does not say what it needs/);
  assert.deepEqual(lintIssue({ ...d, labels: ['roadmap', 'next', 'needs-owner'], body: render(task({ id: 'D-3', owner: 'One line.' })) }), []);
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
  const half = issue(6, 'H-13: no horizon yet', { labels: ['roadmap'] }), stranger = issue(7, 'H-14: not ours', { foreign: true });
  assert.deepEqual(ready([epic, half, stranger]), [], 'half written, or opened by another account');
});

test('fields reads back what render wrote, whole or thin, and a heading in a code fence is text', () => {
  const whole = task({ builder: 'tree-a', bounds: ['a', 'b\n  on two lines'], pointers: ['p'], questions: ['q?'], owner: 'A phone.', done: 'd', left: 'l' });
  assert.deepEqual(fields(render(whole)), whole);
  for (const t of [{ id: 'W-4', outcome: 'x', left: 'only left' }, { id: 'W-4', outcome: 'x', done: 'only done' }, { id: 'W-4', outcome: 'x', moves: ['Act', 'See'] }]) assert.deepEqual(fields(render(t)), t);
  const fenced = render(task({ check: 'run:\n```sh\n## not a heading\n---\n```' }));
  assert.match(fields(fenced).check, /## not a heading\n---/);
  assert.throws(() => render({ id: 'H-9', done: 'x' }), /no outcome/);
});

test('an outcome must name its test on the Moves line, not mention a word that looks like one', () => {
  const body = render(task({ moves: [], outcome: 'Actually nothing changes. Seen from afar.' }));
  assert.match(lintIssue(issue(2, 'H-9: x', { body })).join(), /north-star test/);
  assert.deepEqual(lintIssue(issue(2, 'H-9: x', { body: render(task({ moves: [], outcome: 'Maintenance: it keeps running.' })) })), []);
});

test('lint: a parent that is no epic, a closed epic, and private text in a closed issue', () => {
  const a = issue(2, 'H-9: a');
  assert.match(lintAll([epic, a, issue(3, 'H-10: b', { parent: 2 })]).join(), /parent #2 is not an epic/);
  assert.match(lintAll([{ ...epic, state: 'CLOSED' }, a]).join(), /its epic #1 is closed/);
  assert.match(lintAll([epic, issue(3, 'H-10: b', { state: 'CLOSED', body: `jane.doe${'@'}acme.io` })]).join(), /email address/);
});

test('lanes: tasks that share a component are one lane, the rest run side by side', () => {
  const t = (n, touches) => issue(n, `H-${n}: t`, { body: render(task({ touches })) });
  const { lanes: groups } = lanes([t(1, ['hub/cards']), t(2, ['web/map']), t(3, ['hub/cards/store']), t(4, ['node']), t(5, ['web/map', 'node'])]);
  assert.deepEqual(groups.map((g) => g.map((i) => i.number)).sort(), [[1, 3], [2, 4, 5]]);
  assert.equal(lanes([t(1, ['new:cards']), t(2, ['cards/store'])]).lanes.length, 1, 'a component stays the same one once it exists');
  assert.equal(lanes([t(1, ['hub']), t(2, []), t(3, ['web'])]).lanes.length, 1, 'a task that names no component may touch anything');
});

test('lanes: a task that touches what is being built is held, and says by whom; its neighbours are not', () => {
  const t = (n, touches) => issue(n, `H-${n}: t`, { body: render(task({ touches })) });
  const r = lanes([t(1, ['hub/cards/store']), t(2, ['hub/cards/store', 'web/map']), t(3, ['web/map'])], [t(9, ['hub/cards/store/db'])]);
  assert.deepEqual(r.held.map((h) => [h.task.number, h.by[0].number]), [[1, 9], [2, 9]]);
  assert.deepEqual(r.lanes.map((g) => g.map((i) => i.number)), [[3]]);
});

test('blocked means the same to ready, waves and claim: own blockers, the epic\'s, and issues off the roadmap', () => {
  const open = (n) => [{ number: n, state: 'OPEN' }];
  const late = { ...epic, number: 20, title: 'B-2: later', blockedBy: open(2) };
  const a = issue(2, 'H-9: a'), underLate = issue(3, 'H-10: b', { parent: 20 }), afterEpic = issue(4, 'H-11: c', { blockedBy: open(1) }), off = issue(5, 'H-12: d', { blockedBy: open(99), parent: 30 }), behindOff = issue(6, 'H-13: e', { blockedBy: open(5), parent: 30 });
  const all = [epic, late, { ...epic, number: 30, title: 'B-3: other' }, a, underLate, afterEpic, off, behindOff];
  assert.deepEqual(ready(all).map((i) => i.number), [2]);
  const w = waves(all);
  assert.deepEqual(w.waves.map((x) => x.map((i) => i.number)), [[2], [3]]);
  assert.deepEqual(w.outside.map((i) => i.number), [5, 6], 'waits for #99, which no wave holds');
  assert.deepEqual(w.cycle.map((i) => i.number), [4], 'a task cannot wait for the epic it is in');
  const x = issue(7, 'H-14: x', { blockedBy: [...open(8), ...open(99)] }), y = issue(8, 'H-15: y', { blockedBy: open(7) }), z = issue(9, 'H-16: z', { blockedBy: open(8) });
  const tangled = waves([epic, x, y, z]);
  assert.deepEqual([tangled.cycle, tangled.outside].map((l) => l.map((i) => i.number)), [[7, 8], [9]], 'a cycle is seen even when one of its tasks also waits for something else');
  for (const i of [underLate, afterEpic, off]) assert.match(claimFaults(i, all).join(), /is blocked by/);
  assert.deepEqual(claimFaults(a, all), []);
});

test('what only the owner can do is never offered as buildable', () => {
  const phone = issue(2, 'S-3: a phone', { labels: ['roadmap', 'now', 'needs-owner'], body: render(task({ owner: 'A phone.' })) });
  const d = issue(3, 'D-3: a decision', { labels: ['roadmap', 'next', 'needs-owner'], parent: null });
  assert.deepEqual(ready([epic, phone, d]), []);
  assert.deepEqual(waitingForOwner([epic, phone, d]).map((i) => i.number), [2, 3]);
  assert.match(claimFaults(phone, [epic, phone]).join(), /needs the owner/);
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
