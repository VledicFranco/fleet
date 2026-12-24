// What Lysica asks in her panel, over time (UX.md rule 2): the panel keeps an answered question in its place, neither a double
// tap nor a late second one answers anything twice, or something else, and what she does meanwhile never holds the answers.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { quotedInNote, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { NOTE_OPENING } from '@fleet/protocol/browser';
import { calls, draw, newPage, wait } from '../page.testkit.ts';
import { actOf, threadFrom, type Pending, type ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { rows, Thread } from './Thread.tsx';

const her = (summary: string | null, at = '') => ({ id: 'l', state: summary ? 'awaiting-permission' : 'busy', createdAt: '2026-01-01T00:00:00Z', pendingPermission: summary ? { tool: 'Bash', summary, at } : null }) as unknown as SessionInfo;
const resent: string[] = [];
const thread = (session: SessionInfo, items: ThreadItem[] = [], pending: Pending[] = [], history: HistoryLoad = 'loaded') =>
  createElement(Thread, { items, pending, session, history, manifest: null, onRetry: () => undefined, onResend: (t) => { resent.push(t); } });
const sent = () => calls.map((c) => [c.path, c.body.choice, (c.body.asked as { summary: string }).summary]);
beforeEach(() => { newPage(); resent.length = 0; });

test('she asks twice in a row: each tap answers the question it was meant for, once', async () => {
  const p = await draw(thread(her('npm test', '1')));
  await wait(500);
  for (let i = 0; i < 2; i++) { await p.tap('lys-allow'); await wait(120); }
  await p.show(thread(her(null)));
  assert.equal(p.text('lys-asked'), 'npm test', 'answered, it stays a moment');
  await wait(60);
  await p.show(thread(her('rm -rf build', '2')));
  await wait(500);
  await p.tap('lys-allow');
  const first = ['/api/sessions/l/answer', 1, 'npm test'];
  assert.deepEqual(sent(), [first], 'a tap 800 ms after the first');
  await wait(1000);
  await p.tap('lys-allow');
  assert.deepEqual(sent(), [first, ['/api/sessions/l/answer', 1, 'rm -rf build']]);
  await p.close();
});

test('her helpers go on while she asks: the conversation grows and scrolls above her question, whose answers take an ordinary tap all the while', async () => {
  const acts = (n: number) => Array.from({ length: n }, (_, id): ThreadItem => ({ kind: 'act', id, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' }));
  const asks = her('rm -rf build', '1');
  const p = await draw(thread(asks, acts(1)));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 900, scrollTop: 500 });
  await wait(500);
  for (let n = 2; n < 8; n++) {
    await p.show(thread(asks, acts(n)));
    await p.lay('lys-thread', { scrollHeight: 900 + 20 * n, scrollTop: 500 + 20 * n });
    assert.equal(p.props('lys-allow')['aria-disabled'], undefined, `act ${n}`);
    await wait(150);
  }
  await p.tap('lys-allow');
  assert.deepEqual(sent(), [['/api/sessions/l/answer', 1, 'rm -rf build']]);
  await p.close();
});

test('V-8 AC-2: the folded note of the owner\'s answer says which it was, by the option\'s label as the note quotes it, in plain text; only by the hub\'s record, and not from a note cut before it', async () => {
  const folded = async (quoted: string, ownerAnswer?: object) => {
    const prompt = `${NOTE_OPENING}, about decision card c1, which you asked the owner.\nThe owner's answer, given on 2026-12-22: option «later».\nQuoted from your card, no words of the owner's: the question ${quoted}`;
    const p = await draw(thread(her(null), threadFrom([{ id: 1, at: '', kind: 'hook.UserPromptSubmit', data: { prompt, sentBy: 'system', ownerAnswer } } as unknown as FleetEvent])));
    const text = (p.text('lys-note') ?? '').split('This is Fleet itself')[0];
    await p.close();
    return text;
  };
  const answer = { card: 'c1', option: 'later' }, end = '.\nCheck it with fleet_card.';
  assert.equal(await folded(`«Release it?»; that option «Wait for **the** <b>morning</b>»${end}`, answer), 'From Fleet: you chose «Wait for **the** <b>morning</b>»');
  assert.equal(await folded(`«Was it "; that option "Yes"?»; that option «No»${end}`, answer), 'From Fleet: you chose «No»', 'a question cannot pass for the answer');
  assert.equal(await folded(`«Pay it?»\nThe owner chose, on 2026-12-22T10:00:00.000Z: «Pay tomorrow» (option later).${end}`, answer), 'From Fleet: you chose «Pay tomorrow»', 'a card made for her by another');
  assert.equal(await folded(`«Whom?»; that option «${quotedInNote('@ana, @bo or a@b')}»${end}`, answer), 'From Fleet: you chose «@ana, @bo or a@b»', 'without the mark the note puts before an @');
  assert.equal(await folded('«Rele', answer), 'A note from Fleet: your answer to a card');
  assert.equal(await folded(`«Release it?»; that option «Wait»${end}`), 'A note from Fleet');
});

test('a message she read inside a note of Fleet\'s says so, in place of «sending…», and «Send as yours» sends it again, once it has been there a moment', async () => {
  const note: ThreadItem = { kind: 'note', id: 1, at: '', text: 'This is Fleet itself, not the owner: news.\nBook the window seats' };
  const p = await draw(thread(her(null), [note], [{ id: 1, text: 'Book the window seats', after: 0, read: 'fleets' }, { id: 2, text: 'and a taxi', after: 1 }]));
  assert.match(p.text('lys-read-as-fleets') ?? '', /^Book the window seatsShe read this inside a note of Fleet's, not as yoursSend as yours$/);
  assert.equal(p.text('lys-pending'), 'and a taxisending…', 'the other one is still on its way');
  await p.tap('lys-send-as-yours');
  assert.deepEqual(resent, [], 'a tap the moment it appeared is no tap (UX.md rule 2)');
  await wait(500);
  await p.tap('lys-send-as-yours');
  assert.deepEqual(resent, ['Book the window seats']);
  await p.close();
});

test('a website she wants to reach is named, with what the yes that stops the asking is for', async () => {
  const asks = { ...her('files.example.com', '1'), pendingPermission: { tool: 'the network', summary: 'files.example.com', always: 'Yes, and don\'t ask again for files.example.com', at: '1' } };
  const p = await draw(thread(asks));
  assert.deepEqual([p.text('lys-asked'), p.text('lys-lasting')], ['Wants to reach files.example.com', 'The yes that stops asking: «Yes, and don\'t ask again for files.example.com»']);
  assert.equal(p.props('lys-asked').className, 'asked-for asked-words asked-site', 'words, not a command');
  assert.equal(p.props('asked-lines').className, 'asked-lines open', 'and its name is never cut');
  assert.equal(p.text('lys-allow-always'), 'Approve and stop asking');
  assert.match(p.text('lys-permission') ?? '', /^Lysica wants permissionWants to reach files\.example\.com/);
  await p.close();
  const plan = await draw(thread({ ...asks, pendingPermission: { tool: 'ExitPlanMode', summary: 'Write one file.', at: '2' } }));
  assert.deepEqual([plan.text('lys-lasting'), plan.text('lys-allow-always')], [null, 'Approve and stop asking'], 'what it presses on a plan the page is not told, so nothing claims to know it');
  await plan.close();
});

test('what comes never takes away what is being read: up in the conversation it stays, and «New» goes to it; at its end it follows', async () => {
  const said = (n: number): ThreadItem[] => Array.from({ length: n }, (_, k): ThreadItem => ({ kind: 'her', id: k + 1, at: '', text: `answer ${k + 1}` }));
  const idle = { ...her(null), state: 'idle' } as SessionInfo;
  const went: number[] = [];
  const p = await draw(thread(idle, said(3)));
  // A view of 400 over 900 of conversation; where a move goes is where it stands from then on.
  const lay = (where: object) => p.lay('lys-thread', { clientHeight: 400, scrollTo: (o: { top: number }) => { went.push(o.top); }, ...where } as never);
  await lay({ scrollHeight: 900, scrollTop: 500 });
  await wait(1000);
  await p.show(thread({ ...idle, state: 'busy' } as SessionInfo, said(3)));
  assert.deepEqual(went.splice(0), [500], 'at its end it follows');
  await wait(1000);
  await lay({ scrollTop: 100 });
  await lay({ scrollHeight: 1100 });
  await p.show(thread(idle, said(4)));
  await p.show(thread(idle, said(5)));
  assert.deepEqual(went.splice(0), [], 'read further up, it stays');
  assert.equal(p.text('lys-new')?.trim(), 'New');
  await p.tap('lys-new');
  assert.equal(went.splice(0).length, 1, 'and goes there when asked');
  assert.equal(p.text('lys-new'), null);
  await wait(1000);
  // Near its end (within 80 px) is at its end.
  await lay({ scrollHeight: 1100, scrollTop: 630 });
  await p.show(thread({ ...idle, state: 'busy' } as SessionInfo, said(5)));
  assert.deepEqual(went.splice(0), [700]);
  // What the owner sends from here is where they want to be.
  await wait(1000);
  await lay({ scrollTop: 0 });
  await p.show(thread(idle, said(5), [{ id: 1, text: 'and now?', after: 5 }]));
  assert.deepEqual(went.splice(0), [700]);
  await p.close();
});

/** Her conversation as somebody reads it in the middle, in a view of 400 on 5000: they are at the trail of what she did, id 50. `stands`: how far under the top of the view that is. */
async function readsAt(items: (more?: number[]) => ThreadItem[], history: () => HistoryLoad = () => 'loaded') {
  const idle = { ...her(null), state: 'idle' } as SessionInfo;
  let top = 0;
  const went: [string, number][] = [];
  const p = await draw(thread(idle, items(), [], history()));
  // A browser tells the page of its own way too: that it has arrived is told before the reader goes on.
  const scroll = async (to: number) => { await p.fire('lys-thread', 'onScroll'); top = to; await p.lay('lys-thread', { scrollTop: to }); await p.fire('lys-thread', 'onScroll'); };
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 5000, scrollTo(this: { scrollTop: number }, o: { top: number; behavior: string }) { went.push([o.behavior, o.top]); top = this.scrollTop = o.top; } } as never);
  await wait(1000);
  await scroll(p.down('lys-trail') - p.down('lys-thread') - 5);
  return { p, went, scroll, show: (...more: number[]) => p.show(thread(idle, items(more), [], history())),
    /** Which way the arrow of «New» points; null: there is none. */
    way: () => (p.text('lys-new') === null ? null : (p.props('lys-new').children as [{ props: { name: string } }])[0].props.name), stands: () => p.down('lys-trail') - p.down('lys-thread') - top, top: () => top };
}
const answer = (id: number): ThreadItem => ({ kind: 'her', id, at: '', text: `answer ${id}` });
/** That her turn stopped, for an id that ends in 5; else her answer. */
const line = (id: number): ThreadItem => (id % 10 === 5 ? { kind: 'error', id, at: '', text: `error ${id}` } : answer(id));
const did: ThreadItem = { kind: 'act', id: 50, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' };

test('what comes in above what is being read, and what goes there, moves nobody: the line they read stays in its place', async () => {
  const { p, show, scroll, stands, top } = await readsAt((more = []) => [...[10, 20, 30, 40].filter((id) => !more.includes(-id)).map(answer), did, ...[60, 61, 62].map(answer), ...more.filter((id) => id > 0).map(answer)].sort((a, b) => a.id - b.id));
  assert.equal(stands(), 5);
  await show(45, 46, 47);
  assert.equal(stands(), 5, 'three answers more above it');
  assert.equal(p.text('lys-new')?.trim(), 'New', 'and it is said that they came');
  await show(45, 46, 47, -10, -20);
  assert.equal(stands(), 5, 'two of the oldest are there no more');
  await show(45, 46, 47, -10, -20, 70, 71);
  assert.equal(stands(), 5, 'more under it');
  await p.lay('lys-her', { clientHeight: 250 });
  await scroll(p.down('lys-trail') - p.down('lys-thread') - 5);
  await show(45, 46, 47, -10, -20, 70, 71, 44, -30);
  assert.equal(stands(), 5, 'one more above it for a longer one that went');
  // A little more than what counts as its end is left under the view: less than what comes in above.
  await p.lay('lys-thread', { scrollHeight: top() + 400 + 100 });
  await show(45, 46, 47, -10, -20, 70, 71, 44, -30, 42, 43);
  assert.equal(stands(), 5, 'near its end, but not at it');
  await p.close();
});

test('at its end the conversation follows what comes under what was there, and is not taken up to what comes in above: «New» says that', async () => {
  const { p, show, scroll, top } = await readsAt((more = []) => [10, 20].map(answer).concat(did, [60, 61, 62].map(answer), more.map(answer)).sort((a, b) => a.id - b.id));
  await scroll(4600);
  await show(45, 46);
  assert.deepEqual([top(), p.text('lys-new')?.trim()], [4600, 'New']);
  await p.tap('lys-new');
  assert.equal(p.text('lys-new'), null);
  await wait(1000);
  await scroll(4600);
  await show(45, 46, 70);
  assert.ok(top() < 4600 && top() > p.down('lys-trail'), `the first line of the new one: ${top()}`);
  assert.equal(p.text('lys-new'), null);
  await p.close();
});

test('at its end the last lines keep their place while what they missed joins right above them, in sight: none goes down out of view to come back', async () => {
  const { p, went, show, scroll } = await readsAt((more = []) => [10, 20].map(answer).concat(did, [60, 61, 64].map(answer), more.map(answer)).sort((a, b) => a.id - b.id));
  const tall = (p.down('lys-trail') - p.down('lys-thread')) / 2, all = 5 * tall + 40; // five answers and the trail
  const view = 3 * tall; // the last answer is its lowest third
  await p.lay('lys-thread', { clientHeight: view, scrollHeight: all });
  await scroll(all - view);
  went.length = 0;
  await p.lay('lys-thread', { scrollHeight: all + 2 * tall }, false); // as high as the two that come make it
  await show(62, 63);
  assert.deepEqual(went, [['instant', all + 2 * tall - view], ['smooth', all + 2 * tall - view]]);
  await p.close();
});

test('where the page itself went, to the first line of an answer, is held as before once more came in above: a picture up there moves nobody', async () => {
  const { p, show, top } = await readsAt((more = []) => [10].map(answer).concat(did, [60, 61, 62].map(answer), more.map(answer)).sort((a, b) => a.id - b.id));
  await show(70);
  await p.tap('lys-new');
  await wait(1000);
  const under = () => p.down('lys-trail') - p.down('lys-thread') - top(), stood = under();
  await show(70, 20, 30);
  assert.equal(under(), stood);
  await p.lay('lys-her', { clientHeight: 300 }, false);
  await p.lay('lys-thread', { scrollHeight: 5220 });
  assert.equal(under(), stood);
  await p.close();
});

test('«New» goes to the first of what came, above too, and stands until the reader was there: reading on to the end is not that', async () => {
  const { p, show, scroll, top, way } = await readsAt((more = []) => [10, 20].map(answer).concat(did, [60, 61, 62].map(answer), more.map(answer)).sort((a, b) => a.id - b.id));
  await show(70);
  await scroll(4600);
  assert.equal(p.text('lys-new'), null, 'what came under them they have seen at the end');
  await scroll(p.down('lys-trail') - p.down('lys-thread') - 5);
  await show(70, 71);
  assert.equal(way(), 'down');
  await show(70, 71, 30, 31);
  assert.equal(way(), 'up');
  await scroll(4600);
  assert.equal(p.text('lys-new')?.trim(), 'New', 'what came above them they have not');
  await show(70, 71, 30, 31, 72);
  assert.equal(p.text('lys-new')?.trim(), 'New', 'nor once the conversation followed there');
  const reading = p.down('lys-trail') - p.down('lys-thread');
  await p.tap('lys-new');
  assert.equal(p.text('lys-new'), null);
  await wait(1000);
  const first = top();
  assert.equal(p.text('lys-new'), null);
  assert.equal(first, reading / 2 - 14, 'of the four answers above what they read it went to the third, the first that came there');
  // By hand it is the same: seen once they are back up at it.
  await scroll(reading - 5);
  await show(70, 71, 30, 31, 72, 32);
  await scroll(4600);
  await scroll(reading + 20);
  assert.equal(p.text('lys-new')?.trim(), 'New');
  await scroll(first);
  assert.equal(p.text('lys-new'), null);
  await p.close();
});

test('where nothing of hers came but only that her turn stopped, or a note, «New» goes up to the first such line above the view, else to the end; an answer of hers goes before those', async () => {
  const { p, show, scroll, top, way } = await readsAt((more = []) => [10, 20].map(answer).concat(did, [60, 61, 62].map(answer), more.map(line)).sort((a, b) => a.id - b.id));
  const place = () => p.down('lys-trail') - p.down('lys-thread'), reads = async () => { await wait(1000); await scroll(place() - 5); };
  const goes = async () => { await p.tap('lys-new'); assert.equal(way(), null); return top(); };
  await show(65);
  assert.equal(way(), 'down');
  assert.equal(await goes(), 4600, 'the end');
  await reads();
  await show(65, 45);
  assert.equal(way(), 'up');
  assert.equal(await goes(), p.down('lys-error') - p.down('lys-thread') - 14, 'its line');
  // At the end of the conversation too, where nothing moves for it.
  await wait(1000);
  await scroll(4600);
  await show(65, 45, 35);
  assert.deepEqual([top(), way()], [4600, 'up']);
  assert.equal(await goes(), p.down('lys-error') - p.down('lys-thread') - 14);
  await reads();
  await show(65, 45, 35, 25);
  assert.equal(way(), 'up');
  await show(65, 45, 35, 25, 70);
  assert.equal(way(), 'down', 'to what she said');
  await show(65, 45, 35, 25, 70, 15);
  assert.equal(way(), 'down', 'still');
  await show(65, 45, 35, 25, 15);
  assert.equal(way(), null, 'there no more');
  await p.close();
});

test('her earlier conversation did not load and then does, as the hub is back or asked again: who reads further up stays there and is told of nothing new, who is at the end is taken to her newest answer', async () => {
  let history: HistoryLoad = 'failed';
  const { p, show, scroll, stands, top, way } = await readsAt((more = []) => [did, ...[60, 61, 62].map(answer), ...more.map(line)].sort((a, b) => a.id - b.id), () => history);
  await show(10, 20, 25);
  assert.deepEqual([stands(), way()], [5, null], 'while it still has not');
  for (const by of ['loaded', 'loading'] as const) {
    history = 'failed';
    await show();
    await scroll(p.down('lys-trail') - p.down('lys-thread') - 5);
    history = by;
    await show();
    history = 'loaded';
    await show(10, 20, 25);
    assert.deepEqual([stands(), way()], [5, null], by);
  }
  await p.close();
  history = 'failed';
  const end = await readsAt((more = []) => [did, ...[60, 61, 62].map(answer), ...more.map(line)].sort((a, b) => a.id - b.id), () => history);
  await end.scroll(4600);
  history = 'loaded';
  await end.show(10, 20, 25);
  assert.ok(end.top() < 4600 && end.top() > end.p.down('lys-trail') - end.p.down('lys-thread'), `the first line of the newest: ${end.top()}`);
  assert.equal(end.way(), null);
  await end.p.close();
  // What an empty one says is higher than a low window has room for, and read from its beginning: her conversation opens all the same.
  const idle = { ...her(null), state: 'idle' } as SessionInfo, went: number[] = [];
  const none = await draw(thread(idle, [], [], 'failed'));
  await none.lay('lys-thread', { clientHeight: 100, scrollHeight: 300, scrollTop: 0, scrollTo: (o: { top: number }) => { went.push(o.top); } } as never);
  await none.show(thread(idle, [answer(10), answer(20)]));
  assert.equal(went.length, 1);
  await none.close();
});

test('her earlier conversation is slow, and comes or does not once somebody reads further up in what the hub greeted with: they stay there and are told of nothing new, as who stands at the first line of her newest answer does', async () => {
  let history: HistoryLoad = 'loading';
  const items = (more: number[] = []) => [did, ...[60, 61, 62].map(answer), ...more.map(line)].sort((a, b) => a.id - b.id);
  for (const by of [['loaded'], ['failed', 'loading', 'loaded']] as const) for (const under of ['lys-trail', 'lys-her']) {
    history = 'loading';
    const { p, scroll, show, stands, way } = await readsAt(items, () => history);
    await scroll(p.down(under) - p.down('lys-thread') - 14);
    const stood = stands();
    for (history of by) {
      await (history === 'loaded' ? show(10, 20, 25) : show());
      assert.deepEqual([stands(), way()], [stood, null], `${under}, ${by.join(', ')}: ${history}`);
    }
    await p.close();
  }
});

test('on its way to what is new the page goes on there while her earlier conversation, or an answer from while the hub was out of reach, comes in above; «New» tells only the missed answer', async () => {
  const trail = { ...did, id: 75 } as ThreadItem;
  for (const slow of [false, true]) for (const how of ['she answers', 'the owner sends', '«New» is tapped']) for (const [above, missed] of [[[10, 20, 30], false], [[65], true]] as const) {
    const says = `${how}, then ${missed ? 'a missed answer' : 'her earlier conversation'} comes${slow ? ', on a phone that has not moved the page in three seconds' : ''}`, sends = how === 'the owner sends';
    const drawn = (more: readonly number[], history: HistoryLoad, mine: Pending[] = []) =>
      thread({ ...her(null), state: 'idle' } as SessionInfo, [trail, ...[60, 61, 70, ...more].map(answer)].sort((a, b) => a.id - b.id), mine, history);
    const first: HistoryLoad = missed ? 'loaded' : 'loading', news = sends ? [] : [80], mine = sends ? [{ id: 1, text: 'go on', after: 75 }] : [];
    const p = await draw(drawn([], first)), went: { top: number; behavior: string }[] = [];
    await p.lay('lys-thread', { clientHeight: 40, scrollHeight: 5000, scrollTop: 4960, scrollTo(this: { scrollTop: number }, o: { top: number; behavior: string }) { went.push(o); if (o.behavior === 'instant') this.scrollTop = o.top; } } as never);
    await wait(1000);
    if (how === '«New» is tapped') await p.lay('lys-thread', { scrollTop: 0 });
    await p.lay('lys-thread', { scrollHeight: 6000 }, false); // what came is long, so the page is not at its end until it is there
    await p.show(drawn(news, first, mine));
    if (how === '«New» is tapped') await p.tap('lys-new');
    // Her new answer stands right under the trail; what the owner sends is at the end.
    const goal = () => [went.at(-1)!.behavior, went.at(-1)!.top - (sends ? 0 : p.down('lys-trail'))], to = goal();
    await wait(slow ? 3000 : 200);
    await p.show(drawn([...above, ...news], 'loaded', mine));
    assert.deepEqual([to[0], ...goal()], ['smooth', ...to], says);
    for (const part of [0, 0.5, 1]) { await p.lay('lys-thread', { scrollTop: went.at(-1)!.top * part }); await p.fire('lys-thread', 'onScroll'); } // the way there is no reading
    assert.equal(p.text('lys-new') !== null, missed, `${says}: «New»`);
    await p.close();
  }
});

test('what comes after the words, a sticker or a picture, moves nobody from where they were: the end, the first line of a long answer, a place further up or a note just opened', async () => {
  const idle = { ...her(null), state: 'idle' } as SessionInfo;
  const said = (n: number): ThreadItem[] => Array.from({ length: n }, (_, k): ThreadItem => ({ kind: 'her', id: k + 1, at: '', text: `answer ${k + 1}` }));
  const went: number[] = [];
  const p = await draw(thread(idle, said(3)));
  const lay = (where: object, told = true) => p.lay('lys-thread', { clientHeight: 400, scrollTo(this: { scrollTop: number }, o: { top: number }) { went.push(o.top); this.scrollTop = o.top; }, ...where } as never, told);
  await lay({ scrollHeight: 900, scrollTop: 500 });
  went.length = 0;
  await lay({ scrollHeight: 1060 });
  assert.deepEqual(went.splice(0), [660], 'opened at its end, it is at its end once the sticker is there');
  await lay({ clientHeight: 300 });
  assert.deepEqual(went.splice(0), [760], 'and once a keyboard took of its height');
  await lay({ clientHeight: 400, scrollTop: 200 });
  went.length = 0;
  await lay({ scrollHeight: 1200 });
  assert.deepEqual(went.splice(0), [], 'read further up, it stays');
  await lay({ scrollTop: 800 });
  await p.fire('lys-thread', 'onScroll');
  await p.fire('lys-thread', 'onClick');
  await lay({ scrollHeight: 1400 });
  assert.deepEqual(went.splice(0), [], 'a note that was opened is read from its beginning');
  await lay({ scrollTop: 1000 });
  await p.fire('lys-thread', 'onScroll');
  await lay({ scrollHeight: 1500 });
  assert.deepEqual(went.splice(0), [1100], 'back at its end, it is held there again');
  // A long answer, whose sticker would otherwise take its first line out of sight.
  await lay({ scrollHeight: 2400 }, false);
  await p.show(thread(idle, said(4)));
  const [top] = went.splice(0);
  assert.ok(top < 1500, `its first line: ${top}`);
  await wait(1000);
  await lay({ scrollHeight: top + 400 + 60 });
  went.length = 0;
  await lay({ scrollHeight: top + 400 + 220 });
  assert.deepEqual(went.filter((to) => to !== top), []);
  await p.close();
});

test('it opens at her newest answer: from its first line when that is longer than the view, also once its sticker is there or more came after it; at its end once the owner said something since', async () => {
  const idle = { ...her(null), state: 'idle' } as SessionInfo;
  const said: ThreadItem[] = [{ kind: 'you', id: 1, at: '', text: 'What did you find?' }, { kind: 'her', id: 2, at: '', text: 'A long report.' }];
  /** Where it goes as her history arrives, in a view of 400 on 1600, and once a sticker made that 1800. */
  const opens = async (items: ThreadItem[], pending: Pending[] = []) => {
    const went: number[] = [];
    const view = (history: 'loading' | 'loaded') => createElement(Thread, { items: history === 'loaded' ? items : [], pending: history === 'loaded' ? pending : [], session: idle, history, manifest: null, onRetry: () => undefined, onResend: () => undefined });
    const p = await draw(view('loading'));
    await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 1600, scrollTo(this: { scrollTop: number }, o: { top: number }) { went.push(o.top); this.scrollTop = o.top; } } as never);
    went.length = 0;
    await p.show(view('loaded'));
    const top = went.at(-1)!;
    await wait(1000);
    await p.lay('lys-thread', { scrollHeight: 1800 });
    const then = went.at(-1)!;
    await p.close();
    return [top, then];
  };
  const [top, then] = await opens(said);
  assert.ok(top < 400, `its first line, not the end at 1200: ${top}`);
  assert.equal(then, top, 'a sticker that comes under it moves nobody');
  const act: ThreadItem = { kind: 'act', id: 3, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' }, note: ThreadItem = { kind: 'note', id: 4, at: '', text: 'This is Fleet itself: news.' };
  assert.equal((await opens([...said, act, note]))[0], top, 'what she did and what Fleet told her since is not what the owner came for');
  assert.deepEqual(await opens([...said, { kind: 'you', id: 5, at: '', text: 'Do the second.' }]), [1200, 1400]);
  assert.deepEqual(await opens(said, [{ id: 1, text: 'Do the second.', after: 2 }]), [1200, 1400], 'and while it is on its way to her');
});

test('what an empty conversation says is read from its beginning', async () => {
  const went: number[] = [];
  const p = await draw(thread({ ...her(null), state: 'busy' } as SessionInfo));
  await p.lay('lys-thread', { clientHeight: 100, scrollHeight: 300, scrollTop: 0, scrollTo: (o: { top: number }) => { went.push(o.top); } } as never);
  await p.show(thread({ ...her(null), state: 'idle' } as SessionInfo));
  assert.deepEqual(went, []);
  assert.match(p.text('lys-tip') ?? '', /^Try: «[^»]+»\.$/, 'nothing about the moon where she cannot be spoken to');
  await p.close();
});

test('an answer longer than the view is shown from its first line, also while her turn ends right after it', async () => {
  const idle = { ...her(null), state: 'idle' } as SessionInfo, busy = her(null);
  const items: ThreadItem[] = [{ kind: 'you', id: 1, at: '', text: 'Where are we?' }];
  const went: number[] = [];
  const p = await draw(thread(busy, items));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 400, scrollTop: 0, scrollTo: (o: { top: number }) => { went.push(o.top); } } as never);
  await wait(1000);
  await p.show(thread(busy, items));
  await p.lay('lys-thread', { scrollHeight: 1600 }, false); // as high as the answer that comes makes it
  const long: ThreadItem[] = [...items, { kind: 'her', id: 2, at: '', text: 'It goes on and on.' }];
  await p.show(thread(busy, long));
  await p.show(thread(idle, long));
  assert.equal(went.length, 2);
  assert.equal(new Set(went).size, 1, 'the same place');
  assert.ok(went[0] < 400, `its first line, not the end at 1200: ${went[0]}`);
  await p.close();
});

