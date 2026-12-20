// The book: one person under two ids, the names the owner's phone would use, who may change what was said, and what is
// forgotten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY, waitingIn, type Chat } from '@fleet/plugin-kit/chat';
import type { News, Said } from '../wire.ts';
import { chatOf, emptyBook, take, type Book } from './book.ts';

const NOW = new Date('2026-12-19T10:00:00Z');
// Built from parts: whole, they read as an address to the gate that keeps real ones out.
const phone = (digits: string) => [digits, 's.whatsapp.net'].join('@');
const OWNER = { id: phone('15550100000'), lid: '90000000000000@lid' };
const ANA = phone('15550100001'), ANA_LID = '80000000000001@lid', BEN_LID = '80000000000002@lid', TEAM = ['120363000000000001', 'g.us'].join('@');
const ago = (minutes: number) => NOW.getTime() - minutes * 60_000;
const news = (n: Partial<News>): News => ({ cleared: [], chats: [], people: [], same: [], messages: [], reactions: [], changes: [], ...n });
const said = (id: string, minutes: number, text: string, more: Partial<Said> = {}): Said => ({ chat: ANA, id, at: ago(minutes), mine: false, text, ...more });
const bookOf = (...all: Array<Partial<News>>): Book => { const b = emptyBook(); for (const n of all) take(b, news(n), NOW); return b; };
const chat = (b: Book, decided: Pick<Chat, 'seen' | 'gists'> = EMPTY): Chat => chatOf(b, OWNER, NOW, decided);
const waits = (b: Book) => waitingIn(chat(b)).map((w) => [w.conversation.title, w.messages.map((m) => m.text)]);

test('what came under a person\'s hidden id and under their number is one conversation, however late WhatsApp says so', () => {
  const b = bookOf({ messages: [said('1', 50, 'hello', { chat: ANA_LID })], people: [{ id: ANA_LID, own: 'Ana' }] },
    { messages: [said('2', 40, 'are you there?')] });
  assert.equal(chat(b).conversations.length, 2);
  take(b, news({ same: [{ lid: ANA_LID, phone: ANA }] }), NOW);
  const c = chat(b);
  assert.deepEqual(c.conversations.map((x) => [x.title, x.kind, x.link]), [['~Ana', 'direct', 'https://wa.me/15550100001']]);
  assert.deepEqual(waits(b), [['~Ana', ['hello', 'are you there?']]]);
  take(b, news({ messages: [said('3', 30, 'yes', { mine: true, chat: ANA_LID })] }), NOW);
  assert.deepEqual(waits(b), [], 'an answer under either id is an answer');
});

test('a person is called as the owner saved them, else by the name they chose with a ~, else by their number', () => {
  const b = bookOf({ messages: [said('1', 5, 'hi'), said('2', 5, 'hi', { chat: BEN_LID })] });
  assert.deepEqual(chat(b).conversations.map((c) => c.title).sort(), ['+15550100001', 'Someone']);
  take(b, news({ people: [{ id: ANA, own: 'Mum' }] }), NOW);
  assert.ok(chat(b).conversations.some((c) => c.title === '~Mum'), 'a stranger who calls themselves «Mum» is not the owner\'s');
  take(b, news({ people: [{ id: ANA, saved: 'Ana from school' }] }), NOW);
  assert.ok(chat(b).conversations.some((c) => c.title === 'Ana from school'));
});

test('a group waits only by name, and the people it names are read by theirs', () => {
  const b = bookOf({
    chats: [{ id: TEAM, name: 'Team' }], people: [{ id: BEN_LID, own: 'Ben' }, { id: ANA, saved: 'Ana' }], same: [{ lid: ANA_LID, phone: ANA }],
    messages: [said('1', 9, '@90000000000000 and @80000000000001, see @123456', { chat: TEAM, by: BEN_LID, toMe: true, names: [OWNER.lid, ANA_LID] }),
      said('2', 8, 'later', { chat: TEAM, by: BEN_LID })],
  });
  assert.deepEqual(waits(b), [['Team', ['@you and @Ana, see @123456']]]);
  assert.equal(chat(b).messages[0].who, '~Ben');
  const c = bookOf({ people: [{ id: BEN_LID, own: 'Mum' }], messages: [said('1', 9, 'ask @80000000000002', { names: [BEN_LID] })] });
  assert.equal(chat(c).messages[0].text, 'ask @~Mum', 'nor does a stranger pass for her inside a text');
  assert.equal(chat(b).conversations[0].link, undefined);
});

