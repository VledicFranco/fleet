// Her open conversation leads to what the owner has yet to read (A-25, ADR-041; UX.md rule 10): it opens at the oldest of it, as a page draws it and out of her line alone, however late the hub says what
// that is, and «New» goes to what is out of sight. Which replies those are: over.test.ts; where the conversation stands otherwise: reading.test.ts, and folded: folded.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, highs, hub, scrolls, wait } from '../page.testkit.ts';
import type { Pending, ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { fresh, her, open, says, stop, takes } from './pane.testkit.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const said = (n: number): ThreadItem[] => Array.from({ length: n }, (_, k): ThreadItem => ({ kind: 'her', id: k + 1, at: '', text: `answer ${k + 1}` }));
/** The same as the hub gives it, of whichever session of hers, while this page's own log of her words does not hold it (over.ts). */
const given = (...ids: number[]): ThreadItem[] => ids.map((id): ThreadItem => ({ kind: 'her', id, at: '', text: `answer ${id}`, given: true }));
interface Told { opensAt?: number | null; unread?: number[] | null; led?: boolean; history?: HistoryLoad; pending?: Pending[]; shown?: { current: number }; folded?: boolean }

/** Her conversation in a view that is `high`, on so much of it as its lines take. `at`: which of her answers is at the top of the view, and so what it went to. */
async function reads(items: ThreadItem[], told: Told = {}, high = 80) {
  const sights: (readonly number[] | null)[] = [], onSight = (ids: readonly number[] | null) => { sights.push(ids); }, view = (x: Told, all = items) => createElement(Thread, { items: all, pending: x.pending ?? [], session: idle, history: x.history ?? 'loaded', manifest: null, onRetry: () => undefined, onResend: () => undefined,
    unread: x.unread === undefined ? [] : x.unread, opensAt: x.opensAt ?? null, led: x.led ?? false, shown: x.shown, folded: x.folded ?? false, watched: all.map((i) => i.id), onSight });
  const p = await draw(view(told));
  const lay = (where: object) => p.lay('lys-thread', { scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; }, ...where } as never);
  await lay({ clientHeight: high });
  const box = () => p.node('lys-thread') as { scrollTop: number; all(): Array<{ attributes: Record<string, string>; offsetTop: number; textContent: string }> };
  const at = () => { const b = box(), from = p.down('lys-thread') + b.scrollTop + 14; return Number(b.all().findLast((n) => n.attributes['data-testid'] === 'lys-her' && n.offsetTop <= from)?.textContent.match(/\d+/)?.[0]); };
  /** «New» is pressed, and the browser is there. */
  const goes = async () => { await p.tap('lys-new'); await p.fire('lys-thread', 'onScroll'); };
  /** How far under the top of the view that answer of hers begins; and the reader's own hand puts it there. */
  const stands = (id: number) => { const b = box(); return b.all().find((n) => n.attributes['data-testid'] === 'lys-her' && n.textContent.match(/\d+/)?.[0] === String(id))!.offsetTop - p.down('lys-thread') - b.scrollTop; };
  const puts = async (id: number, under: number) => { await p.fire('lys-thread', 'onWheel'); await p.lay('lys-thread', { scrollTop: box().scrollTop + stands(id) - under }); await p.fire('lys-thread', 'onScroll'); };
  /** It is scrolled to that answer of hers, or to its end, by something else than a hand on the page: a screen reader, the browser's own search. */
  const isAt = async (id: number) => { const to = box().all().find((n) => n.attributes['data-testid'] === 'lys-her' && n.textContent === `answer ${id}`)!; await p.lay('lys-thread', { scrollTop: to.offsetTop - p.down('lys-thread') - 14 }); await p.fire('lys-thread', 'onScroll'); };
  const left = () => { const b = p.node('lys-thread') as { scrollTop: number; scrollHeight: number; clientHeight: number }; return b.scrollHeight - b.clientHeight - b.scrollTop; };
  const show = (x: Told, all?: ThreadItem[]) => p.show(view(x, all));
  /** Her line alone is drawn, and the conversation again: a box that is not drawn has no height and is scrolled nowhere. */
  const fold = async (x: Told = {}, all?: ThreadItem[]) => { await show({ ...x, folded: true }, all); await lay({ clientHeight: 0, scrollTop: 0 }); };
  const unfold = async (x: Told = {}, all?: ThreadItem[]) => { await p.lay('lys-thread', { clientHeight: high }, false); await show(x, all); await p.fire('lys-thread', 'onScroll'); };
  return { p, lay, at, isAt, stands, puts, left, sights, goes, fold, unfold, isNew: () => p.text('lys-new') !== null, show };
}
beforeEach(fresh);

