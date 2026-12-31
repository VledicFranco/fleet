// Who waits for the owner (model.ts), and the card, the digest, «Seen» and the summary made from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCards, fakeHost } from '../testing.ts';
import { NeedsSetup } from '../context.ts';
import { chatActions, chatCard, chatTools, decided, recent, waitingIn, type Chat } from './index.ts';
import type { Message } from './model.ts';

const at = (hhmm: string) => `2026-12-19T${hhmm}:00.000Z`;
const msg = (id: string, conversation: string, who: string, time: string, o: Partial<Message> = {}): Message => ({ id, conversation, who, mine: who === 'me', at: at(time), text: `text ${id}`, ...o });
const chat = (messages: Message[], o: Partial<Chat> = {}): Chat => ({
  conversations: [{ id: 'd1', kind: 'direct', title: 'Ana' }, { id: 'g1', kind: 'group', title: 'Trip' }, { id: 'quiet', kind: 'direct', title: 'Loud', muted: true }], messages, seen: {}, gists: {}, ...o,
});
const waiting = (c: Chat) => waitingIn(c).map((w) => [w.conversation.id, w.why, w.messages.map((m) => m.id).join()]);
const plugin = { manifest: { links: ['*'] }, actions: chatActions() } as never;

test('a direct chat waits while the last word is theirs', () => {
  assert.deepEqual(waiting(chat([msg('1', 'd1', 'me', '08:00'), msg('2', 'd1', 'Ana', '09:00'), msg('3', 'd1', 'Ana', '09:05')])), [['d1', 'direct', '2,3']]);
  assert.deepEqual(waiting(chat([msg('2', 'd1', 'Ana', '09:00'), msg('3', 'd1', 'me', '09:05')])), []);
  assert.deepEqual(waiting(chat([msg('2', 'd1', 'Ana', '09:00', { reacted: true })])), [], 'a reaction is an answer');
  assert.deepEqual(waiting(chat([msg('2', 'd1', 'Robot', '09:00', { bot: true })])), [], 'a robot does not wait');
  assert.deepEqual(waiting(chat([msg('2', 'quiet', 'Loud', '09:00')])), [], 'silenced by the owner');
});

test('a group waits only for who named or answered the owner, thread by thread', () => {
  const c = chat([msg('1', 'g1', 'Ana', '09:00'), msg('2', 'g1', 'Bo', '09:01', { toMe: true }), msg('3', 'g1', 'Cy', '09:02', { thread: 't', toMe: true }), msg('4', 'g1', 'me', '09:03', { thread: 't' })]);
  assert.deepEqual(waiting(c), [['g1', 'mention', '2']], 'an answer in one thread does not answer the open floor');
});

test('what the owner has seen waits again when something new comes', () => {
  const first = chat([msg('1', 'd1', 'Ana', '09:00')]);
  const id = waitingIn(first)[0].id;
  assert.deepEqual(waiting({ ...first, seen: { [id]: at('09:00') } }), []);
  assert.deepEqual(waiting({ ...chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'Ana', '09:10')]), seen: { [id]: at('09:00') } }), [['d1', 'direct', '2']]);
});

test('who has waited longest comes first, and times in other zones are still instants', () => {
  const c = chat([msg('1', 'g1', 'Bo', '09:30', { toMe: true }), { ...msg('2', 'd1', 'Ana', '09:00'), at: '2026-12-19T10:00:00+01:00' }]);
  assert.deepEqual(waiting(c).map((w) => w[0]), ['d1', 'g1']);
});

test('only the last week and the newest of each conversation are kept', () => {
  const now = new Date(at('10:00'));
  const old = { ...msg('old', 'd1', 'Ana', '09:00'), at: '2026-12-11T09:00:00Z' };
  const many = Array.from({ length: 80 }, (_, i) => ({ ...msg(`m${i}`, 'g1', 'Bo', '09:00'), at: new Date(now.getTime() - (80 - i) * 1000).toISOString() }));
  const kept = recent([old, ...many, many[79]], now);
  assert.equal(kept.length, 60);
  assert.equal(kept.at(-1)!.id, 'm79');
  assert.equal(kept[0].id, 'm20');
});

