// From the library's events to news: what is said once a second at most, in what order, and what is never asked or said.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { News } from '../wire.ts';
import { Ear, mutedUntil } from './ear.ts';
import { Outbox } from './outbox.ts';
import { FakeClock, group, OWNER, phone, START } from './device.testkit.ts';
import type { Raw } from './read.ts';

const ANA = phone('15550100001'), ANA_LID = '80000000000001@lid', TEAM = group('120363000000000001');
interface Made { ear: Ear; out: Outbox; clock: FakeClock; news: News[]; at: number[]; asked: string[] }
function made(subject: (g: string) => Promise<string | null> = async () => null): Made {
  const clock = new FakeClock(), news: News[] = [], at: number[] = [], asked: string[] = [];
  const out = new Outbox(clock, (n) => { news.push(n); at.push(clock.time - START); });
  return { ear: new Ear(out, { clock, me: () => OWNER, open: (m) => m, subject: (g) => { asked.push(g); return subject(g); } }), out, clock, news, at, asked };
}
const raw = (id: string, text: string, key: Partial<Raw['key']> = {}, more: Partial<Raw> = {}): Raw =>
  ({ key: { remoteJid: ANA, id, ...key }, message: { conversation: text }, messageTimestamp: START / 1000 - 30, ...more });
const named = (id: string, chat = TEAM): Raw => ({
  ...raw(id, '', { remoteJid: chat, participant: ANA_LID }), message: { extendedTextMessage: { text: 'you?', contextInfo: { mentionedJid: [OWNER.lid!] } } },
});

test('the first news goes at once, the rest once a second, in parts', async () => {
  const { ear, clock, news, at } = made();
  ear.messages([raw('1', 'hi')]);
  await clock.pass(30);
  ear.messages([raw('2', 'there')]);
  ear.messages([raw('2', 'there?')]);
  await clock.pass(3000);
  assert.deepEqual(news.map((n) => n.messages.map((m) => m.text)), [['hi'], ['there?']], 'each message once, as it last was');
  assert.deepEqual(at, [25, 1025]);
  ear.messages(Array.from({ length: 450 }, (_, i) => raw(`b${i}`, 'x')));
  ear.reactions([{ key: { remoteJid: ANA, id: 'b449' }, reaction: { key: { fromMe: true }, text: 'x' } }]);
  await clock.pass(5000);
  assert.deepEqual(news.slice(2).map((n) => [n.messages.length, n.reactions.length]), [[200, 0], [200, 0], [50, 1]], 'a reaction never before its message');
});

test('with nothing new it speaks up every half hour, so that what is too old is forgotten', async () => {
  const { clock, news, out } = made();
  await clock.pass(61 * 60_000);
  assert.equal(news.length, 2);
  out.close();
  await clock.pass(61 * 60_000);
  assert.equal(news.length, 2);
});

test('«all in» comes with the last part, never before it', async () => {
  const { ear, out, clock, news } = made();
  ear.messages(Array.from({ length: 300 }, (_, i) => raw(`b${i}`, 'x')));
  out.allIn();
  await clock.pass(3000);
  assert.deepEqual(news.map((n) => [n.messages.length, n.whole]), [[200, undefined], [100, true]]);
});

test('names, and the two ids of one person, wherever WhatsApp says them', async () => {
  const { ear, clock, news } = made();
  ear.history({ contacts: [{ id: TEAM, name: 'Team' }, { id: phone('15550100004'), name: 'Mum' }], messages: [], lidPnMappings: [] });
  ear.messages([raw('1', 'hi', { remoteJid: ANA_LID, remoteJidAlt: ANA }, { pushName: 'Ana' }),
    raw('2', 'hello', { remoteJid: ANA_LID, remoteJidAlt: OWNER.id, fromMe: true }, { pushName: 'Me' })]);
  ear.people([{ id: ANA, lid: ANA_LID, name: 'Ana from school' }, { id: 'status@broadcast', name: 'x' },
    { id: phone('15550100005'), name: 'Dad', username: 'Dad' }]);
  ear.chats([{ id: '80000000000003@lid', pnJid: phone('15550100003') }, { id: TEAM, name: 'Team', archived: false, muteEndTime: -1 }]);
  await clock.pass(2000);
  const [n] = news;
  assert.deepEqual(n.same, [{ lid: ANA_LID, phone: ANA }, { lid: '80000000000003@lid', phone: phone('15550100003') }],
    'and never the owner for somebody they wrote to');
  assert.deepEqual(n.people, [{ id: ANA_LID, own: 'Ana' }, { id: ANA, saved: 'Ana from school' }],
    'and a name somebody may have chosen is never called the owner\'s');
  assert.deepEqual(n.chats, [{ id: TEAM, name: 'Team', archived: false, mutedUntil: 8.64e15 }]);
});

test('what somebody sends to a list of people waits in the direct chat with them, and what the owner sends to one answers nobody', async () => {
  const { ear, clock, news } = made();
  const list = '1718000000@broadcast';
  ear.messages([raw('1', 'Class moved to six', { remoteJid: list, participant: ANA_LID, participantAlt: ANA }, { pushName: 'Ana' }),
    raw('2', 'Party on Friday', { remoteJid: list, participant: OWNER.id, fromMe: true }), raw('3', 'a status', { remoteJid: 'status@broadcast', participant: ANA_LID })]);
  ear.updates([{ key: { remoteJid: list, participant: ANA_LID, id: '1' }, update: { message: { conversation: 'Class moved to seven' } } }]);
  await clock.pass(2000);
  assert.deepEqual(news[0].messages.map((m) => [m.chat, m.text, m.mine]), [[ANA_LID, 'Class moved to six', false]]);
  assert.deepEqual(news[0].changes, [{ chat: ANA_LID, id: '1', by: ANA_LID, text: 'Class moved to seven' }]);
  assert.deepEqual(news[0].same, [{ lid: ANA_LID, phone: ANA }]);
});