test('A-25 AC-6: it opens at the oldest reply the owner has yet to read, not at her newest: as it is drawn, as her line alone is opened, and once the hub has said which that is', async () => {
  const plain = await reads(said(20));
  assert.equal(plain.at(), 20, 'nothing is unread');
  await plain.p.close();
  const p = await reads(said(20), { opensAt: 5 });
  assert.equal(p.at(), 5);
  // Her line alone: nothing of the conversation is drawn. Opened again, it is at what is unread by then.
  await p.fold({ opensAt: 9 });
  await p.unfold({ opensAt: 9 });
  assert.equal(p.at(), 9);
  await p.p.close();

  // The hub says it after her conversation, and her conversation comes after what the hub greeted with.
  const late = await reads(said(20));
  await late.show({ opensAt: 5 });
  assert.equal(late.at(), 5);
  await late.show({ opensAt: 9 });
  assert.equal(late.at(), 5, 'once it is there it goes nowhere for another');
  await late.p.close();
  const slow = await reads(said(20).slice(17), { opensAt: 19, unread: [19, 20], history: 'loading' });
  await slow.show({ opensAt: 5, unread: [5, 19, 20], history: 'loaded' }, said(20));
  assert.equal(slow.at(), 5);
  await slow.p.close();
});

test('A-25 AC-6: who reads already is not taken to what the hub says late to be unread, nor from what came meanwhile: «New» leads there', async () => {
  const p = await reads(said(20));
  await p.p.fire('lys-thread', 'onWheel', {});
  await p.show({ opensAt: 5, unread: [5] });
  assert.deepEqual([p.at(), p.isNew()], [20, true]);
  await p.goes();
  assert.deepEqual([p.at(), p.isNew()], [5, false]);
  await p.p.close();

  const came = await reads(said(20));
  await came.show({}, said(21));
  await came.p.fire('lys-thread', 'onScroll');
  await came.show({ opensAt: 5, unread: [5] }, said(21));
  assert.equal(came.at(), 21);
  await came.p.close();
});

test('A-25 AC-6: her earlier conversation that comes late, or the hub later still with what is unread, takes nobody there who is elsewhere by then, however they came there, nor who sent something', async () => {
  const lately = said(20).slice(9), order: Pending[] = [{ id: 1, text: 'and now?', after: 20 }];
  const p = await reads(lately, { opensAt: 20, history: 'loading' });
  await p.isAt(11);
  await p.show({ opensAt: 20, unread: [20] }, said(20));
  assert.deepEqual([p.at(), p.isNew()], [11, true]);
  await p.p.close();
  const told = await reads(said(20));
  await told.isAt(11);
  await told.show({ opensAt: 5, unread: [5] });
  assert.deepEqual([told.at(), told.isNew()], [11, true]);
  await told.p.close();

  // The browser itself goes along with a picture that comes in above, and may say so before it says that the page grew: that is nobody's going elsewhere.
  const pictured = await reads(said(20)), top = () => (pictured.p.node('lys-thread') as { scrollTop: number }).scrollTop, stood = [top(), pictured.p.tall('lys-her')];
  await pictured.p.lay('lys-her', { clientHeight: 250 }, false);
  await pictured.p.lay('lys-thread', { scrollTop: stood[0] + 250 - stood[1] }, false);
  await pictured.p.fire('lys-thread', 'onScroll');
  await pictured.p.lay('lys-thread', {});
  assert.equal(pictured.at(), 20);
  await pictured.show({ opensAt: 5 });
  assert.equal(pictured.at(), 5);
  await pictured.p.close();

  // What they sent stands at the end, and they are there: also where both come at once, and where they sent it from another tab of hers.
  const sends = await reads(lately, { opensAt: 15, history: 'loading' });
  assert.equal(sends.at(), 15);
  await sends.show({ opensAt: 15, history: 'loading', pending: order }, lately);
  await sends.p.fire('lys-thread', 'onScroll');
  assert.equal(sends.left(), 0);
  await sends.show({ opensAt: 15, unread: [15], pending: order }, said(20));
  assert.deepEqual([sends.left(), sends.isNew()], [0, true]);
  await sends.p.close();
  const both = await reads(lately, { opensAt: 15, history: 'loading' });
  await both.show({ opensAt: 15, pending: order }, said(20));
  assert.equal(both.left(), 0);
  await both.p.close();
  const later = await reads(said(20));
  await later.show({ pending: order });
  await later.show({ opensAt: 5, pending: order });
  assert.equal(later.left(), 0);
  await later.p.close();
  highs.set('lys-thread', 80);
  const sticker = await reads(said(20), { opensAt: 5, pending: order });
  assert.equal(scrolls.at(-1)?.top, sticker.left(), 'as it is drawn it goes to its end');
  await sticker.p.close();
});

