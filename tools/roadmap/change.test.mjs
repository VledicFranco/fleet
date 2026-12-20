// Changing the roadmap (change.mjs, github.mjs, the commands), against a fake gh: no network, no login.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changer } from './change.mjs';
import { fakeGh } from './fake-gh.testkit.mjs';
import { ghEnv, github } from './github.mjs';
import { LABELS, fields, render } from './model.mjs';
import { main } from './roadmap.mjs';

const body = (id, over = {}) => render({ id, outcome: 'The owner answers in one tap.', moves: ['Decide'], screen: 'Fewer questions.', ac: ['When asked, Fleet shall show a card.'], check: '`npm test`', bounds: ['Not built here: money.'], pointers: ['`docs/spec.md`'], touches: [`hub/${id.toLowerCase()}`], appetite: 'M', ...over });
const seed = () => [
  { title: 'B-1: cards', labels: ['roadmap', 'epic', 'now'], body: body('B-1') },
  { title: 'H-9: one card', labels: ['roadmap', 'now', 'mine'], body: body('H-9'), parent: 1 },
  { title: 'H-10: rules', labels: ['roadmap', 'next'], body: body('H-10'), parent: 1, blockedBy: [2] },
  { title: 'H-11: done long ago', labels: ['roadmap', 'now'], body: body('H-11'), parent: 1, state: 'closed', reason: 'COMPLETED' },
  { title: 'a thought', labels: ['idea'], body: 'in their words' },
];
const task = (id, over = {}) => ({ id, title: `about ${id}`, horizon: 'later', parent: 'B-1', outcome: 'Fine.', moves: ['Act'], ...over });

function world(issues = seed(), options) {
  const fake = fakeGh(issues, options);
  const said = [], slept = [];
  const hub = github({ gh: fake.gh, sleep: (ms) => slept.push(ms) });
  const say = (l) => said.push(l);
  const w = { fake, said, slept, hub, change: changer(hub, { say }), at: (n) => fake.issues.get(n) };
  w.run = (argv, files = {}) => { said.length = 0; const code = main(argv, { hub, say, name: () => 'tree-a', read: (f) => files[f] }); return { code, out: said.join('\n') }; };
  /** What an agent does: read the issue, then change some of it. */
  w.read = (...refs) => JSON.parse(w.run(['export', ...refs]).out);
  w.update = (ref, over) => { const [{ number, updatedAt }] = w.read(ref); w.change.apply([{ number, updatedAt, ...over }]); };
  return w;
}
const snapshot = (w) => JSON.stringify([...w.fake.issues.values()]);
function refused(w, run, why) {
  const before = snapshot(w);
  const n = w.fake.writes.length;
  assert.throws(run, why);
  assert.equal(w.fake.writes.length, n, 'nothing was written');
  assert.equal(snapshot(w), before);
}

test('apply: an update keeps every part, label and link it does not name', () => {
  const w = world();
  w.update('H-9', { done: 'the page half', left: 'the hub half' });
  assert.deepEqual(fields(w.at(2).body), { ...fields(body('H-9')), done: 'the page half', left: 'the hub half' });
  assert.deepEqual([w.at(2).title, w.at(2).labels, w.at(2).parent], ['H-9: one card', ['roadmap', 'now', 'mine'], 1]);
  assert.deepEqual(w.fake.writes, ['PATCH issues/2']);
  assert.deepEqual(Object.keys(w.fake.bodies[0]), ['body'], 'only what changed is sent');
});

test('apply: a horizon moves alone; kinds change only when named, and what goes is said', () => {
  const w = world([...seed(), { title: 'S-12: a phone', labels: ['roadmap', 'next', 'spike', 'needs-owner', 'building'], body: body('S-12', { owner: 'A phone.', builder: 'tree-z' }), parent: 1 }]);
  w.update('S-12', { horizon: 'now' });
  assert.deepEqual([...w.at(6).labels].sort(), ['building', 'needs-owner', 'now', 'roadmap', 'spike']);
  assert.equal(fields(w.at(6).body).builder, 'tree-z');
  w.update('S-12', { labels: ['needs-owner'] });
  assert.match(w.said.at(-1), /drops spike/);
  assert.deepEqual([...w.at(6).labels].sort(), ['building', 'needs-owner', 'now', 'roadmap']);
  refused(w, () => w.update('S-12', { labels: [] }), /not labelled `needs-owner`/);
  refused(w, () => w.update('S-12', { labels: ['now'] }), /horizon is its own field/);
  refused(w, () => w.update('S-12', { horizon: 'soon' }), /horizon is one of/);
});

