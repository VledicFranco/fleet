// Applying a list of tasks (change.mjs), against a fake gh: no network, no login.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fields, textChanges } from './model.mjs';
import { body, refused, seed, snapshot, task, world } from './world.testkit.mjs';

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
  refused(w, () => w.change.apply([{ ...asRead, done: 'x' }]), /the text of #2 changed since the file was made: export it again/);
  for (const asRead of [undefined, '', '2026-12-20T10:51:39Z']) refused(w, () => w.change.apply([{ number: 2, asRead, done: 'x' }]), /needs the `asRead`/);
  refused(w, () => w.change.apply([{ number: 2, blockedBy: ['H-11'] }]), /needs the `asRead`/);
});

test('apply: a link somebody changed since the file was made is never undone, though GitHub does not date it', () => {
  const two = () => world([...seed(), { title: 'B-2: proof', labels: ['roadmap', 'epic', 'next'], body: body('B-2') }]);
  for (const change of [{ parent: 'B-2' }, { drop: ['H-9'] }, { add: ['H-11'] }]) {
    const w = two();
    const [asRead] = w.read('H-10');
    const dated = w.at(3).updatedAt;
    w.change.link('H-10', change);
    assert.equal(w.at(3).updatedAt, dated);
    refused(w, () => w.change.apply([{ ...asRead, done: 'x' }]), /the (epic|blockers) of #3 changed since the file was made/);
    // A file that says nothing about links undoes none of them.
    w.change.apply([{ number: 3, asRead: asRead.asRead, done: 'x' }]);
    assert.equal(fields(w.at(3).body).done, 'x');
  }
});

test('apply: an update that stops half-way is finished by the same file, wherever it stopped', () => {
  for (const stop of ['POST issues/6/sub_issues', 'POST issues/3/dependencies/blocked_by', 'DELETE issues/3/dependencies/blocked_by/9002', 'PATCH issues/3']) {
    const w = world([...seed(), { title: 'B-2: proof', labels: ['roadmap', 'epic', 'next'], body: body('B-2') }, { title: 'H-12: c', labels: ['roadmap', 'later'], body: body('H-12'), parent: 1 }]);
    const [t] = w.read('H-10');
    const file = [{ ...t, parent: 'B-2', blockedBy: ['H-11', 'H-12'], horizon: 'later', done: 'half' }];
    w.fake.onWrite = (what) => { if (what === stop) throw new Error('502'); };
    assert.throws(() => w.change.apply(file), /Run the same file again/);
    w.fake.onWrite = null;
    w.change.apply(file);
    assert.deepEqual([w.at(3).parent, [...w.at(3).blockedBy].sort(), w.at(3).labels.includes('later'), fields(w.at(3).body).done], [6, [4, 7], true, 'half'], stop);
  }
});

test('apply: a blocker that goes is said before it goes', () => {
  const w = world();
  const [t] = w.read('H-10');
  w.change.apply([{ ...t, blockedBy: [] }], { dry: true });
  assert.match(w.said.at(-1), /would update #3 \(links\).*no longer after H-9/);
  assert.deepEqual(w.at(3).blockedBy, [2]);
});

test('apply: an edit between the check and the write stops it, whatever was edited', () => {
  const edits = [{ title: 'H-9: renamed' }, { body: 'new words' }, { labels: ['roadmap', 'later', 'mine'] }, { state: 'closed' }, { parent: null }, { blockedBy: [4] }];
  for (const change of edits) {
    const w = world();
    const [{ number, asRead }] = w.read('H-9');
    w.fake.onLook = () => { w.fake.onLook = null; w.fake.edit(2, change); };
    assert.throws(() => w.change.apply([{ number, asRead, done: 'x', parent: 'B-1', blockedBy: ['H-11'] }]), /edited since it was read/);
    assert.deepEqual(w.fake.writes, []);
  }
});

test('apply: the dry run says what each part of the text loses, and prints it, so a yes sees it', () => {
  const ac = ['one', 'two', 'three'].map((n) => `Fleet shall do ${n}.`);
  const w = world([...seed(), { title: 'H-12: c', labels: ['roadmap', 'now'], body: body('H-12', { ac, outcome: 'First.\nSecond.' }), parent: 1 }]);
  const dry = (over) => { const [{ number, asRead }] = w.read('H-12'); w.run(['apply', 'f', '--dry-run'], { f: JSON.stringify([{ number, asRead, ...over }]) }); const [first, ...lost] = w.said.at(-1).split('\n').map((l) => l.trim()); return [/would update #6 \(([^)]*)\)/.exec(first)[1], ...lost]; };
  assert.deepEqual(dry({ ac: [ac[0], 'Fleet shall do four.'], outcome: 'First.' }), ['outcome reworded; ac: 2 of 3 gone, 1 new', 'outcome was: First.', 'Second.', `ac gone: ${ac[1]}`, `ac gone: ${ac[2]}`]);
  assert.deepEqual(dry({ ac: [...ac].reverse() }), ['ac: renumbered']);
  assert.deepEqual(dry({ ac: ['Fleet shall do four.', ...ac] }), ['ac: 1 new, renumbered']);
  assert.deepEqual(dry({ ac: [...ac, ac[2]] }), ['ac: 1 new'], 'a double counts');
  assert.deepEqual(dry({ ac: [ac[0], ac[2]] }), ['ac: 1 of 3 gone, renumbered', `ac gone: ${ac[1]}`]);
  assert.deepEqual(dry({ bounds: [], done: 'a part', left: 'the rest', pointers: ['Revive when it is slow.', '`docs/spec.md`'] }), ['bounds: 1 of 1 gone; pointers: 1 new, reordered; done new; left new', 'bounds gone: Not built here: money.']);
  assert.deepEqual(dry({ title: 'renamed', horizon: 'next', blockedBy: ['H-9'], check: '`npm run e2e`' }), ['title; check reworded; labels; links', 'title was: H-12: c', 'check was: `npm test`']);
  assert.deepEqual(dry({ check: '', horizon: 'later' }), ['check gone; labels', 'check was: `npm test`']);
  assert.equal(w.fake.writes.length, 0);
  w.update('H-12', { check: '`npm run e2e`' });
  assert.doesNotMatch(w.said.at(-1), /\n/, 'the real run says it in one line');
});

test('the words for a list are never empty, whatever its doubles do', () => {
  const text = (xs) => `## Pointers\n${xs.map((x) => `- ${x}`).join('\n')}`;
  assert.deepEqual(textChanges(text(['a', 'b', 'a', 'b']), text(['a', 'b', 'b', 'a'])), { said: ['pointers: reordered'], lost: [] });
});

test('apply: a criterion written before the one-«shall» check stays as it is until somebody changes it', () => {
  const two = 'Fleet shall show it, and it shall stay.';
  const w = world([...seed(), { title: 'H-12: c', labels: ['roadmap', 'later'], body: body('H-12', { ac: [two] }), parent: 1 }]);
  w.update('H-12', { ac: [two, 'Fleet shall keep it.'] });
  assert.equal(fields(w.at(6).body).ac.length, 2);
  refused(w, () => w.update('H-12', { ac: [`${two} And it shall shine.`] }), /one «shall»/);
});

test('apply: an edit that lands while the links are being written is not overwritten', () => {
  const w = world();
  const [t] = w.read('H-10');
  w.fake.onWrite = (what) => { if (what.startsWith('DELETE')) w.fake.edit(3, { body: `${w.at(3).body}\nsomebody's words` }); };
  assert.throws(() => w.change.apply([{ ...t, blockedBy: [], done: 'x' }]), /edited since it was read/);
  assert.match(w.at(3).body, /somebody's words/);
});

test('apply: an ID somebody has is never overwritten, and a closed task is never rewritten', () => {
  const w = world();
  refused(w, () => w.change.apply([task('H-9')]), /H-9 is already #2/);
  refused(w, () => w.change.apply([task('H-11')]), /H-11 is already #4/);
  const [{ number: _n, asRead: _a, ...again }] = w.read('#4');
  refused(w, () => w.change.apply([again]), /H-11 is already #4/);
  refused(w, () => w.change.apply([{ number: 4, done: 'x' }]), /#4 is closed/);
  refused(w, () => w.change.apply([task('H-9', { number: 3 })]), /#3 is H-10, not H-9/);
  refused(w, () => w.update('H-9', { id: 'H-9', ids: 'H-77' }), /an ID never changes/);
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
    for (const home of ['C:\\Users' + '\\jane\\notes', 'C:\\\\Users' + '\\\\jane', '/c/Users' + '/jane/notes', 'c:/Users' + '/jane']) bad({ pointers: [`see ${home}`] }, /home directory/);
    bad({ parent: 'B-7' }, /B-7 is no issue/);
    bad({ blockedBy: ['Z-1'] }, /Z-1 is no issue/);
    bad({ blockedBy: ['H-13'] }, /wait for itself/);
    bad({ outcome: undefined }, /no outcome/);
    bad({ horizon: 'now' }, /numbered acceptance/);
    bad({ horizon: undefined }, /0 horizon labels/);
    bad({ ac: ['Fleet shall show it, and it shall stay.'] }, /one «shall»/);
    bad({ ac: ['Fleet shows it.'] }, /one «shall»/);
    bad({ parent: 'H-9' }, /not an epic/);
    bad({ id: undefined }, /needs an ID/);
    bad({ title: 'H-13: twice' }, /without the ID/);
    bad({ screen: 'Less.', moves: [], outcome: 'Maintenance: tidy.' }, /name them, or say it in the outcome/);
    bad({ id: 'H-3' }, /not a free task ID/);
    bad({ id: 'P-9' }, /not a free task ID/);
    bad({ outcome: 'Ask @' + 'somebody about it.' }, /would notify @somebody/);
    bad({ touches: ['Hub/'] }, /nobody could compare/);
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

test('apply: an issue whose shape was edited by hand is not rewritten, and its links still move', () => {
  const w = world();
  w.fake.edit(2, { body: `${body('H-9')}\nP.S. one more thing` });
  refused(w, () => w.update('H-9', { done: 'x' }), /edited by hand/);
  w.change.link('H-9', { add: ['H-11'] });
  assert.deepEqual([w.at(2).blockedBy, w.at(2).body.endsWith('one more thing')], [[4], true]);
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
  // What somebody changed since is theirs: the file is not applied over it.
  w.change.link('H-13', { add: ['H-9'] });
  w.fake.edit(6, { labels: ['roadmap', 'next'] });
  const before = snapshot(w);
  w.change.apply(file);
  assert.equal(snapshot(w), before);
  assert.match(w.said.at(-1), /left #8 as it is.*\(already written\)/);
  // The same when somebody claimed it or edited its words: the rest of the file still goes on.
  w.fake.edit(6, { body: w.at(6).body.replace('Fine.', 'Better.') });
  w.change.apply([...file, task('H-15')]);
  assert.match(w.said.at(-4), /left #6 as it is.*its text is not the file's/);
  assert.deepEqual([w.at(9).title, /Better\./.test(w.at(6).body)], ['H-15: about H-15', true]);
  refused(w, () => w.change.apply([task('H-12', { title: 'something else' })]), /H-12 is already #6/);
  w.fake.edit(6, { labels: ['roadmap'] });
  refused(w, () => w.change.apply([task('H-12')]), /H-12 is already #6/, 'half-way, and not with these words');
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

test('apply: a list that makes an idea a task can be run again, wherever it stopped, and the idea is quoted once', () => {
  const file = [task('H-12', { from: 5, blockedBy: ['H-9'] }), task('H-13')];
  for (const stop of ['POST issues/5/comments', 'POST issues/1/sub_issues', 'PATCH issues/5', 'POST issues']) {
    const w = world();
    w.fake.onWrite = (what) => { if (what === stop) throw new Error('502'); };
    assert.throws(() => w.change.apply(file), /Run the same file again/);
    w.fake.onWrite = null;
    w.change.apply(file);
    assert.deepEqual([w.at(5).title, w.at(5).comments.length, w.at(5).blockedBy, w.at(6).title, w.fake.issues.size], ['H-12: about H-12', 1, [2], 'H-13: about H-13', 6], stop);
    const before = snapshot(w);
    w.change.apply(file);
    assert.equal(snapshot(w), before, 'a finished file changes nothing');
    w.fake.edit(5, { body: w.at(5).body.replace('Fine.', 'Better.') });
    w.change.apply([...file, task('H-14')]);
    assert.match(w.at(5).body, /Better\./);
    w.fake.edit(5, { labels: ['roadmap'] });
    refused(w, () => w.change.apply(file), /#5 is not an idea/);
  }
});

test('apply: an idea that holds private text is not quoted into a comment', () => {
  const w = world();
  w.fake.edit(5, { body: 'ask jane.doe' + '@acme.io' });
  refused(w, () => w.change.apply([task('H-12', { from: 5 })]), /the idea #5 holds private text[\s\S]*take it out on GitHub first/);
});

test('two agents take the same ID at once: both are told, and renumber moves one of them', () => {
  const w = world();
  w.fake.onWrite = (what) => { if (what === 'POST issues') { w.fake.onWrite = null; w.fake.add({ title: 'H-12: theirs', labels: ['roadmap', 'later'], body: body('H-12'), parent: 1 }); } };
  assert.throws(() => w.change.apply([task('H-12')]), /another agent took the same ID[\s\S]*#7 H-12: H-12 is also #6[\s\S]*renumber/);
  refused(w, () => w.change.renumber('#2'), /an ID never changes/);
  refused(w, () => w.change.renumber('#6'), /had it first/);
  w.update('H-9', { done: 'beside old twins' });
  w.change.renumber('#7');
  assert.deepEqual([w.at(7).title, fields(w.at(7).body).id, w.at(6).title], ['H-13: about H-12', 'H-13', 'H-12: theirs']);
  assert.equal(w.run(['lint']).code, 0);
  // The next free ID goes to somebody else while it is being written.
  w.fake.edit(7, { title: 'H-12: about H-12', body: body('H-12') });
  w.fake.add({ title: 'H-12: third', labels: ['roadmap', 'later'], body: body('H-12'), parent: 1 });
  w.fake.onWrite = (what) => { if (what === 'PATCH issues/8') w.fake.edit(7, { title: 'H-13: about H-12', body: body('H-13') }); };
  assert.throws(() => w.change.renumber('#8'), /H-13 was taken by #7 at the same moment: run renumber 8 again/);
  w.change.renumber('#8');
  assert.equal(w.at(8).title, 'H-14: third');
  assert.equal(w.run(['lint']).code, 0);
  // One ID of several, when another begins with it.
  w.fake.add({ title: 'H-140, H-14: two at once', labels: ['roadmap', 'later'], body: body('H-140'), parent: 1 });
  w.change.renumber('9');
  assert.deepEqual([w.at(9).title, fields(w.at(9).body).id], ['H-140, H-141: two at once', 'H-140']);
});