const host = (data: Chat, o: Partial<Parameters<typeof fakeHost<object, Chat>>[0]> = {}) => fakeHost<object, Chat>({ config: {}, hosts: [], title: 'Work', data, ...o });

test('the card names who waits, and shows one person\'s words with their name', () => {
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'g1', 'Bo', '09:01', { toMe: true })]));
  const [card] = assertCards(plugin, [chatCard(h.ctx, { icon: 'chat' })]);
  assert.equal(card.headline, '2 conversations wait for you');
  const items = card.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  assert.deepEqual(items.map((i) => [i.title, i.who, i.detail]), [['Ana', undefined, 'text 1'], ['Trip', 'Bo', 'text 2']]);
  assert.equal(assertCards(plugin, [chatCard(host(chat([])).ctx, { icon: 'chat' })])[0].headline, 'Nobody waits for you');
  assert.equal(chatCard({ ...host(chat([])).ctx, data: null }, { icon: 'chat' }).tone, 'unknown', 'not read yet is not «nobody»');
  assertCards(plugin, [chatCard({ ...host(chat([])).ctx, data: null }, { icon: 'chat' })]);
});

test('H-22 AC-2: a line of somebody whose name is not known says so, and never an empty name: a direct chat without one, a group whose last writer has none', () => {
  const conversations = [{ id: 'd1', kind: 'direct' as const, title: 'Ana' }, { id: 'd2', kind: 'direct' as const, title: '' }, { id: 'g1', kind: 'group' as const, title: 'Trip' }, { id: 'g2', kind: 'group' as const, title: 'Yard' }];
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd2', '', '09:01'), msg('3', 'g1', '', '09:02', { toMe: true }), msg('4', 'g2', 'Bo', '09:03', { toMe: true })], { conversations }));
  const [card] = assertCards(plugin, [chatCard(h.ctx, { icon: 'chat' })]);
  const items = card.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  assert.deepEqual(items.map((i) => [i.title, i.who, i.unnamed, Object.hasOwn(i, 'who')]), [['Ana', undefined, undefined, false], ['A direct message', undefined, true, false], ['Trip', undefined, true, false], ['Yard', 'Bo', undefined, true]]);
});

test('H-22 AC-1: people who wrote are news and no decision: their card, their lines and the «Waiting» figure are quiet, and each line says that it is a message', () => {
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'g1', 'Bo', '09:01', { toMe: true })]));
  const [card] = assertCards(plugin, [chatCard(h.ctx, { icon: 'chat' })]);
  assert.deepEqual([card.tone, card.headline], ['quiet', '2 conversations wait for you']);
  assert.deepEqual(card.blocks.flatMap((b) => (b.type === 'list' ? b.items : [])).map((i) => [i.tone, i.message]), [['quiet', true], ['quiet', true]]);
  assert.deepEqual(card.blocks.flatMap((b) => (b.type === 'stats' ? b.stats : [])).map((s) => [s.label, s.value, s.tone])[0], ['Waiting', '2', undefined]);
});

test('«Seen» clears up to what the owner was looking at, and lasts through a refresh', async () => {
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'Ana', '09:30')]));
  const id = waitingIn(h.ctx.data!)[0].id;
  await chatActions().seen.run(h.ctx, { card: 'waiting', item: id, at: new Date(at('09:10')) });
  assert.deepEqual(waiting(h.ctx.data!), [['d1', 'direct', '2']], 'what came after it, they have not seen');
  h.ctx.save({ ...chat([msg('1', 'd1', 'Ana', '09:00')]), ...decided(h.ctx) });
  assert.deepEqual(waiting(h.ctx.data!), []);
});

test('«Seen» and «All seen» are taken back to what was seen before them', async () => {
  const two = () => chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'Ana', '09:30'), msg('3', 'g1', 'Bo', '09:40', { toMe: true })]);
  const h = host(two());
  const id = waitingIn(h.ctx.data!).find((w) => w.conversation.id === 'd1')!.id;
  await chatActions().seen.run(h.ctx, { card: 'waiting', item: id, at: new Date(at('09:10')) });
  const all = await chatActions().seen.run(h.ctx, { card: 'waiting', item: null, at: new Date(at('10:00')) });
  assert.deepEqual([waiting(h.ctx.data!), all && all.message], [[], '2 marked as seen']);
  await (all as { undo(c: typeof h.ctx): void }).undo(h.ctx);
  assert.deepEqual(waiting(h.ctx.data!).map(([c, , m]) => [c, m]).sort(), [['d1', '2'], ['g1', '3']]);
  h.ctx.save({ ...two(), ...decided(h.ctx) });
  assert.deepEqual(waiting(h.ctx.data!).map(([c, , m]) => [c, m]).sort(), [['d1', '2'], ['g1', '3']], 'also after the next read');
});