test('A-25 AC-6: told late of an older unread reply, the conversation stays at the unread one it opened at with all her history there, and «New» leads to the older; while that history was on its way it goes there', async () => {
  const p = await reads(said(20), { opensAt: 20, unread: [20] });
  assert.equal(p.at(), 20);
  await p.show({ opensAt: 5, unread: [5, 20] });
  assert.deepEqual([p.at(), p.isNew()], [20, true]);
  await p.goes();
  assert.equal(p.at(), 5);
  await p.p.close();
  const slow = await reads(said(20), { opensAt: 20, unread: [20], history: 'loading' });
  await slow.show({ opensAt: 5, unread: [5, 20], history: 'loading' });
  assert.equal(slow.at(), 5);
  await slow.p.close();
});

test('A-25 AC-6, AC-8: at the reply it opened at it stays while her history is still on its way, that comes, or it does not: also once that reply counts as seen and the next unread one is known, whether her words over the line were pressed or the line between the two', async () => {
  // Of an earlier session, with some of her newest words there or none; and among her newest, with one after it or none, so that the conversation ends right under it.
  for (const [lately, is, after] of [[[...given(5, 6), ...said(20).slice(17)], 5, 6], [given(5, 6), 5, 6], [said(20).slice(17), 19, 20]] as const)
  for (const led of [true, false]) for (const left of [[], [after]]) for (const by of [['loaded'], ['failed', 'loaded']] as const) for (const folds of [false, true]) {
    const what = `${is} of ${lately.length}, ${left.length + 1} unread, ${led ? 'its words' : 'the line'} pressed, ${by.join(', ')}${folds ? ', a question folds it meanwhile' : ''}`, all = [is, ...left], next = left[0] ?? null;
    // Out of her line alone, in a view as high as one of them.
    const p = await reads([...lately], { history: 'loading', opensAt: is, unread: all, folded: true });
    await p.fold({ history: 'loading', opensAt: is, unread: all });
    await p.unfold({ history: 'loading', opensAt: is, unread: all, led });
    assert.equal(p.at(), is, what);
    // The page counts it as seen, and says what is left.
    await p.show({ history: 'loading', opensAt: next, unread: [...left] });
    assert.deepEqual([p.at(), p.isNew()], [is, left.length > 0], `${what}: seen`);
    if (folds) await p.fold({ history: 'loading', opensAt: next, unread: [...left] });
    for (const history of by) {
      const now = history === 'loaded' ? said(20) : [...lately];
      if (folds) { await p.fold({ history, opensAt: next, unread: [...left] }, now); continue; }
      await p.show({ history, opensAt: next, unread: [...left] }, now);
      assert.deepEqual([p.at(), p.isNew()], [is, left.length > 0], `${what}: ${history}`);
    }
    if (folds) { await p.unfold({ opensAt: next, unread: [...left] }, said(20)); assert.deepEqual([p.at(), p.isNew()], [is, left.length > 0], what); }
    // Nor does an older one that is told of later still take them from there: they were at it.
    await p.show({ opensAt: 3, unread: [3, ...left] }, said(20));
    assert.deepEqual([p.at(), p.isNew()], [is, true], `${what}: and an older one, told late`);
    await p.p.close();
  }
});

