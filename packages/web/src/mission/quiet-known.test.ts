// When the page can know that no decision waits (H-22), drawn whole: the tasks are the hub's answer by the rule of kit known.ts, and the
// reading of what the computers take names every computer that answers. Until then, and from the moment either is in doubt, the page
// says nothing of it; that a computer is offline it says all the while. What it says: quiet.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answered, hub, refusal, seen, wait } from '../page.testkit.ts';
import { after, FULL, next, node, page, read, shown, slack, taskEvent, tasksNext, waits } from './quiet.testkit.ts';

test('H-22 AC-4, AC-6: the page claims nothing until the tasks have answered since it was opened, seen again or back in reach, nor once a request for them failed or is under way for longer than a moment', async () => {
  const out: Array<(r: object) => void> = [], answer = async (r: object) => { for (const yes of out.splice(0)) yes(r); await answered(); };
  const { p, socket, fleet, heard, close } = await page({ tasks: () => new Promise((yes) => { out.push(yes); }) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'the hub told all it tells by itself; whether a task waits for a yes it has not answered');
  await wait(4000);
  assert.equal(p.text('no-decision'), null, 'no clock says it either');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // A task changed: for a moment what was said stands, so that the line does not blink at each of them; an answer that takes longer is not known.
  await socket.says(taskEvent(61));
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await wait(2100);
  assert.equal(p.text('no-decision'), null, 'what the hub says of the tasks now is under way for more than 2 s');
  await answer({ tasks: [waits] });
  assert.deepEqual([p.text('count-needs-you'), p.text('no-decision'), p.text('task-confirm')], ['1needs you', null, 'Confirm']);
  await answer({ tasks: [] });
  await socket.says(taskEvent(62));
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // Seen again: the hub answers what the page asks then, and the tasks are asked anew; what they said while nobody looked is no answer to that.
  await seen(false);
  await answer({ tasks: [] });
  await seen(true);
  await socket.says({ t: 'pong' });
  await answered();
  assert.equal(p.text('no-decision'), null, 'seen again, the tasks not answered since');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // Away and back: the hub greets again and says that all is told. What the tasks said before it went is no answer to what waits now.
  await socket.gone();
  await wait(2000);
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  assert.deepEqual([p.text('ws-status'), p.text('no-decision')], ['live', null], 'back in reach, the tasks not answered since');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
  // The hub answers that it cannot say, each time: nothing is claimed, however often it is asked; once it answers, it is.
  let asked = 0;
  const failing = await page({ tasks: () => { asked++; throw refusal('the hub cannot say', 500); } });
  await failing.heard();
  await wait(11_000);
  assert.deepEqual([failing.p.text('no-decision'), asked >= 3], [null, true]);
  await failing.socket.says({ t: 'pong' }); // the hub is there all the while
  hub.set('/api/tasks', () => ({ tasks: [] }));
  await wait(5000);
  assert.equal(failing.p.text('no-decision'), 'No decision waits.');
  // One request that fails after a good one takes the claim back at once: the answer that stands is no longer known to be so.
  hub.set('/api/tasks', () => { throw refusal('the hub cannot say', 500); });
  await failing.socket.says(taskEvent(63));
  await answered();
  assert.equal(failing.p.text('no-decision'), null);
  await failing.close();
});

test('H-22 AC-4, AC-6: tasks that change one after another, each before the hub answered, do not keep the claim standing: an answer is taken though a later asking began, and no asking is under way for more than 2 s while the page still claims', async () => {
  let answers: () => unknown = () => ({ tasks: [] });
  const { p, socket, heard, close } = await page({ tasks: () => answers() });
  await heard();
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // A task changes every 1.5 s, and each answer takes 1.8 s and says that one waits for the owner's yes.
  answers = () => new Promise((yes) => { setTimeout(() => yes({ tasks: [waits] }), 1800); });
  await socket.says(taskEvent(71));
  await wait(1500);
  await socket.says(taskEvent(72));
  await wait(600);
  assert.deepEqual([p.text('no-decision'), p.text('count-needs-you')], [null, '1needs you'], '2.1 s after the first of them: its answer came at 1.8 s and is taken, though another asking began at 1.5 s');
  await wait(900);
  await socket.says(taskEvent(73));
  await wait(1500);
  await socket.says(taskEvent(74));
  await wait(1500);
  assert.deepEqual([p.text('no-decision'), p.text('count-needs-you')], [null, '1needs you'], 'and so it stays while they keep coming');
  answers = () => ({ tasks: [] });
  await socket.says(taskEvent(75));
  await answered();
  await wait(400);
  assert.equal(p.text('no-decision'), 'No decision waits.', 'the newest answer stands: one that began before it and comes after it changes nothing');
  // The hub answers no more at all while they keep changing: 2 s after the first asking that nothing answered the page knows nothing, however many began since.
  answers = () => new Promise(() => undefined);
  await socket.says(taskEvent(76));
  await wait(1500);
  await socket.says(taskEvent(77));
  assert.equal(p.text('no-decision'), 'No decision waits.', '1.5 s after it');
  await wait(600);
  assert.equal(p.text('no-decision'), null, '2.1 s after it: the asking that began at 1.5 s gave it no more time');
  await wait(900);
  await socket.says(taskEvent(78));
  await wait(1000);
  assert.equal(p.text('no-decision'), null);
  await close();
});

test('H-22 AC-4, AC-5: which computer is full is known only by a reading: before the first, and after one that failed, the page says neither that a computer is full nor that no decision waits', async () => {
  let reads!: (r: object) => void;
  const { p, socket, heard, close } = await page({ resources: () => new Promise((yes) => { reads = yes; }) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'the hub told all that waits, and no reading says whether a computer is full');
  reads(FULL());
  await answered();
  assert.equal(p.text('no-decision'), 'Full: desk.');
  // A reading that fails un-says nothing: the computer was full when last read, and the page does not say that no decision waits.
  hub.set('/api/resources', () => { throw refusal('the hub cannot say', 500); });
  await wait(10_000);
  assert.equal(p.text('no-decision'), null);
  await socket.says({ t: 'pong' }); // the hub is there all the while: a socket that says nothing for 15 s is given up
  hub.set('/api/resources', FULL);
  await wait(10_000);
  assert.equal(p.text('no-decision'), 'Full: desk.');
  await close();
  // Left and seen again: the reading from before is none of now.
  const back = await page();
  await back.heard();
  assert.equal(back.p.text('no-decision'), 'No decision waits.');
  await seen(false);
  hub.set('/api/resources', () => new Promise((yes) => { reads = yes; }));
  await seen(true);
  await back.socket.says({ t: 'pong' });
  await answered();
  assert.equal(back.p.text('no-decision'), null, 'seen again, the tasks answered and no reading since');
  reads(read(back.fleet.nodes));
  await answered();
  assert.equal(back.p.text('no-decision'), 'No decision waits.');
  await back.close();
});

test('H-22 AC-4: a reading counts for the computers it names: a hub that just started names none, then one of two, and the page says that no decision waits only once every computer that answers is named', async () => {
  const nodes = [node('n1', 'desk'), node('n2', 'shed')];
  let named: string[] = [];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read(nodes.filter((n) => named.includes(n.id))) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'the hub answered, and no computer has reported to it yet: that is not «each has room»');
  named = ['n1'];
  await wait(10_000);
  assert.equal(p.text('no-decision'), null, 'desk has reported, shed has not');
  await socket.says({ t: 'pong' }); // the hub is there all the while
  named = ['n1', 'n2'];
  await wait(10_000);
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // What shed last reported is older than the hub keeps: it is left out, and nothing is known of it.
  await socket.says({ t: 'pong' });
  named = ['n1'];
  await wait(10_000);
  assert.equal(p.text('no-decision'), null);
  await close();
  // A computer that does not answer is named as that, and needs no reading; one that is full is said as soon as a reading names it.
  const mixed = [node('n1', 'desk'), node('n2', 'shed'), node('n3', 'barn', false)];
  const some = await page({ nodes: mixed, resources: () => ({ nodes: [{ ...FULL().nodes[0], nodeId: 'n2' }] }) });
  await some.heard();
  assert.equal(some.p.text('no-decision'), 'Full: shed. Offline: barn.');
  await some.close();
});

/** This many seconds go by, the hub there all the while: a socket that says nothing for 15 s is given up. */
const passes = async (socket: { says: (m: object) => Promise<void> }, seconds: number) => { for (let s = 0; s < seconds; s += 10) { await socket.says({ t: 'pong' }); await wait(10_000); } };

test('H-22 AC-5: a computer that answers and that no reading names is named once that has lasted longer than a report may take: «Not read: shed.», which goes to it; before that the place is empty, a reading that fails changes nothing, and named again it is gone', async () => {
  const nodes = [node('n1', 'desk'), node('n2', 'shed')];
  let named = ['n1'];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read(nodes.filter((n) => named.includes(n.id))) });
  await heard([slack]); // somebody wrote, so the tray stands, and its head says what the status line says
  assert.deepEqual([p.text('no-decision'), p.text('needs-you-toggle')], [null, '3 people wrote']);
  await passes(socket, 120);
  assert.equal(p.text('no-decision'), null, 'shed may still report: one slow to read reports 100 s apart, and the hub keeps a report for 120 s');
  await passes(socket, 20);
  assert.deepEqual([p.text('no-decision'), p.text('needs-you-toggle'), p.text('count-needs-you')], ['Not read: shed.', 'Not read: shed.', null]);
  await p.tap('no-decision');
  assert.deepEqual(shown, ['n:n2']);
  // A reading that fails is none: it names nothing, and takes back nothing that was said.
  hub.set('/api/resources', () => { throw refusal('the hub cannot say', 500); });
  await passes(socket, 20);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  named = ['n1', 'n2'];
  hub.set('/api/resources', () => read(nodes));
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
  // The hub cannot say what any computer takes, from the first: that is not «not read».
  const none = await page({ nodes, resources: () => { throw refusal('the hub cannot say', 500); } });
  await none.heard();
  await passes(none.socket, 150);
  assert.equal(none.p.text('no-decision'), null);
  await none.close();
});