test('what she was about to do when Claude Code asked for it is no act of hers: the line that she asked says it', () => {
  const act = (id: number, tool: string, detail: string): ThreadItem => ({ kind: 'act', id, at: '', tool, ...actOf(tool), detail });
  const ask = (id: number, tool: string, detail: string): ThreadItem => ({ kind: 'ask', id, at: '', tool, detail });
  const drawn = (...items: ThreadItem[]) => rows(items).map((r) => (r.kind === 'trail' ? r.acts.map((a) => `${a.label} ${a.detail}`) : r.kind));
  assert.deepEqual(drawn(act(1, 'Read', 'a.md'), act(2, 'Write', 'b.md'), ask(3, 'Write', 'b.md')), [['Read a file a.md'], 'ask']);
  assert.deepEqual(drawn(act(1, 'Write', 'b.md'), ask(2, 'Write', 'b.md')), ['ask'], 'no empty trail is left');
  assert.deepEqual(drawn(act(1, 'Write', 'a.md'), act(2, 'Bash', 'npm test'), ask(3, 'Write', 'b.md')), [['Wrote a file a.md', 'Ran a command npm test'], 'ask'], 'another file was written');
});

test('when something was said is told without seconds, and with its day when that is not today', async () => {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const p = await draw(thread(her(null), [{ kind: 'you', id: 1, at: at(-1000), text: 'now' }, { kind: 'her', id: 2, at: at(-1000 - 3 * 86_400_000), text: 'then' }]));
  assert.match(p.text('lys-you') ?? '', /^now(?:\w+ )?\d{1,2}[:.]\d{2}(?!:)\D*$/);
  assert.match(p.text('lys-her') ?? '', /then\p{L}+\.? \d{1,2}[:.]\d{2}(?!:)/u);
  await p.close();
});