test('what others say among themselves in a group leaves nothing behind, not even who they are', async () => {
  const { ear, clock, news } = made();
  ear.messages([raw('1', 'chatter', { remoteJid: TEAM, participant: ANA_LID, participantAlt: ANA }, { pushName: 'Ana' })]);
  await clock.pass(2000);
  assert.deepEqual(news, []);
});

test('two messages with one id, by two people, are two messages', async () => {
  const { ear, clock, news } = made();
  ear.messages([named('1'), { ...named('1'), key: { remoteJid: TEAM, id: '1', participant: '80000000000002@lid' } },
    raw('2', 'x'), raw('2', 'mine', { fromMe: true })]);
  await clock.pass(100);
  assert.deepEqual(news[0].messages.map((m) => m.by ?? m.mine), [ANA_LID, '80000000000002@lid', false, true]);
});

test('edits, messages taken back, chats emptied and the owner\'s reactions', async () => {
  const { ear, clock, news } = made();
  ear.messages([raw('1', 'one')]);
  ear.updates([
    { key: { remoteJid: ANA, id: '1' }, update: { message: { conversation: 'uno' } } },
    { key: { remoteJid: ANA, id: '2' }, update: { message: null, messageStubType: 1 } },
    { key: { remoteJid: ANA, id: '3', fromMe: true }, update: { message: null, messageStubType: 1 } },
    { key: { remoteJid: ANA, id: '4' }, update: {} },
  ]);
  ear.deleted({ keys: [{ remoteJid: ANA, id: '5' }] });
  ear.reactions([{ key: { remoteJid: ANA, id: '6' }, reaction: { key: { fromMe: false }, text: 'x' } },
    { key: { remoteJid: ANA, id: '7' }, reaction: { key: { fromMe: true }, text: '' } }]);
  await clock.pass(100);
  assert.deepEqual(news[0].changes, [
    { chat: ANA, id: '1', by: ANA, text: 'uno' }, { chat: ANA, id: '2', by: ANA, text: null }, { chat: ANA, id: '3', by: null, text: null },
    { chat: ANA, id: '5', by: null, text: null },
  ]);
  assert.deepEqual(news[0].reactions, [{ chat: ANA, id: '7', on: false }]);
  ear.messages([raw('8', 'before')]);
  ear.deleted({ jid: ANA });
  ear.messages([raw('9', 'after')]);
  await clock.pass(2000);
  assert.deepEqual([news[1].cleared, news[1].messages.map((m) => m.id)], [[ANA], ['9']], 'what came after the chat was emptied stays');
});

test('a group\'s message that names the owner only since it was edited is handed over whole, as of the edit', async () => {
  const { ear, clock, news, asked } = made();
  const key = { remoteJid: TEAM, participant: ANA_LID, participantAlt: ANA, id: '1' };
  ear.messages([raw('1', 'who can open the hall?', key)]);
  const edit = (message: object) => ear.updates([{ key, update: { message, messageTimestamp: START / 1000 - 5 } }]);
  edit({ conversation: 'who can open the big hall?' });
  await clock.pass(100);
  assert.deepEqual([news[0].messages, news[0].changes], [[], [{ chat: TEAM, id: '1', by: ANA_LID, text: 'who can open the big hall?' }]]);
  edit({ extendedTextMessage: { text: '@90000000000000 can you open the hall?', contextInfo: { mentionedJid: [OWNER.lid!] } } });
  await clock.pass(2000);
  const [{ now, ...change }] = news[1].changes;
  assert.equal(change.text, '@90000000000000 can you open the hall?');
  assert.deepEqual(now, { chat: TEAM, id: '1', by: ANA_LID, at: START - 5000, mine: false, toMe: true, names: [OWNER.lid], text: change.text });
  assert.deepEqual([news[1].same, asked], [[{ lid: ANA_LID, phone: ANA }], [TEAM]]);
});

test('a group\'s name is asked for only when the owner was named there and no event gave it: once, and so many an hour', async () => {
  const { ear, clock, news, asked } = made(async (g) => (g === TEAM ? 'Team' : null));
  ear.messages([raw('0', 'chatter', { remoteJid: TEAM, participant: ANA_LID })]);
  await clock.pass(2000);
  assert.deepEqual(asked, []);
  ear.messages([named('1'), named('2')]);
  ear.groups([{ id: group('120363000000000002'), subject: 'Known' }]);
  ear.messages([named('3', group('120363000000000002'))]);
  await clock.pass(2000);
  assert.deepEqual(asked, [TEAM]);
  assert.ok(news.some((n) => n.chats.some((c) => c.id === TEAM && c.name === 'Team')));
  ear.messages(Array.from({ length: 60 }, (_, i) => named(`n${i}`, group(`1203630000001${i}`))));
  await clock.pass(5000);
  assert.equal(asked.length, 30);
});

test('a week is kept, and silence is read in seconds, milliseconds or for ever', async () => {
  const { ear, clock, news } = made();
  ear.messages([raw('old', 'x', {}, { messageTimestamp: START / 1000 - 8 * 86_400 }), raw('new', 'x')]);
  await clock.pass(100);
  assert.deepEqual(news[0].messages.map((m) => m.id), ['new']);
  assert.deepEqual([mutedUntil(null), mutedUntil(0), mutedUntil(-1), mutedUntil(START / 1000), mutedUntil(START)], [null, null, 8.64e15, START, START]);
});