test('apply: what somebody changed since the file was made is never undone', () => {
  const w = world();
  const [asRead] = w.read('H-9');
  w.fake.edit(2, { body: body('H-9', { bounds: ['Not built here: money.', 'Must not change: the token.'] }), labels: ['roadmap', 'now'], blockedBy: [] });
  refused(w, () => w.change.apply([{ ...asRead, done: 'x' }]), /was last edited t\d+, and the file was made from t2: export it again/);
  refused(w, () => w.change.apply([{ number: 2, done: 'x' }]), /does not say when it was read/);
  refused(w, () => w.change.apply([{ number: 2, blockedBy: ['H-11'] }]), /does not say when it was read/);
});

test('apply: an edit between the check and the write stops it, whatever was edited', () => {
  for (const change of [{ title: 'H-9: renamed' }, { body: 'new words' }, { labels: ['roadmap', 'later', 'mine'] }, { state: 'closed' }]) {
    const w = world();
    const [{ number, updatedAt }] = w.read('H-9');
    let reads = 0;
    const get = w.hub.get;
    w.hub.get = (p) => { if (!reads++) w.fake.edit(2, change); return get(p); };
    assert.throws(() => w.change.apply([{ number, updatedAt, done: 'x' }]), /edited since it was read/);
    assert.deepEqual(w.fake.writes, []);
  }
});