test('a summary is written beside the words, and a new message outdates it', async () => {
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'g1', 'Bo', '09:01', { toMe: true })]), { read: (r) => ({ items: [{ refs: [r.notes[0].ref], gist: 'Wants the plan', ask: 'reply', due: '2026-12-21' }] }) });
  const said = await chatActions().summarise.run(h.ctx, { card: 'waiting', item: null, at: null });
  assert.deepEqual(said, { message: '1 summarised, 1 to go' });
  assert.ok(!h.reads[0].instructions.includes('text 1'), 'other people\'s words stay out of the instructions');
  const items = () => chatCard(h.ctx, { icon: 'chat' }).blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  assert.equal(items()[0].gist, 'Wants the plan (by 2026-12-21)');
  const told = chatTools<object, Chat>('Chat').digest.run([h.ctx], {}) as { facts: unknown; words: Record<string, Record<string, object>> };
  assert.ok(!/reply|2026-12-21/.test(JSON.stringify(told.facts)), 'what a model made of somebody\'s words is no fact');
  assert.ok(Object.values(told.words['test-1']).some((w) => 'due' in w));
  h.ctx.save({ ...chat([msg('1', 'd1', 'Ana', '09:00'), msg('3', 'd1', 'Ana', '09:40')]), ...decided(h.ctx) });
  assert.equal(items()[0].gist, undefined);
  h.ctx.save({ ...chat([msg('1', 'd1', 'Ana', '09:00', { text: 'No, the other one' })]), ...decided(h.ctx) });
  assert.equal(items()[0].gist, undefined, 'nor does it outlive a change of the words it is about');
});

test('«Summarise» goes on with who has no line yet, and costs nothing when all have one', async () => {
  const asked: number[] = [];
  const many = Array.from({ length: 15 }, (_, i) => msg(`m${i}`, 'g1', `P${i}`, `09:${String(i + 10)}`, { toMe: true }));
  const h = host(chat(many), { read: (r) => { asked.push(r.notes.length); return { items: r.notes.map((n) => ({ refs: [n.ref], gist: 'g' })) }; } });
  const press = async () => (await chatActions().summarise.run(h.ctx, { card: 'waiting', item: null, at: null }) as { message: string }).message;
  assert.deepEqual([await press(), await press(), await press(), asked], ['12 summarised, 3 to go', '3 summarised', 'Nothing to summarise', [12, 3]]);
});

test('a line is about all of what somebody wrote: as many people as fit, and nobody\'s newest left out', async () => {
  const given: string[][] = [];
  const h = host(chat([]), { read: (r) => { given.push(r.notes.map((n) => n.text)); return { items: r.notes.map((n) => ({ refs: [n.ref], gist: 'g' })) }; } });
  const press = async (c: Chat) => { h.ctx.save(c); return (await chatActions().summarise.run(h.ctx, { card: 'waiting', item: null, at: null }) as { message: string }).message; };
  const many = (who: string, n: number, words: string) => Array.from({ length: n }, (_, i) => msg(`${who}${i}`, 'g1', who, `09:${String(i).padStart(2, '0')}`, { toMe: true, text: `${i} ${words}` }));
  await press(chat(many('Ana', 15, 'hello')));
  assert.deepEqual([given[0].length, given[0][0]], [15, 'Ana, in «Trip»: 0 hello']);
  const people = Array.from({ length: 12 }, (_, i) => many(`P${i}`, 10, 'x'.repeat(600))).flat();
  assert.equal(await press(chat(people)), '7 summarised, 5 to go');
  assert.ok(given[1].every((t) => t.length > 600) && given[1].length === 70);
  await press(chat(many('Long', 55, 'y'.repeat(1150))));
  assert.ok(given[2].length < 55 && given[2].at(-1)!.includes(': 54 y'));
});