test('A-25 AC-6: until the reply it opened at counts as seen an older one that the hub names late is gone to, for who touched nothing: not for who pressed the words of theirs, nor once her history is there with something unread', async () => {
  const lately = [...given(5, 6), ...said(20).slice(17)], opened = { history: 'loading', opensAt: 5, unread: [5, 6] } as const, older = { opensAt: 3, unread: [3, 5, 6] };
  for (const [led, first, is] of [[false, 'the hub', 3], [true, 'the hub', 5], [false, 'her history', 5]] as const) {
    const p = await reads(lately, { ...opened, unread: [...opened.unread], folded: true });
    await p.fold({ ...opened, unread: [...opened.unread] });
    await p.unfold({ ...opened, unread: [...opened.unread], led });
    if (first === 'the hub') await p.show({ history: 'loading', ...older }, [...given(3), ...lately]);
    else { await p.show({ opensAt: 5, unread: [5, 6] }, said(20)); await p.show(older, said(20)); }
    assert.deepEqual([p.at(), p.isNew()], [is, true], `${led ? 'its words' : 'the line'} pressed, ${first} first`);
    await p.p.close();
  }
});

test('A-25 AC-6: a reply gone to that ends so near the end that it cannot be at the top is there once her earlier conversation came in under it, also folded meanwhile', async () => {
  for (const folds of [false, true]) {
    const p = await reads(given(5, 6), { history: 'loading', opensAt: 6, unread: [6], folded: true }, 200);
    await p.fold({ history: 'loading', opensAt: 6, unread: [6] });
    await p.unfold({ history: 'loading', opensAt: 6, unread: [6], led: true });
    assert.deepEqual([p.left(), p.stands(6) > 14], [0, true]);
    if (folds) { await p.fold({ history: 'loading', unread: [] }); await p.fold({}, said(20)); await p.unfold({}, said(20)); } else await p.show({}, said(20));
    assert.deepEqual([p.stands(6), p.isNew()], [14, false], folds ? 'folded' : 'open');
    await p.p.close();
  }
});

test('A-25 AC-6: words on ended work that only the hub gave stand where the reader has them as her earlier conversation comes in under them, and nothing of that is new', async () => {
  // With more under them, or little enough that the reader stands at the end; and with none of her newest words there, where nobody touched anything.
  for (const lately of [said(20).slice(17), said(20).slice(19), []]) for (const more of [said(20), [...given(2), ...said(20).slice(2)]]) for (const folds of [false, true]) {
    const p = await reads([...given(5, 6), ...lately], { opensAt: 5, unread: [5, 6], history: 'loading' }, 200), what = `${lately.length} of her newest were there${folds ? ', folded meanwhile' : ''}`;
    if (lately.length) await p.puts(6, 30);
    await p.show({ history: 'loading' });
    if (folds) { await p.fold({ history: 'loading' }); await p.fold({}, more); await p.unfold({}, more); } else await p.show({}, more);
    // The reader's own place is held to the pixel.
    assert.deepEqual([lately.length ? p.stands(6) : p.at(), p.isNew()], [lately.length ? 30 : 5, false], what);
    // What she says from now on is, and who stands further up is told so.
    await p.puts(6, 30);
    await p.show({}, [...more, ...said(21).slice(20)]);
    assert.deepEqual([p.stands(6), p.isNew()], [30, true], what);
    await p.p.close();
  }
});

