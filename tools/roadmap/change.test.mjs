// Changing the roadmap (change.mjs, github.mjs, the commands), against a fake gh: no network, no login.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { changer } from './change.mjs';
import { fakeGh } from './fake-gh.testkit.mjs';
import { github } from './github.mjs';
import { fields, render } from './model.mjs';
import { main } from './roadmap.mjs';

const body = (id, over = {}) => render({ id, outcome: 'The owner answers in one tap.', moves: ['Decide'], screen: 'Fewer questions.', ac: ['When asked, Fleet shall show a card.'], check: '`npm test`', bounds: ['Not built here: money.'], pointers: ['`docs/spec.md`'], touches: [`hub/${id.toLowerCase()}`], appetite: 'M', ...over });
const seed = () => [
  { title: 'B-1: cards', labels: ['roadmap', 'epic', 'now'], body: body('B-1') },
  { title: 'H-9: one card', labels: ['roadmap', 'now', 'mine'], body: body('H-9'), parent: 1 },
  { title: 'H-10: rules', labels: ['roadmap', 'next'], body: body('H-10'), parent: 1, blockedBy: [2] },
  { title: 'H-11: done long ago', labels: ['roadmap', 'now'], body: body('H-11'), parent: 1, state: 'closed' },
  { title: 'a thought', labels: ['idea'], body: 'in their words' },
];
function world(issues = seed(), options) {
  const fake = fakeGh(issues, options);
  const said = [];
  const hub = github({ gh: fake.gh, sleep: () => {} });
  const say = (l) => said.push(l);
  return { fake, said, hub, say, change: changer(hub, { say }), at: (n) => fake.issues.get(n) };
}
const untouched = (w, run, why) => { assert.throws(run, why); assert.deepEqual(w.fake.writes, [], 'nothing was written'); };

test('apply: an update keeps every part, label and link it does not name', () => {
  const w = world();
  w.at(2).labels.push('building');
  w.change.apply([{ number: 2, done: 'the page half', left: 'the hub half' }]);
  assert.deepEqual(fields(w.at(2).body), { ...fields(body('H-9')), done: 'the page half', left: 'the hub half' });
  assert.equal(w.at(2).title, 'H-9: one card');
  assert.deepEqual([...w.at(2).labels].sort(), ['building', 'mine', 'now', 'roadmap']);
  assert.equal(w.at(2).parent, 1);
  assert.deepEqual(w.fake.writes, ['PATCH issues/2']);
});

test('apply: new labels replace the managed ones, never the claim or a label that is not the roadmap\'s', () => {
  const w = world();
  w.at(2).labels.push('building');
  w.change.apply([{ number: 2, labels: ['now', 'spike'] }]);
  assert.deepEqual([...w.at(2).labels].sort(), ['building', 'mine', 'now', 'roadmap', 'spike']);
});