test('H-22 AC-5: after the hub started each computer reports within the time a report may take, also one slow to read: «Not read» is never said; and a page that was left, or whose hub was away, takes that time anew', async () => {
  const nodes = [node('n1', 'desk'), node('n2', 'shed')];
  let named: string[] = [];
  const said = new Set<string | null>();
  const { p, socket, fleet, heard, close } = await page({ nodes, resources: () => read(nodes.filter((n) => named.includes(n.id))) });
  await heard();
  for (const [names, seconds] of [[[], 20], [['n1'], 90], [['n1', 'n2'], 40]] as Array<[string[], number]>) {
    named = names;
    for (let s = 0; s < seconds; s += 10) { await passes(socket, 10); said.add(p.text('no-decision')); }
  }
  assert.deepEqual([...said], [null, 'No decision waits.'], 'nothing while one has yet to report, then that no decision waits');
  // Shed reports no more: after the time a report may take it is named. Then the page is left and seen again.
  named = ['n1'];
  await passes(socket, 140);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  await seen(false);
  await seen(true);
  await socket.says({ t: 'pong' });
  await answered();
  assert.equal(p.text('no-decision'), null, 'what the page read before it was left says nothing of now');
  await passes(socket, 120);
  assert.equal(p.text('no-decision'), null);
  await passes(socket, 20);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  // The hub goes and is back: it may be another one, which holds no report yet.
  await socket.gone();
  await wait(2000);
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  await answered();
  assert.equal(p.text('no-decision'), null);
  await passes(socket, 110);
  assert.equal(p.text('no-decision'), null);
  await passes(socket, 30);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  await close();
});

