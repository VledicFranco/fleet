// A computer that answers and does not report (H-22), drawn whole: a reading that leaves it out says «Not read: shed.» once the page has known the computer's
// link for longer than a report may take (the rule of kit unread.ts). The wait is the link's, not the look's: a page left and seen again says it at its first
// reading. What a reading says stands until the next one: one that fails, the hub going away and the page being left take the words away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NodeInfo } from '@fleet/protocol';
import { answered, hub, refusal, seen, sleeps, wait } from '../page.testkit.ts';
import { node, page, read, shown, slack } from './quiet.testkit.ts';

type Socket = { says: (m: object) => Promise<void> };
/** The computer as the hub lists it after a hello: `connectedAt` is new with each, and all the page takes it for is that. */
const linked = (n: NodeInfo, link: string): NodeInfo => ({ ...n, connectedAt: link });
const desk = linked(node('n1', 'desk'), 'hello 1'), shed = linked(node('n2', 'shed'), 'hello 1'), barn = linked(node('n3', 'barn'), 'hello 1');
/** This many seconds go by, the hub there all the while: a socket that says nothing for 15 s is given up. */
const passes = async (socket: Socket, seconds: number) => { for (let s = 0; s < seconds; s += 10) { await socket.says({ t: 'pong' }); await wait(10_000); } };
/** The hub answers what a page that is seen again, or whose hub is back, asks it: all that waits is told. */
const told = async (socket: Socket) => { await socket.says({ t: 'plugins', plugins: [] }); await socket.says({ t: 'cards', cards: [] }); await socket.says({ t: 'pong' }); await answered(); };
/** The page is left for this long and seen again: it reads as it is seen, and the hub answers what it asks. */
const left = async (socket: Socket, seconds: number) => { await seen(false); await passes(socket, seconds); await seen(true); await told(socket); };
const failing = () => { throw refusal('the hub cannot say', 500); };

test('H-22 AC-5: a reading that leaves out a computer that answers says «Not read: shed.» once the page has known its link for more than 120 s, and the tap goes to it; a reading that fails takes the words away, the next that answers says them at once, and named again it is gone', async () => {
  const nodes = [desk, shed];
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
  // A reading that fails says nothing of any computer: what the one before it said goes with it, as «Full» does.
  hub.set('/api/resources', failing);
  await passes(socket, 10);
  assert.deepEqual([p.text('no-decision'), p.text('needs-you-toggle')], [null, '3 people wrote']);
  hub.set('/api/resources', () => read(nodes.filter((n) => named.includes(n.id))));
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), 'Not read: shed.', 'the link was known all the while: the first reading that answers says it');
  named = ['n1', 'n2'];
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
  // The hub cannot say what any computer takes, from the first: no reading leaves a computer out, so none is «not read».
  const none = await page({ nodes, resources: failing });
  await none.heard();
  await passes(none.socket, 150);
  assert.equal(none.p.text('no-decision'), null);
  await none.close();
});

test('H-22 AC-5: the wait is the link\'s, not the look\'s: of five looks of a minute, five minutes apart, the first says nothing of a computer that never reports, and each one after it says «Not read: shed.» at its first reading; while the page is left nothing is said', async () => {
  const nodes = [desk, shed];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read([desk]) });
  await heard();
  await passes(socket, 60);
  assert.equal(p.text('no-decision'), null, 'the first look: the page has known the link for a minute');
  for (const look of [2, 3, 4, 5]) {
    await seen(false);
    assert.equal(p.text('no-decision'), null, `left after look ${look - 1}`);
    await passes(socket, 300);
    await seen(true);
    await told(socket);
    assert.equal(p.text('no-decision'), 'Not read: shed.', `look ${look}, at its first reading`);
    await passes(socket, 60);
    assert.equal(p.text('no-decision'), 'Not read: shed.', `look ${look}, a minute on`);
  }
  await close();
});

test('H-22 AC-5: a computer whose link changed between two looks has the 120 s anew, from when the page saw the new link, and what was said of the link before it goes at once; a hub that was away and is back with the same link takes nothing of that time away', async () => {
  const nodes = [desk, shed];
  const { p, socket, fleet, heard, close } = await page({ nodes, resources: () => read([desk]) });
  await heard();
  await passes(socket, 60);
  await seen(false);
  await passes(socket, 300);
  await socket.says({ t: 'node', node: linked(shed, 'hello 2') }); // its link was cut and it said hello anew
  await seen(true);
  await told(socket);
  assert.equal(p.text('no-decision'), null, 'six minutes after the page first saw shed: its new link is known for no time');
  await passes(socket, 120);
  assert.equal(p.text('no-decision'), null);
  await passes(socket, 20);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  // The page's own link to the hub is cut and is back: the computers' links are the ones it knew.
  await socket.gone();
  assert.equal(p.text('no-decision'), null, 'with the hub away nothing is said');
  await wait(2000);
  await socket.opens({ ...fleet, nodes: [desk, linked(shed, 'hello 2')] });
  await told(socket);
  assert.equal(p.text('no-decision'), null, 'the reading from before the hub went says nothing now');
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), 'Not read: shed.', 'at the first reading with the hub back, not 120 s later');
  await socket.says({ t: 'node', node: linked(shed, 'hello 3') });
  assert.equal(p.text('no-decision'), null, 'the reading was of the link before this one');
  await close();
});