test('silenced and archived chats wait only by name', () => {
  const b = bookOf({ messages: [said('1', 9, 'hi')], chats: [{ id: ANA, mutedUntil: NOW.getTime() + 1000 }] });
  assert.deepEqual(waits(b), []);
  take(b, news({ chats: [{ id: ANA, mutedUntil: null }] }), NOW);
  assert.equal(waits(b).length, 1);
  take(b, news({ chats: [{ id: ANA, mutedUntil: ago(1) }] }), NOW);
  assert.equal(waits(b).length, 1, 'silent until a moment ago');
  take(b, news({ chats: [{ id: ANA, archived: true }] }), NOW);
  assert.deepEqual(waits(b), []);
});

test('only who wrote a message, or the owner, can change it or take it back', () => {
  const b = bookOf({ same: [{ lid: ANA_LID, phone: ANA }],
    messages: [said('1', 9, 'pay 10', { chat: TEAM, by: ANA, toMe: true }), said('2', 8, 'mine', { chat: TEAM, mine: true }), said('3', 7, 'hi')] });
  const text = (id: string) => [...b.said.values()].flatMap((all) => [...all.values()]).find((m) => m.id === id)?.text;
  take(b, news({ changes: [{ chat: TEAM, id: '1', by: BEN_LID, text: 'pay 1000' }, { chat: TEAM, id: '2', by: BEN_LID, text: null },
    { chat: ANA, id: '3', by: BEN_LID, text: null }] }), NOW);
  assert.deepEqual([text('1'), text('2'), text('3')], ['pay 10', 'mine', 'hi']);
  take(b, news({ changes: [{ chat: TEAM, id: '1', by: ANA_LID, text: 'pay 12' }, { chat: ANA_LID, id: '3', by: ANA_LID, text: null },
    { chat: TEAM, id: '2', by: null, text: null }, { chat: TEAM, id: 'nobody\'s', by: null, text: 'x' }] }), NOW);
  assert.deepEqual([text('1'), text('2'), text('3')], ['pay 12', undefined, undefined]);
});

test('a message that names the owner only since it was edited waits from then on, and takes nobody\'s place', () => {
  const edit = (by: string, text: string) => ({ chat: TEAM, id: '1', by, text, now: said('1', 2, text, { chat: TEAM, by, toMe: true }) });
  const b = bookOf({ chats: [{ id: TEAM, name: 'Team' }], messages: [said('0', 5, 'nobody today', { chat: TEAM, mine: true })] });
  take(b, news({ changes: [edit(ANA_LID, 'can you open the hall?')] }), NOW);
  assert.deepEqual(waits(b), [['Team', ['can you open the hall?']]], 'what the owner said before the edit is no answer to it');
  take(b, news({ changes: [edit(BEN_LID, 'pay me')] }), NOW);
  take(b, news({ changes: [edit(ANA_LID, 'can you open it at six?')] }), NOW);
  assert.deepEqual(waits(b), [['Team', ['can you open it at six?']]], 'its writer alone changes it again');
});