test('H-22 AC-4: an answer from before an asking that failed, or that ran past its 2 s, is taken and is not known to be so: the page says nothing until a newer asking answers', async () => {
  const { p, socket, heard, close } = await page({ tasks: tasksNext });
  await heard();
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // Two tasks change 100 ms apart: the newer request fails at 0.5 s, the older one answers «no task» at 1 s.
  next.push(after(1000, () => ({ tasks: [] })), after(400, () => { throw refusal('the hub cannot say', 500); }));
  await socket.says(taskEvent(81));
  await wait(100);
  await socket.says(taskEvent(82));
  await wait(500);
  await answered();
  assert.equal(p.text('no-decision'), null, 'at 0.6 s: the newer asking failed');
  await wait(500);
  await answered();
  assert.equal(p.text('no-decision'), null, 'at 1.1 s: the older one answered, from before the one that failed');
  await wait(4500);
  await answered();
  assert.equal(p.text('no-decision'), 'No decision waits.', 'at 5.6 s: asked again 5 s after the failure, and answered');
  // Again two: both are out for more than 2 s, the older one answers at 3 s and the newer one never: it is given up after 10 s, and asked again 5 s later.
  await socket.says({ t: 'pong' }); // the hub is there all the while
  next.push(after(3000, () => ({ tasks: [] })), () => new Promise(() => undefined));
  await socket.says(taskEvent(83));
  await wait(100);
  await socket.says(taskEvent(84));
  await wait(2100);
  assert.equal(p.text('no-decision'), null, 'at 2.2 s');
  await wait(900);
  await answered();
  assert.equal(p.text('no-decision'), null, 'at 3.1 s: the older one answered, and the newer one has been out for 3 s');
  await socket.says({ t: 'pong' });
  await wait(10_000);
  await answered();
  assert.equal(p.text('no-decision'), null, 'at 13.1 s: the newer one was given up at 10.1 s');
  await socket.says({ t: 'pong' });
  await wait(2100);
  await answered();
  assert.equal(p.text('no-decision'), 'No decision waits.', 'at 15.2 s: asked again, and answered');
  await close();
});