test('H-22 AC-5: a hub that starts anew lists every computer offline until it says hello again, and each reports within the time a report may take, also one slow to read: «Not read» is never said', async () => {
  const nodes = [desk, shed];
  let named = ['n1', 'n2'];
  const said = new Set<string | null>();
  const { p, socket, fleet, heard, close } = await page({ nodes, resources: () => read(nodes.filter((n) => named.includes(n.id))) });
  await heard();
  await passes(socket, 200);
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // The hub is replaced: the new one knows the computers from its store, offline, and holds no report.
  await socket.gone();
  await wait(2000);
  named = [];
  await socket.opens({ ...fleet, nodes: nodes.map((n) => ({ ...n, online: false })) });
  await told(socket);
  assert.equal(p.text('no-decision'), 'Offline: desk and shed.');
  for (const n of nodes) await socket.says({ t: 'node', node: linked(n, 'hello 2') });
  for (const [names, seconds] of [[[], 20], [['n1'], 90], [['n1', 'n2'], 40]] as Array<[string[], number]>) {
    named = names;
    for (let s = 0; s < seconds; s += 10) { await passes(socket, 10); said.add(p.text('no-decision')); }
  }
  assert.deepEqual([...said], [null, 'No decision waits.'], 'nothing while one has yet to report, then that no decision waits');
  await close();
});

test('H-22 AC-5: one reading that leaves a computer out says nothing two minutes later by itself: with every reading since failed, the page names the computer that went offline and not the one a reading left out; the next reading that answers says it', async () => {
  const nodes = [shed, barn];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read([barn]) });
  await heard();
  hub.set('/api/resources', failing);
  await passes(socket, 130);
  assert.equal(p.text('no-decision'), null);
  await socket.says({ t: 'node', node: { ...barn, online: false } });
  assert.equal(p.text('no-decision'), 'Offline: barn.', 'no reading taken since stands: nothing is known of shed');
  hub.set('/api/resources', () => read([]));
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), 'Offline: barn. Not read: shed.', 'a reading just taken leaves it out, and its link is known for more than 120 s');
  await close();
});

test('H-22 AC-5: a page that slept ten minutes says nothing of a computer on the reading from before it slept, whatever else it hears as it wakes; the reading it takes then says it', async () => {
  const nodes = [desk, shed, barn];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read([desk, barn]) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'one reading left shed out, a few seconds ago');
  hub.set('/api/resources', () => new Promise(() => undefined)); // what it asks as it wakes is on its way
  await sleeps(600_000);
  await socket.says({ t: 'pong' });
  await socket.says({ t: 'node', node: { ...barn, online: false } });
  assert.equal(p.text('no-decision'), 'Offline: barn.', 'ten minutes by the clock, and no reading in them');
  hub.set('/api/resources', () => read([desk]));
  await passes(socket, 20);
  assert.equal(p.text('no-decision'), 'Offline: barn. Not read: shed.');
  await close();
});

test('H-22 AC-5: the wait begins as a computer comes to answer: one that was offline while the page read for 140 s and comes online is not «not read» at the next reading, though its link is not told (a hub from before that); 120 s later it is, and offline and back it has that time anew', async () => {
  const old = (n: NodeInfo, online = true) => ({ ...node(n.id, n.name, online) });
  const nodes = [old(desk), old(shed, false)];
  const { p, socket, heard, close } = await page({ nodes, resources: () => read([desk]) });
  await heard();
  await passes(socket, 140);
  assert.equal(p.text('no-decision'), 'Offline: shed.');
  await socket.says({ t: 'node', node: old(shed) });
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), null, 'it answers since ten seconds ago');
  await passes(socket, 110);
  assert.equal(p.text('no-decision'), null);
  await passes(socket, 20);
  assert.equal(p.text('no-decision'), 'Not read: shed.');
  // It answers no more, and is back: forgotten, it has the time anew.
  await socket.says({ t: 'node', node: old(shed, false) });
  assert.equal(p.text('no-decision'), 'Offline: shed.');
  await socket.says({ t: 'node', node: old(shed) });
  await passes(socket, 10);
  assert.equal(p.text('no-decision'), null);
  await close();
});
