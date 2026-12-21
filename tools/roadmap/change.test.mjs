// Claims, links, closing, the account and the commands, against a fake gh: no network, no login.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ghRuns } from './github.mjs';
import { LABELS } from './model.mjs';
import { main, worktreeName } from './roadmap.mjs';
import { body, refused, seed, task, world } from './world.testkit.mjs';

test('claim, release and renumber stop too when the issue was edited a moment before they write', () => {
  const late = (w, n, run) => { w.fake.onLook = () => { w.fake.onLook = null; w.fake.edit(n, { body: `${w.at(n).body}\nsomebody's words` }); }; const k = w.fake.writes.length; assert.throws(run, /edited since it was read/); assert.equal(w.fake.writes.length, k); assert.match(w.at(n).body, /somebody's words/); };
  const w = world([...seed(), { title: 'H-9: twin', labels: ['roadmap', 'later'], body: body('H-9'), parent: 1 }]);
  late(w, 6, () => w.change.renumber('#6'));
  w.change.renumber('#6');
  late(w, 2, () => w.change.claim('H-9', 'tree-a'));
  w.change.claim('H-9', 'tree-a');
  late(w, 2, () => w.change.release('H-9', 'tree-a'));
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
  // Half a claim, after somebody took the label off by hand: release clears the name, and it can be claimed again.
  w.change.claim('H-9', 'tree-a');
  w.fake.edit(2, { labels: ['roadmap', 'now', 'mine'] });
  w.change.release('H-9', 'tree-a');
  assert.equal(w.at(2).body, byHand);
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

test('work somebody began without claiming it is shown, and claimed only by one who looked', () => {
  const w = world([...seed(), { title: 'H-12: beside', labels: ['roadmap', 'now'], body: body('H-12', { touches: ['hub/h-9/store'] }), parent: 1 }]);
  w.branches.push('worktree-h9-cards', 'origin-h91', 'ah9', 'h99-other', 'H_10.page', 'b1-cards');
  const { out } = w.run(['ready']);
  assert.match(out, /0 of 5, so 5 more can be claimed\n\nPerhaps begun[^\n]*\n {4}#2 H-9[^\n]* 1 wait for it {2}on worktree-h9-cards\n {4}#3 H-10[^\n]* after #2 H-9 {2}on H_10\.page\n/);
  assert.doesNotMatch(out, /(lane \d+ {2}|held {4})#2/);
  assert.match(out, /lane 1 {2}#6 H-12.*look first at #2 H-9, perhaps begun: same component/, 'not held: a claim would take it');
  assert.doesNotMatch(out, /on b1-cards/, 'an epic is never begun itself');
  assert.match(w.run(['show', 'H-9']).out, /perhaps begun on: worktree-h9-cards\n/);
  assert.match(w.run(['show', 'B-1']).out, /its open tasks:\n {4}#2 H-9[^\n]* on worktree-h9-cards\n/);
  refused(w, () => w.run(['claim', 'H-9']), /may be begun already, on worktree-h9-cards: look there first/);
  w.run(['claim', 'H-9', '--seen']);
  assert.ok(w.at(2).labels.includes('building'));
  assert.doesNotMatch(w.run(['show', 'H-9']).out, /perhaps begun/, 'a claimed task says who builds it, not that somebody may');
  assert.doesNotMatch(w.run(['ready']).out, /#2 H-9[^\n]* on worktree-h9/);
});

test('a blocker that is built is no longer named as one, by link or by show', () => {
  const w = world();
  w.run(['link', 'H-10', '--blocked-by', 'H-11']);
  assert.match(w.said.at(-1), /H-10.*waits for #2 {2}\(already done: #4\)$/);
  assert.match(w.run(['show', 'H-11']).out, /blocks: nothing\n/);
  w.run(['link', 'H-10', '--unblock', 'H-9']);
  assert.match(w.said.at(-1), /waits for nothing open$/);
  Object.assign(w.at(4), { reason: 'NOT_PLANNED' });
  assert.match(w.run(['show', 'H-11']).out, /blocks: #3 H-10\n/, 'one closed without being built still holds');
  w.at(1).blockedBy = [5];
  w.run(['link', 'H-10', '--blocked-by', 'H-9']);
  assert.match(w.said.at(-1), /waits for (?=.*#2)(?=.*#4)(?=.*#5)/, 'its epic\'s blockers too');
  assert.doesNotMatch(w.said.at(-1), /already done/);
});

test('export --out writes the file itself: a shell that rewrites text never touches it', (t) => {
  const w = world();
  const files = {};
  const { out } = w.run(['export', 'H-9', 'H-10', '--out', 'f.json'], files);
  assert.equal(out, '2 in f.json');
  assert.deepEqual(JSON.parse(files['f.json']), w.read('H-9', 'H-10'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-roadmap-')), 'f.json');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  const real = () => main(['export', 'H-9', '--out', file], { hub: w.hub, say: () => {} });
  real();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), w.read('H-9'));
  assert.throws(real, /exist/, 'an edited file is never overwritten');
});

test('claim: five at once, and no sixth', () => {
  const five = [12, 13, 14, 15, 16].map((n) => ({ title: `H-${n}: t`, labels: ['roadmap', 'now', 'building'], body: body(`H-${n}`, { builder: 'x' }), parent: 1 }));
  refused(world([...seed(), ...five]), () => { const w = world([...seed(), ...five]); w.change.claim('H-9', 'me'); }, /one too many: 5/);
  assert.match(world([...seed(), ...five]).run(['ready']).out, /5 of 5, so 0 more can be claimed[\s\S]*\nFree, but the limit is reached/);
  const w = world([...seed(), ...five.slice(1)]);
  assert.match(w.run(['ready']).out, /so 1 more can be claimed[\s\S]*\nCan be built now/);
  w.change.claim('H-9', 'me');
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
  // The same when the two newcomers have lower numbers than the four already being built.
  const low2 = [...four.map((t, k) => ({ ...t, number: 20 + k }))];
  const under = (n) => { const w = world([...seed(), { title: 'H-17: a', labels: ['roadmap', 'now'], body: body('H-17'), parent: 1 }, ...low2]); other(w, n); return w; };
  under(6).change.claim('H-9', 'me');
  assert.throws(() => under(2).change.claim('H-17', 'me'), /given back: 5 others/);
});

test('claim: one that was written and then lost the network says so; a claim is never taken for the caller\'s own', () => {
  const w = world();
  let reads = 0;
  w.fake.onRead = () => { if (++reads === 2) throw new Error('timeout'); };
  assert.throws(() => w.change.claim('H-9', 'tree-a'), /is claimed, but[\s\S]*timeout[\s\S]*release it and claim it again/);
  refused(w, () => w.change.claim('H-9', 'tree-a'), /is being built by tree-a/);
  w.change.release('H-9', 'tree-a');
  w.change.claim('H-9', 'tree-a');
  assert.match(w.said.at(-1), /being built by tree-a/);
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
  w.fake.edit(4, { reason: 'NOT_PLANNED' });
  refused(w, () => w.change.link('H-10', { add: ['H-11'] }), /closed without being built/);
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
  refused(w, () => w.change.close('B-1', 'proven', { done: true }), /still has open tasks/);
  w.change.close('H-10', 'the owner changed their mind\n');
  assert.deepEqual([w.at(3).state, w.at(3).reason, w.at(3).comments], ['closed', 'NOT_PLANNED', ['Closed as not planned: the owner changed their mind']]);
  const bug = w.fake.add({ title: 'a bug', labels: ['bug'] }), pull = w.fake.add({ title: 'a change', pull: true });
  w.change.close(`#${bug.number}`, 'fixed elsewhere');
  assert.equal(w.at(bug.number).state, 'closed');
  refused(w, () => w.change.close(`#${pull.number}`, 'x'), /Could not resolve to an Issue/);
});

test('close --done: an epic whose outcome holds is closed as done, and frees what waited for it', () => {
  const w = world([...seed(), { title: 'B-2: proof', labels: ['roadmap', 'epic', 'next'], body: body('B-2') }, { title: 'H-12: c', labels: ['roadmap', 'now'], body: body('H-12'), parent: 1, blockedBy: [6] }]);
  assert.doesNotMatch(w.run(['ready']).out, /H-12/);
  refused(w, () => w.change.close('H-12', 'built', { done: true }), /H-12 is no epic: a task is closed by the commit/);
  w.run(['close', 'B-2', 'f', '--done'], { f: 'its three criteria hold' });
  assert.deepEqual([w.at(6).reason, w.at(6).comments], ['COMPLETED', ['Closed as done: its three criteria hold']]);
  assert.match(w.run(['ready']).out, /H-12/);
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
  assert.deepEqual(ghRuns({ PATH: 'p', GH_REPO: 'other/repo', GH_HOST: 'elsewhere', GH_TOKEN: 'active' }, 'owners'), { cwd: import.meta.dirname, env: { PATH: 'p', GH_HOST: 'github.com', GH_TOKEN: 'owners' } }, 'this checkout\'s repository');
  assert.deepEqual(ghRuns({ GH_TOKEN: 'active' }).env, { GH_HOST: 'github.com', GH_TOKEN: 'active' }, 'a read keeps the active account');
});

test('a claim is named after the worktree the tool is in, not the folder of the shell', () => {
  const was = process.cwd();
  process.chdir(os.tmpdir());
  try { assert.equal(worktreeName(), path.basename(path.join(import.meta.dirname, '../..'))); } finally { process.chdir(was); }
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
  refused(w, () => w.run(['link', 'H-10', '--blocked-by', 'H-9', '--blocked-by', 'H-11']), /given twice/);
  refused(w, () => w.run(['close', 'H-10']), /takes 2 argument/);
  refused(w, () => w.run(['idea', 'f'], { f: '\n' }), /the file is empty/);
  refused(w, () => w.run(['idea', 'f'], { f: 'mail jane.doe' + '@acme.io' }), /email/);
  w.run(['idea', 'f'], { f: 'a lamp that `blinks` $HOME\nwhy not\n' });
  assert.deepEqual([w.at(6).title, w.at(6).body, w.at(6).labels], ['a lamp that `blinks` $HOME', 'why not', ['idea']]);
  assert.match(w.run(['list']).out, /^#1 B-1: cards .*\n {4}#2 H-9.*\n {4}#3 H-10.*\nideas \(the inbox\)\n {4}#5 a thought/);
  assert.match(w.run(['waves']).out, /Wave 1\n {4}#2 .*\nWave 2\n {4}#3 .*after #2 H-9/);
  assert.match(w.run(['ready']).out, /lane 1 {2}#2 H-9.*1 wait for it/);
  assert.match(w.run(['show', 'B-1']).out, /its open tasks:\n {4}#2 H-9.*\n {4}#3 H-10.*after #2 H-9\n/);
  w.at(3).updatedAt = new Date(Date.now() - 91 * 864e5).toISOString();
  w.at(2).updatedAt = new Date(Date.now() - 89 * 864e5).toISOString();
  w.at(3).parent = null;
  assert.match(w.run(['list']).out, /\(no open epic\)\n {4}#3 H-10.*untouched for 91 days\n/);
  w.at(3).parent = 1;
  assert.doesNotMatch(w.run(['list']).out, /#2 H-9.*untouched/);
  assert.match(w.run(['list']).out, /#3 H-10.*untouched for 91 days\nideas/);
  w.at(3).updatedAt = 't3';
  const behind = world([...seed(), { title: 'B-2: later', labels: ['roadmap', 'epic', 'later'], body: body('B-2'), blockedBy: [2] }, ...['H-12', 'H-13'].map((id) => ({ title: `${id}: t`, labels: ['roadmap', 'later'], body: body(id), parent: 6 }))]);
  assert.match(behind.run(['ready']).out, /#2 H-9.*3 wait for it/, 'H-10 itself, and two through their epic');
  w.at(2).updatedAt = 't2';
  w.at(3).state = 'CLOSED';
  assert.doesNotMatch(w.run(['ready']).out, /wait for it/);
  assert.match(w.run(['show', 'H-9']).out, /blocks: nothing\n/);
  w.at(3).state = 'OPEN';
  assert.match(w.run(['show', 'H-10']).out, /last edited t3[\s\S]*parent: #1 B-1 · waits for: #2 H-9[\s\S]*## Outcome/);
  assert.equal(w.run(['show', '3']).out, w.run(['show', '#3']).out, 'a number needs no #, which a shell takes for a comment');
  assert.equal(w.run(['next-id', 'H']).out, 'H-12');
  w.run(['claim', 'H-9']);
  assert.match(w.run(['ready']).out, /Being built: 1 of 5, so 4 more can be claimed\n.*built by tree-a/);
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