test('more than fit are counted: «All seen» leaves who was only counted, and Lysica hears how many wait and the newest too', async () => {
  const many = Array.from({ length: 60 }, (_, i) => msg(`m${i}`, 'g1', `P${i}`, `09:${String(i).padStart(2, '0')}`, { toMe: true }));
  const h = host(chat(many));
  const { facts, words } = chatTools<object, Chat>('Chat', () => ({ whole: false })).digest.run([h.ctx], {}) as { facts: Record<string, { count: number; whole: boolean; waiting: Array<{ id: string }> }>; words: Record<string, Record<string, { who: string }>> };
  const told = facts['test-1'], who = Object.values(words['test-1']).map((w) => w.who);
  assert.deepEqual([told.count, told.waiting.length, told.whole, who.length, who[0], who.at(-1)], [60, 50, false, 24, 'P0', 'P59']);
  assert.ok(Object.keys(words['test-1']).every((id) => told.waiting.some((w) => w.id === id)));
  // A new one that came since is not in the way of who was there.
  h.ctx.save({ ...chat([...many, msg('late', 'd1', 'Ana', '08:59', { heard: at('10:30') })]), ...decided(h.ctx) });
  await chatActions().seen.run(h.ctx, { card: 'waiting', item: null, at: new Date(at('10:00')) });
  assert.deepEqual(waitingIn(h.ctx.data!).map((w) => w.messages[0].who), ['Ana', ...many.slice(50).map((m) => m.who)]);
  // Read again since the card was drawn, and some answered meanwhile: its fiftieth may be another now, one it never showed.
  const old = host(chat(many.slice(5)));
  const pressed = await chatActions().seen.run(old.ctx, { card: 'waiting', item: null, at: new Date(old.ctx.at!.getTime() - 1000) });
  assert.deepEqual([pressed, waitingIn(old.ctx.data!).length], [{ message: 'It was read again meanwhile: look once more' }, 55]);
});

test('Lysica gets counts as facts and people\'s words apart; one closed account does not cost the others their summary', async () => {
  const open = host(chat([msg('1', 'd1', 'Ana', '09:00')]), { instance: 'a', read: (r) => ({ items: [{ refs: [r.notes[0].ref], gist: 'g' }] }) });
  const closed = host(chat([msg('1', 'd1', 'Ana', '09:00')]), { instance: 'b' });
  closed.ctx.read = () => Promise.reject(new NeedsSetup('kept'));
  const tools = chatTools<object, Chat>('Chat');
  const r = await tools.summarise.run([open.ctx, closed.ctx], {});
  assert.deepEqual((r.facts as { summarised: string[] }).summarised, ['a']);
  assert.ok(!JSON.stringify(r.facts).includes('Ana'));
  assert.deepEqual(Object.keys(r.words!), ['a', 'b']);
  await assert.rejects(async () => tools.summarise.run([closed.ctx], {}), NeedsSetup);
});

test('of an account that cannot be read now the digest never says that it is whole, and says why', () => {
  type Facts = Record<string, { read: boolean; whole: boolean; why?: string; count?: number }>;
  const quiet = chat([msg('1', 'd1', 'me', '09:00')]);
  const of = (o: object, data: Chat = quiet, own?: () => Record<string, unknown>) => {
    const f = (chatTools<object, Chat>('Chat', own).digest.run([host(data, o).ctx], {}) as { facts: Facts }).facts['test-1'];
    return [f.read, f.whole, f.why, f.count];
  };
  assert.deepEqual(of({}), [true, true, undefined, 0]);
  assert.deepEqual(of({}, quiet, () => ({ whole: false })), [true, false, undefined, 0], 'the plugin says that part of it is still to read');
  for (const health of ['auth', 'stale', 'error'] as const) assert.deepEqual(of({ health }, quiet, () => ({ whole: true })), [true, false, health, 0]);
  const never = host(null as never, { health: 'auth' });
  assert.deepEqual((chatTools<object, Chat>('Chat').digest.run([never.ctx], {}) as { facts: Facts }).facts, { 'test-1': { read: false, whole: false, why: 'auth' } });
  for (const tool of Object.values(chatTools('Chat'))) for (const why of ['auth', 'stale', 'error', 'starting']) assert.ok(tool.description.includes(`\`${why}\``));
});