test('A-25 AC-6: what joins right under words that only the hub gave leaves who reads those where they are, also with her history there already; who stands at the end goes along with what she says next', async () => {
  const newer = said(20).slice(16), missed = said(16).slice(13), p = await reads([...given(5, 6), ...newer], { opensAt: 5, unread: [5, 6] }, 200);
  await p.puts(6, 30);
  await p.show({}, [...given(5, 6), ...missed, ...newer]);
  assert.deepEqual([p.stands(6), p.isNew()], [30, false], 'older than what else was there: no news');
  await p.p.close();
  // The end is so near under those words that they are in view there too.
  const end = await reads([...given(5, 6), ...said(20).slice(19)], { opensAt: 5, unread: [5, 6] }, 200);
  await end.puts(6, 30);
  await end.show({}, [...given(5, 6), ...said(20).slice(19), ...said(21).slice(20)]);
  assert.equal(end.at(), 20, 'at her newest answer, which the view shows whole with the one before it');
  // Folded and drawn again with what she did meanwhile, which is no news, it is at its end as before.
  const did = (id: number): ThreadItem => ({ kind: 'act', id, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' }), told = [...given(5, 6), ...said(20).slice(19)];
  const does = await reads(told, { opensAt: 5, unread: [5, 6] }, 240);
  await does.puts(6, 30);
  await does.fold({});
  await does.fold({}, [...told, did(21), did(22), did(23)]);
  await does.unfold({}, [...told, did(21), did(22), did(23)]);
  assert.equal(does.left(), 0);
  await does.p.close();
  await end.p.close();
});

test('A-25 AC-6: folded to her line while her history is on its way, or as the hub says late what is unread, it opens at the oldest of it all the same, also where she answered meanwhile, and as soon as it is known', async () => {
  const lately = said(20).slice(17), first = await reads(lately, { history: 'loading', folded: true });
  await first.fold({ history: 'loading' }, lately);
  await first.fold({ opensAt: 5, unread: [5] }, said(20));
  await first.unfold({ opensAt: 5, unread: [5] }, said(20));
  assert.equal(first.at(), 5, 'her history came while it was folded');
  await first.p.close();
  // The hub named it before that history brought it, and the owner looked in between: nothing of it was there to go to.
  const named = await reads(lately, { history: 'loading', opensAt: 5, unread: [5] });
  assert.equal(named.at(), 20);
  await named.fold({ history: 'loading', opensAt: 5, unread: [5] }, lately);
  await named.fold({ opensAt: 5, unread: [5] }, said(20));
  await named.unfold({ opensAt: 5, unread: [5] }, said(20));
  assert.equal(named.at(), 5);
  await named.p.close();
  const slow = await reads(lately, { history: 'loading', folded: true });
  await slow.fold({ history: 'loading' }, lately);
  await slow.unfold({ opensAt: 19, unread: [19], history: 'loading' }, lately);
  assert.equal(slow.at(), 19);
  await slow.show({ opensAt: 5, unread: [5, 19] }, said(20));
  assert.equal(slow.at(), 5, 'and after it was opened');
  await slow.p.close();

  // The owner read on in the middle of it, and left it for the map.
  const p = await reads(said(20));
  await p.isAt(11);
  await p.fold();
  await p.fold({ opensAt: 5, unread: [5] });
  await p.unfold({ opensAt: 5, unread: [5] });
  assert.equal(p.at(), 5, 'told while it was folded');
  await p.isAt(11);
  await p.fold({ unread: [] });
  await p.fold({ opensAt: 7, unread: [7, 21] }, said(21));
  await p.unfold({ opensAt: 7, unread: [7, 21] }, said(21));
  assert.deepEqual([p.at(), p.isNew()], [7, true], 'the older one first, and «New» leads to her answer');
  await p.isAt(11);
  await p.fold({ unread: [] }, said(21));
  await p.fold({}, said(22));
  await p.unfold({}, said(22));
  assert.equal(p.at(), 22);
  await p.show({ opensAt: 3, unread: [3] }, said(22));
  assert.equal(p.at(), 3, 'told once it was opened at her answer, and touched by nobody');
  await p.p.close();
});

test('A-25 AC-6: an unread reply the reader left behind takes nobody from where they were as the conversation is folded and drawn again, as a question does; whoever presses its words over her line is at it', async () => {
  const p = await reads(said(20), { opensAt: 5, unread: [5, 12] });
  await p.isAt(15);
  for (const _ of ['once', 'and again']) {
    await p.fold({ opensAt: 5, unread: [5, 12] });
    await p.unfold({ opensAt: 5, unread: [5, 12] });
    assert.deepEqual([p.at(), p.isNew()], [15, true]);
  }
  await p.fold({ opensAt: 5, unread: [5, 12] });
  await p.unfold({ opensAt: 12, unread: [12] });
  assert.equal(p.at(), 15, 'the older one was closed over her line, and the next is no news either');
  await p.fold({ opensAt: 12, unread: [12] });
  await p.unfold({ opensAt: 12, unread: [12], led: true });
  assert.equal(p.at(), 12);
  await p.p.close();
});

test('A-25 AC-6: while the page is out of sight nothing says what is unread: a reply that was known before is no news after, and who read further up in the conversation has their place again once the question that folded it is answered', async () => {
  const p = await reads(said(20), { opensAt: 5, unread: [5, 12] }), known: Told = { opensAt: 5, unread: [5, 12] };
  await p.show(known);
  await p.isAt(15);
  await p.show({ unread: null });
  await p.fold({ unread: null });
  await p.fold(known);
  await p.unfold(known);
  assert.deepEqual([p.at(), p.isNew()], [15, true]);
  // The question comes as the page is looked at again, before the hub has answered.
  await p.show({ unread: null });
  await p.fold(known);
  await p.unfold(known);
  assert.equal(p.at(), 15);
  await p.show({ unread: null });
  await p.fold({ unread: null });
  await p.unfold({ opensAt: 3, unread: [3, 5, 12] });
  assert.equal(p.at(), 3, 'one that was not known is');
  await p.p.close();
});

test('A-25 AC-6: what the owner sent from her line alone is what the conversation opens at, its end, also with a reply unread; once she answered it is that reply again, and where she did not take it', async () => {
  const order: Pending[] = [{ id: 1, text: 'and now?', after: 20 }], took: ThreadItem = { kind: 'you', id: 21, at: '', text: 'and now?' }, more: ThreadItem = { kind: 'her', id: 22, at: '', text: 'answer 22' };
  const left = async () => { const p = await reads(said(20), {}); await p.isAt(11); await p.fold(); return p; };
  const p = await left();
  await p.fold({ pending: order });
  await p.fold({ pending: order, opensAt: 5, unread: [5] });
  await p.unfold({ pending: order, opensAt: 5, unread: [5] });
  assert.deepEqual([p.left(), p.isNew()], [0, true], 'it waits');
  await p.show({ pending: order, opensAt: 4, unread: [4] });
  assert.equal(p.left(), 0, 'and nothing told late takes them from there');
  await p.p.close();
  const untouched = await reads(said(20), {});
  await untouched.fold({ pending: order });
  await untouched.unfold({ pending: order });
  await untouched.show({ pending: order, opensAt: 4, unread: [4] });
  assert.equal(untouched.left(), 0, 'nor who had touched nothing in it before');
  await untouched.p.close();
  const taken = await left();
  await taken.fold({ pending: order });
  await taken.fold({ opensAt: 5, unread: [5] }, [...said(20), took]);
  await taken.unfold({ opensAt: 5, unread: [5] }, [...said(20), took]);
  assert.equal(taken.left(), 0, 'she has it');
  await taken.p.close();
  const answered = await left();
  await answered.fold({ pending: order });
  await answered.fold({ opensAt: 22, unread: [22] }, [...said(20), took, more]);
  await answered.unfold({ opensAt: 22, unread: [22] }, [...said(20), took, more]);
  assert.equal(answered.at(), 22);
  await answered.p.close();
  // Her answer to the order before it came, longer than the view, and the second one waits behind that; and one that was refused.
  for (const pending of [[{ id: 2, text: 'and then?', after: 20 }], []]) {
    const q = await left(), all = pending.length ? said(21) : said(20), is = pending.length ? 21 : 5;
    await q.fold({ pending: [{ id: 2, text: 'and then?', after: 20 }] });
    await q.fold({ pending, opensAt: is, unread: [is] }, all);
    if (pending.length) await q.lay({ scrollHeight: 5000 });
    await q.unfold({ pending, opensAt: is, unread: [is] }, all);
    assert.deepEqual([q.at(), q.left() > 0], [is, true]);
    await q.p.close();
  }
});

test('A-25 AC-6: an order that still waits was not just sent: another of her tabs and back, the conversation opens at the reply that came meanwhile, and at its end for one sent from there', async () => {
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: null, endedWork: [] }));
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  const p = await open({ alone: false }), top = () => scrolls.findLast((x) => x.what === 'lys-thread')?.top, stands = (id: string) => p.down(id) - p.down('lys-thread') - 14;
  highs.set('lys-thread', 80);
  await p.lay('lys-thread', { clientHeight: 80 });
  await wait(50);
  await takes(1, 'is it green?', 'human');
  for (const words of ['and the docs?', 'and the shop?']) { await p.fire('lys-input', 'onChange', { target: { value: words } }); await p.tap('lys-send'); await wait(50); }
  await p.tap('lys-tab-stickers');
  await says({ t: 'event', event: stop(2, 'It is green.') });
  scrolls.length = 0;
  await p.tap('lys-tab-chat');
  const end = () => { const b = p.node('lys-thread') as { scrollHeight: number; clientHeight: number }; return b.scrollHeight - b.clientHeight; };
  assert.ok(stands('lys-her') < end(), 'two orders wait under it');
  assert.equal(top(), stands('lys-her'));
  await p.close();
  const shown = { current: 0 }, sent: Told = { opensAt: 5, unread: [5], shown, pending: [{ id: 1, text: 'and now?', after: 20 }] };
  const now = await reads(said(20), sent);
  assert.deepEqual([scrolls.at(-1)?.top, shown.current], [now.left(), 1]);
  await now.p.close();
  const again = await reads(said(20), sent);
  assert.notEqual(scrolls.at(-1)?.top, again.left());
  await again.p.close();
});