test('H-22 AC-6: what a request for the tasks that was out as the hub went away answers once the hub is back is not taken: the page claims nothing while what it asked since is out', async () => {
  let answers: () => unknown = () => ({ tasks: [] }), old!: (r: object) => void;
  const since: Array<(r: object) => void> = [];
  const { p, socket, fleet, heard, close } = await page({ tasks: () => answers() });
  await heard();
  assert.equal(p.text('no-decision'), 'No decision waits.');
  answers = () => new Promise((yes) => { old = yes; });
  await socket.says(taskEvent(91));
  answers = () => new Promise((yes) => { since.push(yes); });
  await socket.gone();
  await wait(2000);
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  await answered();
  assert.equal(p.text('no-decision'), null, 'the hub is back and has said all that waits; it has not answered for the tasks');
  old({ tasks: [] });
  await answered();
  assert.equal(p.text('no-decision'), null, 'what was asked before the hub went is answered «no task» now: that is not this hub\'s answer to what was asked of it');
  assert.ok(since.length > 0, 'the tasks were asked for again as the hub was back');
  for (const says of since) says({ tasks: [] });
  await answered();
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
});

test('H-22 AC-5: that a computer is offline is the hub\'s own word: it is named while no reading is there and while the tasks are not known; that one is full waits for the reading', async () => {
  const no = () => { throw refusal('the hub cannot say', 500); };
  const { p, socket, heard, close } = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed', false)], resources: no, tasks: no });
  await heard();
  assert.equal(p.text('no-decision'), 'Offline: shed.');
  await p.tap('no-decision');
  assert.deepEqual(shown, ['n:n2']);
  await socket.says({ t: 'pong' }); // the hub is there all the while
  hub.set('/api/resources', FULL);
  await wait(10_000);
  assert.equal(p.text('no-decision'), 'Full: desk. Offline: shed.', 'a reading says that desk is full; the tasks still do not answer');
  await close();
  // With every computer there, the same two requests failing leave nothing to say.
  const all = await page({ resources: no, tasks: no });
  await all.heard();
  assert.equal(all.p.text('no-decision'), null);
  await all.close();
});