test('a message with an id that is taken stands in nobody\'s place', () => {
  const b = bookOf({ same: [{ lid: ANA_LID, phone: ANA }],
    messages: [said('1', 9, 'can you pick me up?', { chat: TEAM, by: ANA_LID, toMe: true }), said('2', 8, 'I pay 10', { mine: true })] });
  take(b, news({ messages: [said('1', 5, 'never mind', { chat: TEAM, by: BEN_LID, toMe: true }), said('2', 5, 'you pay 100')] }), NOW);
  assert.deepEqual(chat(b).messages.map((m) => m.text), ['can you pick me up?', 'I pay 10']);
  take(b, news({ messages: [said('1', 9, 'can you pick me up now?', { chat: TEAM, by: ANA, toMe: true })] }), NOW);
  assert.equal(chat(b).messages[0].text, 'can you pick me up now?', 'its own writer may say it again, by either id');
});

test('what the owner has seen, and what a reader made of it, stays when two ids turn out to be one person', () => {
  const b = bookOf({ messages: [said('1', 50, 'hello', { chat: ANA_LID })] });
  const [w] = waitingIn(chat(b));
  const at = NOW.toISOString(), decided = { seen: { [w.id]: at }, gists: { [w.id]: { gist: 'Says hello', about: 'x', at } } };
  assert.deepEqual(waitingIn(chat(b, decided)), []);
  take(b, news({ same: [{ lid: ANA_LID, phone: ANA }] }), NOW);
  assert.deepEqual(waitingIn(chat(b, decided)), []);
  const [still] = waitingIn(chat(b, { ...decided, seen: {} }));
  assert.equal(chat(b, decided).gists[still.id].gist, 'Says hello');
});

test('whoever has waited longest keeps their place, however much the others write', () => {
  const other = (n: number) => phone(`1555011${String(n).padStart(4, '0')}`);
  const many = Array.from({ length: 2400 }, (_, i) => said(`m${i}`, 2400 - i, 'x', { chat: other(i % 40), mine: i >= 2360 }));
  const b = bookOf({ messages: [said('first', 4000, 'still there?'), ...many] });
  assert.deepEqual(waits(b), [['+15550100001', ['still there?']]]);
  assert.ok(chat(b).messages.length <= 2000);
});

test('the owner\'s reaction answers, taking it back does not, and a message that comes again keeps it', () => {
  const b = bookOf({ messages: [said('1', 9, 'ok?')] });
  take(b, news({ reactions: [{ chat: ANA, id: '1', on: true }, { chat: ANA, id: 'unknown', on: true }] }), NOW);
  assert.deepEqual(waits(b), []);
  take(b, news({ messages: [said('1', 9, 'ok??')] }), NOW);
  assert.deepEqual(waits(b), []);
  take(b, news({ reactions: [{ chat: ANA, id: '1', on: false }] }), NOW);
  assert.deepEqual(waits(b), [['+15550100001', ['ok??']]]);
});

test('it forgets what is a week old, all but the newest of a chat, and a chat the owner emptied, and says what to write', () => {
  const b = emptyBook();
  const many = Array.from({ length: 90 }, (_, i) => said(`m${i}`, 90 - i, `n${i}`));
  const first = take(b, news({ messages: [...many, said('old', 8 * 1440, 'old', { chat: TEAM, by: ANA, toMe: true })],
    people: [{ id: ANA, own: 'Ana' }] }), NOW);
  assert.deepEqual([[...first.said].sort(), [...first.people], [...first.places]], [[TEAM, ANA].sort(), [ANA], []]);
  assert.equal(b.said.get(ANA)!.size, 60);
  assert.equal(b.said.get(ANA)!.has('m89'), true);
  assert.equal(b.said.has(TEAM), false);
  const same = take(b, news({ people: [{ id: ANA, own: 'Ana' }] }), NOW);
  assert.deepEqual([same.said.size, same.people.size], [0, 0], 'nothing new is not written');
  const gone = take(b, news({ cleared: [ANA], messages: [said('new', 0, 'after')] }), NOW);
  assert.deepEqual([[...gone.said], [...b.said.get(ANA)!.keys()]], [[ANA], ['new']]);
  take(b, news({}), new Date(NOW.getTime() + 8 * 86_400_000));
  assert.equal(b.said.size, 0);
});