test('A-25 AC-6: «New» stands for as long as an unread reply is out of sight, above or below, goes to the oldest of them, and not over a view that has room for nothing else', async () => {
  const p = await reads(said(20), { opensAt: 5, unread: [5, 12] });
  await p.show({ unread: [5, 12] });
  assert.deepEqual([p.at(), p.isNew()], [5, true], 'the next is further down');
  await p.goes();
  await p.show({ unread: [12] });
  assert.deepEqual([p.at(), p.isNew()], [12, false]);
  await p.show({ unread: [3, 12] });
  assert.equal(p.isNew(), true);
  await p.lay({ clientHeight: 40 });
  await p.show({ unread: [3] });
  assert.equal(p.isNew(), false);
  await p.p.close();
});

test('A-25 AC-6: in a conversation hardly higher than «New» itself it does not lie over the end of an unread reply that is being read: it is there once that end was in sight, and what comes meanwhile is told all the same', async () => {
  const p = await reads(said(20), { opensAt: 5, unread: [5, 12] }, 80);
  await p.puts(5, 65);
  await p.show({ unread: [5, 12] });
  assert.equal(p.isNew(), false, 'its first line alone is in sight');
  await p.puts(5, 14);
  await p.show({ unread: [5, 12] });
  assert.equal(p.isNew(), true, 'all of it is');
  await p.puts(5, 65);
  await p.show({ unread: [5, 12] }, said(21));
  assert.equal(p.isNew(), true, 'she said something');
  await p.p.close();
  // Where there is room under its first lines it stands there at once.
  const high = await reads(said(20), { opensAt: 5, unread: [5, 12] }, 120);
  await high.puts(5, 105);
  await high.show({ unread: [5, 12] });
  assert.equal(high.isNew(), true);
  await high.p.close();
});