test('apply: an ID somebody has is never overwritten, and a closed task is never rewritten', () => {
  const w = world();
  refused(w, () => w.change.apply([task('H-9')]), /H-9 is already #2/);
  refused(w, () => w.change.apply([task('H-11')]), /H-11 is already #4/);
  refused(w, () => w.change.apply([{ number: 4, done: 'x' }]), /#4 is closed/);
  refused(w, () => w.change.apply([task('H-9', { number: 3 })]), /#3 is H-10, not H-9/);
  refused(w, () => w.change.apply([task('H-12'), task('H-12', { title: 'another' })]), /H-12 is already in this file/);
  refused(w, () => w.change.apply([{ number: 2 }, { number: 2 }]), /in the file twice/);
  refused(w, () => w.change.apply([{ number: 99 }]), /#99 is not on the roadmap/);
  refused(w, () => w.change.apply({ number: 2 }), /a list of tasks/);
});

test('apply: everything is checked before the first write, and a dry run checks the same', () => {
  for (const dry of [false, true]) {
    const w = world();
    const bad = (over, why) => refused(w, () => w.change.apply([task('H-12'), task('H-13', over)], { dry }), why);
    bad({ pointers: ['ask jane.doe' + '@acme.io'] }, /email address/);
    bad({ pointers: ['see C:\\Users' + '\\jane\\notes'] }, /home directory/);
    bad({ parent: 'B-7' }, /B-7 is no issue/);
    bad({ blockedBy: ['Z-1'] }, /Z-1 is no issue/);
    bad({ blockedBy: ['H-13'] }, /wait for itself/);
    bad({ outcome: undefined }, /no outcome/);
    bad({ horizon: 'now' }, /numbered acceptance/);
    bad({ horizon: undefined }, /0 horizon labels/);
    bad({ parent: 'H-9' }, /not an epic/);
    bad({ id: undefined }, /needs an ID/);
    bad({ title: 'H-13: twice' }, /without the ID/);
    bad({ boundaries: ['a misspelt field'] }, /unknown field boundaries/);
    bad({ ac: 'one, not in a list' }, /ac must be a list/);
    bad({ outcome: 'Fine.\n## Context\nmore' }, /read back as something else/);
  }
  const w = world();
  w.change.apply([task('H-12')], { dry: true });
  assert.deepEqual(w.fake.writes, []);
  assert.match(w.said[0], /^would create {2}H-12/);
});

test('apply: an existing leak does not hide a second one, and an issue with it cannot be rewritten as it is', () => {
  const leak = 'jane.doe' + '@acme.io';
  const w = world([...seed(), { title: 'H-12: leaky', labels: ['roadmap', 'later'], body: body('H-12', { pointers: [leak] }), parent: 1 }]);
  refused(w, () => w.update('H-12', { pointers: [leak, 'john.doe' + '@acme.io'] }), /email address/);
  refused(w, () => w.update('H-12', { done: 'x' }), /email address/);
  w.update('H-12', { pointers: ['ask the owner'] });
  assert.doesNotMatch(w.at(6).body, /acme/);
});

test('apply: what is written is what would be read back, so the tool never refuses its own issue', () => {
  const w = world([...seed(), { title: 'V-6, V-7: run it live', labels: ['roadmap', 'next'], body: body('V-6'), parent: 1 }]);
  w.change.apply([task('H-12', { outcome: '  Fine.\n', ac: ['Fleet shall be. \n'], check: 'a\n\n', title: ' spaced ' })]);
  assert.equal(w.at(7).title, 'H-12: spaced');
  w.update('H-12', { done: 'half' });
  w.update('V-7', { id: 'V-7', done: 'once' });
  w.update('V-6', { done: 'twice' });
  assert.deepEqual([w.at(6).title, fields(w.at(6).body).id], ['V-6, V-7: run it live', 'V-6']);
});

test('apply: an issue whose shape was edited by hand is not rewritten, but its labels and links still move', () => {
  const w = world();
  w.fake.edit(2, { body: `${body('H-9')}\nP.S. one more thing` });
  refused(w, () => w.update('H-9', { done: 'x' }), /edited by hand/);
});

test('apply: each task is whole before the next: what it needs first, its links next, its horizon last', () => {
  const w = world();
  w.change.apply([task('H-13', { parent: 'B-9', blockedBy: ['H-12', 'H-9'] }), task('H-12', { parent: 'B-9' }), task('B-9', { labels: ['epic'], parent: null, ac: ['Fleet shall be.'] })]);
  const [epic, first, second] = [6, 7, 8].map(w.at);
  assert.deepEqual([epic.title, first.title, second.title], ['B-9: about B-9', 'H-12: about H-12', 'H-13: about H-13']);
  assert.deepEqual([second.blockedBy, second.parent, first.parent, epic.parent], [[7, 2], 6, 6, null]);
  assert.deepEqual([...second.labels].sort(), ['later', 'roadmap']);
  assert.equal(w.run(['lint']).code, 0);
});

test('apply: a list that stops half-way says where, offers nothing half-linked, and the same file finishes it', () => {
  const w = world();
  const file = [task('H-12'), task('H-13', { blockedBy: ['H-12'] }), task('H-14')];
  w.fake.onWrite = (what) => { if (what === 'POST issues/7/dependencies/blocked_by') throw new Error('502'); };
  assert.throws(() => w.change.apply(file), /stopped at H-13: 502\n {2}written: H-12\n {2}not finished: H-13, H-14/);
  assert.doesNotMatch(w.run(['ready']).out, /H-13/, 'a task without its blockers is not offered');
  assert.equal(w.run(['lint']).code, 1);
  w.fake.onWrite = null;
  w.change.apply(file);
  assert.equal(w.fake.issues.size, 8, 'no twin');
  assert.deepEqual([w.at(7).blockedBy, w.at(7).parent], [[6], 1]);
  assert.equal(w.run(['lint']).code, 0);
  const n = w.fake.writes.length;
  w.change.apply(file);
  assert.equal(w.fake.writes.length, n, 'a finished file changes nothing');
});

test('apply: an idea becomes the task in the same issue, and its words stay in a comment', () => {
  const w = world();
  refused(w, () => w.change.apply([task('H-12', { from: 2 })]), /#2 is not an idea/);
  w.change.apply([task('H-12', { from: 5 })]);
  assert.equal(w.at(5).title, 'H-12: about H-12');
  assert.deepEqual([...w.at(5).labels].sort(), ['later', 'roadmap']);
  assert.equal(w.at(5).parent, 1);
  assert.match(w.at(5).comments[0], /> a thought\n> \n> in their words/);
  assert.equal(w.fake.issues.size, 5, 'no twin');
});

test('two agents take the same ID at once: both are told, and renumber moves one of them', () => {
  const w = world();
  w.fake.onWrite = (what) => { if (what === 'POST issues') { w.fake.onWrite = null; w.fake.add({ title: 'H-12: theirs', labels: ['roadmap', 'later'], body: body('H-12'), parent: 1 }); } };
  assert.throws(() => w.change.apply([task('H-12')]), /another agent took the same ID[\s\S]*renumber/);
  refused(w, () => w.change.renumber('#2'), /an ID never changes/);
  w.change.renumber('#7');
  assert.deepEqual([w.at(7).title, fields(w.at(7).body).id, w.at(6).title], ['H-13: about H-12', 'H-13', 'H-12: theirs']);
  assert.equal(w.run(['lint']).code, 0);
});

test('claim and release change one line: every word somebody wrote by hand stays', () => {
  const w = world();
  const byHand = body('H-9').replace('- Not built here: money.', 'Must not change: the API token, in prose.').replace('## Pointers', '## Context\nWhy it matters.\n\n## Pointers') + '\nA line after the footer.\n';
  w.fake.edit(2, { body: byHand });
  w.change.claim('H-9', 'tree-a');
  assert.equal(w.at(2).body, byHand.replace('appetite: M', 'appetite: M · built by: tree-a'));
  assert.ok(w.at(2).labels.includes('building') && w.at(2).labels.includes('mine'));
  assert.throws(() => w.change.claim('H-9', 'tree-b'), /being built by tree-a/);
  assert.throws(() => w.change.release('H-9', 'tree-b'), /by tree-a, not tree-b/);
  w.change.release('H-9', 'tree-a');
  assert.equal(w.at(2).body, byHand);
  assert.deepEqual(w.at(2).labels.filter((l) => l !== 'mine').sort(), ['now', 'roadmap']);
  assert.throws(() => w.change.release('H-9', 'tree-a'), /not being built/);
});

test('claim: refuses what may not be built', () => {
  const w = world([...seed(),
    { title: 'H-14: beside', labels: ['roadmap', 'now', 'building'], body: body('H-14', { touches: ['hub'], builder: 'other' }), parent: 1 },
    { title: 'H-15: thin', labels: ['roadmap', 'now'], body: body('H-15', { check: undefined, touches: ['web'] }), parent: 1 },
    { title: 'S-12: a phone', labels: ['roadmap', 'now', 'needs-owner'], body: body('S-12', { owner: 'A phone.', touches: ['docs'] }), parent: 1 },
    { title: 'H-16: by a stranger', labels: ['roadmap', 'now'], body: body('H-16', { touches: ['node'] }), parent: 1, author: 'a-stranger' }]);
  const no = (ref, why, me = 'me') => refused(w, () => w.change.claim(ref, me), why);
  no('B-1', /is an epic/);
  no('H-11', /is closed/);
  no('H-10', /not `now`[\s\S]*blocked by #2/);
  no('H-99', /no issue of the roadmap/);
  no('H-9', /touches what #6 is changing/);
  no('H-15', /Done check/);
  no('S-12', /needs the owner/);
  no('H-16', /opened by another account/);
  no('H-9', /plain name/, 'a b; rm -rf x');
  no('H-9', /plain name/, 'jane.doe' + '@acme.io');
});

test('claim: five at once, and no sixth', () => {
  const five = [12, 13, 14, 15, 16].map((n) => ({ title: `H-${n}: t`, labels: ['roadmap', 'now', 'building'], body: body(`H-${n}`, { builder: 'x' }), parent: 1 }));
  refused(world([...seed(), ...five]), () => { const w = world([...seed(), ...five]); w.change.claim('H-9', 'me'); }, /one too many: 5/);
  world([...seed(), ...five.slice(1)]).change.claim('H-9', 'me');
});

test('claim: of two agents at the same moment, one wins and the other is told', () => {
  // The same task: the other wrote last.
  const same = world();
  same.fake.onWrite = null;
  const sleep = same.hub.sleep;
  same.hub.sleep = (ms) => { sleep(ms); same.fake.edit(2, { body: same.at(2).body.replace('built by: me', 'built by: faster') }); };
  assert.throws(() => same.change.claim('H-9', 'me'), /went to faster/);
  assert.ok(same.slept.includes(5000), 'it waits for a slower agent\'s write before it looks');
  assert.ok(same.at(2).labels.includes('building'), 'the winner keeps it');
  // Two tasks that touch the same component: the higher number gives way, the lower stays.
  const pair = () => world([...seed(), { title: 'H-12: near', labels: ['roadmap', 'now'], body: body('H-12', { touches: ['hub/h-9/store'] }), parent: 1 }]);
  const other = (w, n) => { w.hub.sleep = () => w.fake.edit(n, { labels: [...w.at(n).labels, 'building'] }); };
  const high = pair(); other(high, 2);
  assert.throws(() => high.change.claim('H-12', 'me'), /given back: #2 was claimed at the same moment/);
  assert.equal(high.at(6).body, body('H-12', { touches: ['hub/h-9/store'] }));
  assert.ok(!high.at(6).labels.includes('building'));
  const low = pair(); other(low, 6);
  low.change.claim('H-9', 'me');
  // One too many at once: the same rule.
  const four = [12, 13, 14, 15].map((n) => ({ title: `H-${n}: t`, labels: ['roadmap', 'now', 'building'], body: body(`H-${n}`, { builder: 'x' }), parent: 1 }));
  const full = world([...seed(), ...four, { title: 'H-17: a', labels: ['roadmap', 'now'], body: body('H-17'), parent: 1 }, { title: 'H-18: b', labels: ['roadmap', 'now'], body: body('H-18'), parent: 1 }]);
  other(full, 10);
  assert.throws(() => full.change.claim('H-18', 'me'), /given back: 5 others/);
});

test('link: adds, removes and moves; refuses a bad link whole; repairs a blocker that is no roadmap issue', () => {
  const w = world([...seed(), { title: 'B-2: proof', labels: ['roadmap', 'epic', 'next'], body: body('B-2') }]);
  refused(w, () => w.change.link('H-9', { add: ['H-10'] }), /cycle/);
  refused(w, () => w.change.link('H-9', { add: ['H-9'] }), /wait for itself/);
  refused(w, () => w.change.link('H-10', { parent: 'B-2', add: ['H-98'] }), /H-98 is no issue/);
  refused(w, () => w.change.link('H-10', { parent: 'H-9' }), /not an epic/);
  refused(w, () => w.change.link('H-10', { parent: 'none' }), /no parent epic/);
  refused(w, () => w.change.link('H-10', { drop: ['H-11'] }), /does not wait for #4/);
  refused(w, () => w.change.link('H-10', {}), /say what to link/);
  w.change.link('H-10', { parent: 'B-2', drop: ['H-9'] });
  assert.deepEqual([w.at(3).parent, w.at(3).blockedBy], [6, []]);
  w.change.link('H-10', { add: ['H-9'] });
  w.fake.edit(6, { parent: 1 });
  w.change.link('B-2', { parent: 'none' });
  assert.equal(w.at(6).parent, null);
  const stray = w.fake.add({ title: 'a bug', labels: ['bug'] });
  w.fake.edit(3, { blockedBy: [stray.number, 2] });
  w.change.link('H-10', { drop: [`#${stray.number}`] });
  assert.deepEqual([w.at(3).blockedBy, w.at(3).parent], [[2], 6]);
});

test('close: as not planned, with why; never what is being built, has open tasks, or is waited for', () => {
  const w = world();
  refused(w, () => w.change.close('H-9', 'why'), /these wait for it: #3 H-10/);
  refused(w, () => w.change.close('B-1', 'why'), /still has open tasks: #2 H-9, #3 H-10/);
  refused(w, () => w.change.close('H-10', ' '), /say why/);
  refused(w, () => w.change.close('H-10', 'ask jane.doe' + '@acme.io'), /email/);
  refused(w, () => w.change.close('H-11', 'why'), /already closed/);
  w.change.claim('H-9', 'tree-a');
  refused(w, () => w.change.close('H-9', 'why'), /being built by tree-a/);
  w.change.close('H-10', 'the owner changed their mind\n');
  assert.deepEqual([w.at(3).state, w.at(3).reason, w.at(3).comments], ['closed', 'NOT_PLANNED', ['Closed as not planned: the owner changed their mind']]);
  const bug = w.fake.add({ title: 'a bug', labels: ['bug'] }), pull = w.fake.add({ title: 'a change', pull: true });
  w.change.close(`#${bug.number}`, 'fixed elsewhere');
  assert.equal(w.at(bug.number).state, 'closed');
  refused(w, () => w.change.close(`#${pull.number}`, 'x'), /is a pull request/);
});

test('a blocker closed on GitHub without being built still holds, and lint says so', () => {
  const w = world();
  w.fake.edit(2, { state: 'closed', reason: 'NOT_PLANNED' });
  assert.doesNotMatch(w.run(['ready']).out, /H-10/);
  assert.match(w.run(['lint']).out, /H-10: waits for #2, which was closed without being built/);
  w.fake.edit(2, { reason: 'COMPLETED' });
  assert.match(w.run(['ready']).out, /H-10/);
});

test('every write is the repository owner\'s account; without its login nothing is written and no secret is shown', () => {
  const w = world(seed(), { logins: ['somebody-else'] });
  refused(w, () => w.change.claim('H-9', 'me'), (e) => /no login for the-owner/.test(e.message) && !/gho_|token-of/.test(e.message));
  const ok = world();
  ok.change.claim('H-9', 'me');
  assert.doesNotMatch(ok.said.join('\n'), /token-of/);
  assert.deepEqual(ghEnv({ PATH: 'p', GH_REPO: 'other/repo', GH_HOST: 'elsewhere', GH_TOKEN: 'active' }, 'owners'), { PATH: 'p', GH_HOST: 'github.com', GH_TOKEN: 'owners' });
  assert.deepEqual(ghEnv({ GH_TOKEN: 'active' }), { GH_HOST: 'github.com', GH_TOKEN: 'active' }, 'a read keeps the active account');
});

test('the whole roadmap is read, however many pages it takes', () => {
  const w = world(seed(), { page: 2 });
  assert.deepEqual(w.hub.issues().map((i) => i.number), [1, 2, 3, 4, 5]);
});

test('the commands: what they print, and that a mistake is refused rather than ignored', () => {
  const w = world();
  assert.deepEqual(w.run(['lint']), { code: 0, out: '✓ the roadmap: 3 open issues in shape' });
  const exported = w.run(['export', 'H-9', 'H-10']).out;
  assert.match(w.run(['apply', 'f'], { f: exported }).out, /update #2 \(nothing to change\)[\s\S]*update #3 \(nothing to change\)/);
  assert.match(w.run(['apply', 'f', '--dry-run'], { f: JSON.stringify([task('H-12')]) }).out, /would create/);
  refused(w, () => w.run(['apply', 'f', '--dryrun'], { f: JSON.stringify([task('H-12')]) }), /apply has no --dryrun/);
  refused(w, () => w.run(['link', 'H-9', '--blockedby', 'H-10']), /link has no --blockedby/);
  refused(w, () => w.run(['claim', 'H-9', '--as']), /--as needs a value/);
  refused(w, () => w.run(['claim', 'H-9', 'H-10']), /takes 1 argument/);
  refused(w, () => w.run(['close', 'H-10']), /takes 2 argument/);
  refused(w, () => w.run(['idea', 'f'], { f: '\n' }), /the file is empty/);
  refused(w, () => w.run(['idea', 'f'], { f: 'mail jane.doe' + '@acme.io' }), /email/);
  w.run(['idea', 'f'], { f: 'a lamp that `blinks` $HOME\nwhy not\n' });
  assert.deepEqual([w.at(6).title, w.at(6).body, w.at(6).labels], ['a lamp that `blinks` $HOME', 'why not', ['idea']]);
  assert.match(w.run(['list']).out, /^#1 B-1: cards .*\n {4}#2 H-9.*\n {4}#3 H-10.*\nideas \(the inbox\)\n {4}#5 a thought/);
  assert.match(w.run(['waves']).out, /Wave 1\n {4}#2 .*\nWave 2\n {4}#3 .*after #2/);
  assert.match(w.run(['show', 'H-10']).out, /last edited t3[\s\S]*parent: #1 · waits for: #2[\s\S]*## Outcome/);
  assert.equal(w.run(['next-id', 'H']).out, 'H-12');
  w.run(['claim', 'H-9']);
  assert.match(w.run(['ready']).out, /Being built: 1 of 5\n.*built by tree-a/);
  w.run(['release', 'H-9']);
  w.run(['link', 'H-10', '--unblock', 'H-9']);
  assert.deepEqual(w.at(3).blockedBy, []);
  w.run(['close', 'H-10', 'f'], { f: 'no longer wanted' });
  assert.equal(w.at(3).state, 'closed');
  assert.match(w.run(['labels']).out, /labels in step/);
  assert.deepEqual(new Set(w.fake.labels), new Set(['bug', ...Object.keys(LABELS)]));
  assert.equal(w.run(['nonsense']).code, 2);
  assert.match(w.run([]).out, /^node tools\/roadmap/);
  w.fake.edit(2, { labels: ['roadmap'] });
  assert.equal(w.run(['lint']).code, 1);
});