test('in the open of a group each who spoke to them waits apart, by who they are and not by their name', () => {
  const c = chat([msg('1', 'g1', 'Ana', '09:00', { toMe: true, by: 'a' }), msg('2', 'g1', 'Bo', '09:01', { toMe: true, by: 'b' }), msg('3', 'g1', 'Ana', '09:02', { by: 'a', reacted: true })]);
  assert.deepEqual(waiting(c), [['g1', 'mention', '2']], 'a reaction to one of them answers only them');
  const two = chat([msg('1', 'g1', 'Ana', '09:00', { toMe: true, by: 'a' }), msg('2', 'g1', 'Ana', '09:01', { toMe: true, by: 'other' })]);
  assert.equal(new Set(waitingIn(two).map((w) => w.id)).size, 2, 'two people of one name are two');
  assert.deepEqual(waiting(chat([...two.messages, msg('3', 'g1', 'me', '09:05')])), [], 'what the owner says there answers all');
});

test('the card shows what somebody wrote in a row, and never two people\'s words as one', () => {
  const words = (messages: Message[]) => chatCard(host(chat(messages)).ctx, { icon: 'chat' }).blocks.flatMap((b) => (b.type === 'list' ? b.items.map((i) => [i.who, i.detail]) : []));
  assert.deepEqual(words([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'Ana', '09:01')]), [[undefined, 'text 1\ntext 2']]);
  assert.deepEqual(words([msg('1', 'g1', 'Ana', '09:00', { thread: 't', toMe: true }), msg('2', 'g1', 'Bo', '09:01', { thread: 't', toMe: true })]), [['Ana', 'text 1'], ['Bo', 'text 2']], 'nor the last who wrote in a thread for the others');
  const row = Array.from({ length: 9 }, (_, i) => msg(`${i}`, 'd1', 'Ana', `09:0${i}`));
  assert.deepEqual(words(row), [[undefined, 'text 0\n…\ntext 6\ntext 7\ntext 8']], 'of many the first says what they came for');
  const [[, long]] = words([msg('1', 'd1', 'Ana', '09:00', { text: 'x'.repeat(900) }), msg('2', 'd1', 'Ana', '09:01', { text: 'y'.repeat(900) })]);
  assert.equal(long, 'y'.repeat(900), 'the newest, when there is no room for all');
});

test('«Seen» never covers what was not there to see: read late, or come late', async () => {
  const h = host(chat([msg('1', 'd1', 'Ana', '09:00')]));
  await chatActions().seen.run(h.ctx, { card: 'waiting', item: null, at: new Date(at('09:30')) });
  // Written before the card was drawn, read after it.
  h.ctx.save({ ...chat([msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'Ana', '09:20')]), ...decided(h.ctx) });
  assert.deepEqual(waiting(h.ctx.data!), [['d1', 'direct', '2']]);
  // Written before the one that was seen, and handed over long after.
  const late = host(chat([msg('1', 'd1', 'Ana', '09:10', { heard: at('09:11') })]));
  await chatActions().seen.run(late.ctx, { card: 'waiting', item: null, at: new Date(at('09:30')) });
  assert.deepEqual(waiting(late.ctx.data!), []);
  late.ctx.save({ ...chat([msg('0', 'd1', 'Ana', '09:05', { heard: at('09:40') }), msg('1', 'd1', 'Ana', '09:10', { heard: at('09:11') })]), ...decided(late.ctx) });
  assert.deepEqual(waiting(late.ctx.data!), [['d1', 'direct', '0']]);
});

test('of two messages of one moment the later one counts', () => {
  const c = [msg('1', 'd1', 'Ana', '09:00'), msg('2', 'd1', 'me', '09:00')];
  assert.deepEqual(waiting(chat(recent(c, new Date(at('10:00'))))), []);
  assert.deepEqual(waiting(chat(recent(c.toReversed(), new Date(at('10:00'))))), [['d1', 'direct', '1']]);
});
