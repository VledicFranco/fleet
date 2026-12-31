// What the page says of what waits (H-22), drawn whole: people who wrote are no decision, so nothing counts them; where no
// decision is counted the status line says that none waits, only while it can know; a computer that is offline or full is
// named there; a clash in the calendar is amber on any day; and on a phone a tap on the count opens the tray. When it can
// know that none waits, by the tasks and by what the computers take: quiet-known.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personas } from '../data/index.ts';
import { answered, put, wait } from '../page.testkit.ts';
import { asks, busy, calendar, COMMANDER, fleets, hers, idle, node, page, shown, slack } from './quiet.testkit.ts';

test('H-22 AC-4: until the page knows who commands, and so whether a first step is the owner\'s to take, it does not say that no decision waits; nor beside that step once it knows', async () => {
  let answer!: (says: object) => void;
  assert.equal(personas.get().loaded, false, 'the first test of this file: a page learns once who commands');
  const { p, heard, close } = await page({ commander: new Promise((yes) => { answer = yes; }) });
  await heard();
  assert.deepEqual([p.text('no-decision'), p.text('mission-setup')], [null, null], 'all that waits is told, who commands is not');
  answer({ ...COMMANDER, chosen: null });
  await answered();
  assert.deepEqual([p.text('no-decision'), p.text('mission-setup') !== null], [null, true], 'nobody chose yet: that is the owner\'s to do');
  await close();
});

test('H-22 AC-1: the page counts no person who wrote and draws no amber for them: three of them alone leave no count; beside a permission the count is that one', async () => {
  const alone = await page();
  await alone.heard([slack]);
  assert.deepEqual([alone.p.text('count-needs-you'), alone.p.text('no-decision')], [null, 'No decision waits.']);
  assert.deepEqual([alone.p.text('needs-you-toggle'), alone.p.text('people-wrote')], ['No decision waits.', '3 people wroteAna, Luis, Marta']);
  await alone.close();
  const beside = await page({ sessions: [idle, asks] });
  await beside.heard([slack]);
  assert.deepEqual([beside.p.text('count-needs-you'), beside.p.text('no-decision')], ['1needs you', null]);
  assert.equal(beside.p.text('needs-you-toggle'), '1thing needs you');
  await beside.close();
});

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the status line says «No decision waits.», beside what works too', async () => {
  const { p, heard, close } = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed')], sessions: [busy] });
  await heard();
  assert.deepEqual([p.text('no-decision'), p.text('count-working'), p.text('count-needs-you')], ['No decision waits.', '1working', null]);
  assert.ok(p.text('status')!.startsWith('No decision waits.'), 'where the amber count stands');
  await close();
  // A first step stands in the middle of the page (no account is logged in yet): that is the owner's to do, and the page does not say that nothing is.
  const first = await page({ accounts: [], sessions: [] });
  await first.heard();
  assert.deepEqual([first.p.text('mission-setup') !== null, first.p.text('no-decision')], [true, null]);
  await first.close();
});

test('H-22 AC-5: a computer that is offline, or full, is named in that place, and «No decision waits.» is not said', async () => {
  const away = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed', false), node('n3', 'barn', false)] });
  await away.heard();
  assert.equal(away.p.text('no-decision'), 'Offline: shed and barn.');
  // A name that a phone cuts is whole on the map: the line is a button that goes to the computer, and to the next of them.
  for (let i = 0; i < 3; i++) await away.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n2', 'n:n3', 'n:n2']);
  await away.close();
  const full = await page({ full: true });
  await full.heard();
  assert.equal(full.p.text('no-decision'), 'Full: desk.');
  await full.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n1']);
  await full.close();
  // The full one waits for the owner: it is said first and gone to first, wherever it stands among the computers, so a line that is cut keeps it.
  const both = await page({ full: true, nodes: [node('n2', 'shed', false), node('n1', 'desk')] });
  await both.heard();
  assert.equal(both.p.text('no-decision'), 'Full: desk. Offline: shed.');
  for (let i = 0; i < 2; i++) await both.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n1', 'n:n2']);
  await both.close();
  // That no decision waits names no computer, and goes nowhere: where a phone's line is full its shape stands for the words, which stay for who hears the page.
  const none = await page();
  await none.heard();
  await none.p.tap('no-decision');
  assert.deepEqual([none.p.props('no-decision').onClick, none.p.text('no-decision'), none.p.props('status')['data-counts'], shown], [undefined, 'No decision waits.', 0, []]);
  assert.equal(none.p.with('status', 'data-tone'), 0, 'the shape that stands for the words is no state: nothing there is marked as needing the owner');
  await none.close();
});

test('H-22 AC-6: the page claims nothing before the hub has said what waits, nor from the moment it is away', async () => {
  const { p, socket, fleet, close } = await page();
  assert.equal(p.text('no-decision'), null, 'not connected yet');
  await socket.opens(fleet);
  assert.equal(p.text('no-decision'), null, 'the computers are told, what waits is not yet');
  await wait(3100);
  assert.equal(p.text('no-decision'), null, 'three seconds later it is not told either: no clock says that');
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  assert.equal(p.text('no-decision'), null, 'the hub ends its greeting itself, by answering what the page asked');
  await socket.says({ t: 'pong' });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await socket.gone();
  assert.equal(p.text('no-decision'), null, 'at once: before the page says since when it is away');
  await wait(2000);
  assert.deepEqual([p.text('no-decision'), /^as of /.test(p.text('ws-status') ?? '')], [null, true]);
  // Back: the page was read before, and this hub has not said yet what waits now.
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  assert.deepEqual([p.text('ws-status'), p.text('no-decision')], ['live', null]);
  await socket.says({ t: 'pong' });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
});