test('A-25 AC-8: of what the page only passes by on its way to another place it tells nothing, and nothing of a conversation that is not drawn', async () => {
  const p = await reads(said(20), {}, 200);
  await p.show({});
  assert.ok(p.sights.at(-1)?.includes(20) && !p.sights.at(-1)?.includes(5), String(p.sights.at(-1)));
  await p.lay({ clientHeight: 0 });
  await p.show({});
  assert.equal(p.sights.at(-1), null);
  p.sights.splice(0);
  // Opened, it stands for a moment where it stood: what is there is not what the owner came for.
  await p.p.lay('lys-thread', { clientHeight: 200 }, false);
  await p.show({ opensAt: 5 });
  assert.equal(p.sights.length, 0);
  await p.lay({});
  await p.show({ opensAt: 5 });
  assert.ok(p.sights.at(-1)?.includes(5) && !p.sights.at(-1)?.includes(20), String(p.sights.at(-1)));
  // «New» leads on, with motion: until the browser says that it is there, all it shows is the way.
  await p.show({ unread: [18] });
  await p.p.tap('lys-new');
  p.sights.splice(0);
  await p.show({ unread: [18] });
  assert.equal(p.sights.length, 0);
  await p.p.fire('lys-thread', 'onScroll');
  assert.ok(p.sights.at(-1)?.includes(18) && !p.sights.at(-1)?.includes(5), String(p.sights.at(-1)));
  await p.p.close();
});