test('apply: an ID somebody has is never overwritten, and a closed task is never rewritten', () => {
  const w = world();
  const task = { id: 'H-9', title: 'mine', labels: ['later'], parent: 'B-1', outcome: 'Other.', moves: ['Act'] };
  untouched(w, () => w.change.apply([task]), /H-9: is already #2/);
  untouched(w, () => w.change.apply([{ ...task, id: 'H-11' }]), /H-11: is already #4/);
  untouched(w, () => w.change.apply([{ number: 4, done: 'x' }]), /#4 is closed/);
  untouched(w, () => w.change.apply([{ ...task, number: 3 }]), /#3 is H-10, not H-9/);
  untouched(w, () => w.change.apply([{ ...task, id: 'H-12' }, { ...task, id: 'H-12' }]), /H-12: is already/);
});

test('apply: everything is checked before the first write, and a dry run checks the same', () => {
  const good = { id: 'H-12', title: 'ok', labels: ['later'], parent: 'B-1', outcome: 'Fine.', moves: ['Act'] };
  for (const dry of [false, true]) {
    const w = world();
    const bad = (over, why) => untouched(w, () => w.change.apply([good, { ...good, id: 'H-13', ...over }], { dry }), why);
    bad({ pointers: ['ask someone@example.org'] }, /email address/);
    bad({ pointers: ['see /home/someone/notes'] }, /home path/);
    bad({ parent: 'B-7' }, /B-7 is no issue/);
    bad({ blockedBy: ['Z-1'] }, /Z-1 is no issue/);
    bad({ blockedBy: ['H-13'] }, /wait for itself/);
    bad({ outcome: undefined }, /no outcome/);
    bad({ labels: ['soon'] }, /unknown label soon/);
    bad({ labels: ['now'] }, /numbered acceptance/);
    bad({ parent: 'H-9' }, /not an epic/);
    bad({ id: undefined }, /no ID/);
  }
});

test('apply: creates tasks with links to each other, whatever their order in the file', () => {
  const w = world();
  const t = { labels: ['later'], outcome: 'Fine.', moves: ['Act'] };
  w.change.apply([{ ...t, id: 'H-13', title: 'second', parent: 'B-9', blockedBy: ['H-12', 'H-9'] }, { ...t, id: 'H-12', title: 'first', parent: 'B-9' }, { ...t, id: 'B-9', title: 'epic', labels: ['epic', 'later'], ac: ['Fleet shall be.'] }]);
  const [second, first, epic] = [6, 7, 8].map(w.at);
  assert.equal(second.title, 'H-13: second');
  assert.deepEqual(second.blockedBy, [first.number, 2]);
  assert.deepEqual([first.parent, second.parent, epic.parent], [8, 8, null]);
});

test('apply: an idea becomes the task, in the same issue', () => {
  const w = world();
  const t = { id: 'H-12', title: 'shaped', labels: ['later'], parent: 'B-1', outcome: 'Fine.', moves: ['Act'] };
  untouched(w, () => w.change.apply([{ ...t, from: 2 }]), /#2 is not an idea/);
  w.change.apply([{ ...t, from: 5 }]);
  assert.equal(w.at(5).title, 'H-12: shaped');
  assert.deepEqual([...w.at(5).labels].sort(), ['later', 'roadmap']);
  assert.equal(w.at(5).parent, 1);
  assert.equal(w.fake.issues.size, 5, 'no twin');
});

test('apply: an issue edited by hand out of shape, or edited since it was read, is not written', () => {
  const w = world();
  w.at(2).body += '\nP.S. one more thing';
  untouched(w, () => w.change.apply([{ number: 2, done: 'x' }]), /edited by hand/);
  const late = world();
  const read = late.hub.issues.bind(late.hub);
  late.hub.issues = () => { const all = read(); late.at(2).title = 'H-9: renamed meanwhile'; return all; };
  untouched(late, () => late.change.apply([{ number: 2, done: 'x' }]), /edited since it was read/);
});

test('claim: one holder, named in the issue; release is the holder\'s', () => {
  const w = world();
  w.change.claim('H-9', 'tree-a');
  assert.ok(w.at(2).labels.includes('building'));
  assert.equal(fields(w.at(2).body).builder, 'tree-a');
  assert.throws(() => w.change.claim('H-9', 'tree-b'), /being built by tree-a/);
  assert.throws(() => w.change.release('H-9', 'tree-b'), /by tree-a, not tree-b/);
  w.change.release('H-9', 'tree-a');
  assert.equal(w.at(2).body.trim(), body('H-9').trim());
  assert.ok(!w.at(2).labels.includes('building') && w.at(2).labels.includes('mine'));
  assert.throws(() => w.change.release('H-9', 'tree-a'), /not being built/);
});

test('claim: refuses what may not be built, and a race has one winner', () => {
  const w = world();
  const no = (ref, why) => untouched(w, () => w.change.claim(ref, 'me'), why);
  no('B-1', /is an epic/);
  no('H-11', /is closed/);
  no('H-10', /not `now`[\s\S]*blocked by #2/);
  no('H-99', /no issue of the roadmap/);
  w.fake.add({ title: 'H-14: beside', labels: ['roadmap', 'now', 'building'], body: body('H-14', { touches: ['hub'], builder: 'other' }), parent: 1 });
  no('H-9', /touches what #6 is changing/);
  const race = world();
  race.fake.afterPatch = (i) => { i.body = i.body.replace('built by: me', 'built by: faster'); };
  assert.throws(() => race.change.claim('H-9', 'me'), /went to faster/);
});

test('link: adds and removes, refuses a bad link whole, and repairs a blocker that is no roadmap issue', () => {
  const w = world();
  untouched(w, () => w.change.link('H-9', { add: ['H-10'] }), /cycle/);
  untouched(w, () => w.change.link('H-9', { add: ['H-9'] }), /wait for itself/);
  untouched(w, () => w.change.link('H-10', { parent: 'B-1', add: ['H-98'] }), /H-98 is no issue/);
  untouched(w, () => w.change.link('H-10', { parent: 'H-9' }), /not an epic/);
  w.change.link('H-10', { drop: ['H-9'] });
  assert.deepEqual(w.at(3).blockedBy, []);
  const stray = w.fake.add({ title: 'a bug', labels: ['bug'] });
  w.at(3).blockedBy = [stray.number, 2];
  w.change.link('H-10', { drop: [`#${stray.number}`] });
  assert.deepEqual(w.at(3).blockedBy, [2]);
  assert.equal(w.at(3).parent, 1);
});

test('idea and close: filed and closed as the owner\'s account, with nothing private in them', () => {
  const w = world();
  untouched(w, () => w.change.idea('mail someone@example.org'), /email/);
  w.change.idea('a lamp that blinks', 'why not');
  assert.deepEqual(w.at(6).labels, ['idea']);
  untouched(world(), () => world().change.close('H-9', ''), /say why/);
  w.change.close('#5', 'the owner changed their mind');
  assert.deepEqual([w.at(5).state, w.at(5).state_reason, w.at(5).comments.length], ['closed', 'not_planned', 1]);
});

test('every write is the repository owner\'s account; without its login nothing is written and no token is shown', () => {
  const w = world(seed(), { logins: ['somebody-else'] });
  assert.throws(() => w.change.claim('H-9', 'me'), (e) => /no login for the-owner/.test(e.message) && !/gho_|token-of/.test(e.message));
  assert.deepEqual(w.fake.writes, []);
  const ok = world();
  ok.change.claim('H-9', 'me');
  assert.doesNotMatch(ok.said.join('\n'), /token-of/);
});

test('the commands: export feeds apply, lint says pass or fail, an unknown one prints the usage', () => {
  const w = world();
  const run = (...argv) => { w.said.length = 0; const code = main(argv, { hub: w.hub, say: w.say, name: () => 'tree-a' }); return { code, out: w.said.join('\n') }; };
  assert.equal(run('lint').code, 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-roadmap-'));
  try {
    const file = path.join(dir, 'tasks.json');
    fs.writeFileSync(file, run('export', 'H-9', 'H-10').out);
    assert.match(run('apply', file).out, /update #2 \(links only\)[\s\S]*update #3 \(links only\)/);
    assert.deepEqual(w.fake.writes, [], 'what was exported is what is there');
  } finally { fs.rmSync(dir, { recursive: true }); }
  assert.match(run('claim', 'H-9').out, /built by tree-a/);
  assert.match(run('ready').out, /Being built: 1 of 5\n.*built by tree-a/);
  assert.match(run('show', 'H-10').out, /waits for: #2/);
  assert.equal(run('next-id', 'H').out, 'H-12');
  assert.equal(run('nonsense').code, 2);
  assert.throws(() => run('close', '#5', '--reason'), /--reason needs a value/);
  w.at(2).labels = ['roadmap'];
  assert.equal(run('lint').code, 1);
});