test('H-22 AC-6: no clock makes the claim: with what waits still on its way three and ten seconds after the fleet was told, the page says nothing, and then counts the clash that comes; for a hub that never answers it never claims', async () => {
  const { p, socket, fleet, close } = await page();
  await socket.opens(fleet);
  await wait(3100);
  assert.equal(p.text('no-decision'), null, 'a link that stalled between two of the hub\'s words');
  await wait(8000);
  assert.equal(p.text('no-decision'), null, 'nor after ten seconds');
  await socket.says({ t: 'plugins', plugins: [calendar('2026-01-02')] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  assert.deepEqual([p.text('count-needs-you'), p.text('no-decision')], ['1needs you', null]);
  await close();
  // An older hub greets and never answers: the page counts and lists as ever, and says nothing where no decision is counted.
  const old = await page({ sessions: [busy] });
  await old.socket.opens(old.fleet);
  await old.socket.says({ t: 'plugins', plugins: [slack] });
  await old.socket.says({ t: 'cards', cards: [] });
  await wait(11_000);
  assert.deepEqual([old.p.text('no-decision'), old.p.text('count-working'), old.p.text('people-wrote')], [null, '1working', '3 people wroteAna, Luis, Marta']);
  assert.equal(old.p.text('needs-you-toggle'), '3 people wrote', 'the head of the tray claims nothing either: it is named by what the tray holds');
  await old.close();
});

test('H-22 AC-7: on a phone a tap on the count opens the tray, and the map stays where it was; at a desk it goes to what waits there', async () => {
  const phone = await page({ sessions: [idle, asks], phone: true });
  await phone.heard();
  assert.equal(phone.p.props('needs-you-toggle')['aria-expanded'], false, 'a sheet is folded as the page opens');
  await phone.p.tap('count-needs-you');
  assert.deepEqual([phone.p.props('needs-you-toggle')['aria-expanded'], shown], [true, []]);
  await phone.close();
  const desk = await page({ sessions: [idle, asks] });
  await desk.heard();
  await desk.p.tap('count-needs-you');
  assert.deepEqual(shown, ['s:s2']);
  await desk.close();
});

test('H-22 AC-8: a clash in the calendar is amber on any day: counted and a card of the tray today, tomorrow and in nine days, among people who wrote too', async () => {
  for (const on of ['2026-01-01', '2026-01-02', '2026-01-10']) {
    const { p, heard, close } = await page();
    await heard([slack, calendar(on)]);
    assert.deepEqual([p.text('count-needs-you'), p.text('no-decision')], ['1needs you', null], on);
    assert.match(p.text('need-calendar') ?? '', /«Budget review» and «Dentist»/, on);
    assert.equal(p.text('people-wrote'), '3 people wroteAna, Luis, Marta', on);
    await close();
  }
});

test('H-22 AC-7: a tap on the count always shows something: under a side panel, where no tray stands, the map goes to what waits, in a low window too; the panel closes for the tray only where the map has nothing of it; and what stands in her conversation alone leads to her, not to a sheet of people who wrote', async () => {
  const low = await page({ sessions: [idle, asks], low: true, cover: 'side' });
  await low.heard();
  assert.equal(low.p.text('needs-you-toggle'), null, 'no tray under a panel');
  await low.p.tap('count-needs-you');
  assert.deepEqual(shown, ['s:s2']);
  await low.close();
  // One of Fleet's own questions has no place on the map: the panel gives way to the tray.
  const went: string[] = [], address = (hash: string) => put('location', { hash, protocol: 'http:', host: 'hub.test', replace: (to: string) => { went.push(to); } });
  const side = await page({ cover: 'side' });
  await side.heard([], [fleets]);
  address('#/accounts');
  await side.p.tap('count-needs-you');
  assert.deepEqual([shown, went], [[], ['#/']]);
  address('#/');
  await side.close();
  const phone = await page({ phone: true, herShows: 'card-c1' });
  await phone.heard([slack], [hers]);
  assert.deepEqual([phone.p.text('count-needs-you'), phone.p.text('people-wrote'), phone.p.props('needs-you-toggle')['aria-expanded']], ['1needs you', '3 people wroteAna, Luis, Marta', false]);
  await phone.p.tap('count-needs-you');
  assert.deepEqual([phone.p.props('needs-you-toggle')['aria-expanded'], shown], [false, ['lysica']]);
  await phone.close();
  const desk = await page({ herShows: 'card-c1' });
  await desk.heard([slack], [hers]);
  await desk.p.tap('count-needs-you');
  assert.deepEqual(shown, ['lysica'], 'at a desk too: the count leads to where it is answered');
  await desk.close();
});
