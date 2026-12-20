// Reading one message: whose words they are, what stands for what is not text, whom it is for, and what is nobody's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bare, pair } from './ids.ts';
import { group, OWNER, phone, START } from './device.testkit.ts';
import { read, STUB, type Raw } from './read.ts';

const ANA = phone('15550100001'), BEN = '80000000000002@lid', TEAM = group('120363000000000001');
const seconds = START / 1000 - 60;
const raw = (message: object | null, key: Raw['key'] = { remoteJid: ANA, id: 'M1' }, more: Partial<Raw> = {}): Raw =>
  ({ key, message, messageTimestamp: seconds, ...more });
const said = (r: Raw) => read(r, r.message, OWNER, START);
const inGroup = (message: object | null, key: Raw['key'] = {}) => said(raw(message, { remoteJid: TEAM, id: 'G1', participant: BEN, ...key }));

test('an id is the person, whatever the device or the server it is written with', () => {
  assert.equal(bare(`15550100001:12@${'s.whatsapp.net'}`), ANA);
  assert.equal(bare(`15550100001_1:3@${'c.us'}`), ANA);
  assert.equal(bare(['80000000000002:7', 'hosted.lid'].join('@')), BEN);
  assert.equal(bare(TEAM), TEAM);
  for (const nobody of ['status@broadcast', '1203630001@newsletter', '13135550002@bot', '1234@broadcast', phone('0'), '', 'no-server', null, undefined]) {
    assert.equal(bare(nobody), null, String(nobody));
  }
});

test('two ids are one person only when one is of each kind, and the owner is never taken for another', () => {
  assert.deepEqual(pair(BEN, phone('15550100002'), OWNER), { lid: BEN, phone: phone('15550100002') });
  assert.deepEqual(pair(phone('15550100002'), BEN, OWNER), { lid: BEN, phone: phone('15550100002') });
  assert.equal(pair(BEN, OWNER.id, OWNER), null, 'a message the owner sent carries the owner\'s number beside the other\'s id');
  assert.equal(pair(BEN, BEN, OWNER), null);
  assert.equal(pair(ANA, undefined, OWNER), null);
});

test('text, a caption, or a word for what is neither', () => {
  for (const [message, text] of [
    [{ conversation: ' Can you call me? ' }, 'Can you call me?'],
    [{ extendedTextMessage: { text: 'Look at this' } }, 'Look at this'],
    [{ imageMessage: { caption: 'The kitchen' } }, 'The kitchen'],
    [{ imageMessage: {} }, 'A photo'],
    [{ audioMessage: { ptt: true } }, 'A voice message'],
    [{ audioMessage: {} }, 'A recording'],
    [{ documentMessage: { fileName: 'quote.pdf' } }, 'A document: quote.pdf'],
    [{ pollCreationMessageV3: { name: 'Friday or Saturday?' } }, 'A poll: Friday or Saturday?'],
    [{ stickerMessage: {}, messageContextInfo: {} }, 'A sticker'],
    [{ somethingOfNextYear: {} }, 'A message only your phone can show'],
  ] as Array<[object, string]>) assert.equal(said(raw(message))?.text, text);
  assert.equal(said(raw({ conversation: '\u{1F600}'.repeat(900) }))!.text.isWellFormed(), true, 'cut between characters');
  assert.ok(said(raw({ conversation: 'x'.repeat(5000) }))!.text.length <= 600);
});

test('what nobody said is nothing', () => {
  for (const message of [
    { protocolMessage: {} }, { reactionMessage: { text: 'x' } }, { senderKeyDistributionMessage: {} }, { pollUpdateMessage: {} },
    { secretEncryptedMessage: {} }, { conversation: '' }, {}, null,
  ]) assert.equal(said(raw(message)), null, JSON.stringify(message));
  for (const remoteJid of ['status@broadcast', '1203630001@newsletter', phone('0')]) {
    assert.equal(said(raw({ conversation: 'news' }, { remoteJid, id: 'S' })), null);
  }
  assert.equal(said(raw({ conversation: 'no time' }, undefined, { messageTimestamp: null })), null);
});

test('a message that could not be opened, and a call nobody took, still say that somebody waits', () => {
  assert.equal(said(raw(null, undefined, { messageStubType: STUB.unreadable }))?.text, 'A message only your phone can show');
  assert.equal(said(raw(null, undefined, { messageStubType: STUB.missedCall }))?.text, 'Called, and nobody answered');
  assert.equal(said(raw(null, { remoteJid: ANA, id: 'V', isViewOnce: true }))?.text, 'A photo or video to see once', 'only the phone is given it');
  assert.equal(said(raw(null, undefined, { messageStubType: 20 })), null, 'somebody joined, left, changed a number');
});

test('in a group only what names the owner, answers them or is theirs is kept', () => {
  assert.equal(inGroup({ conversation: 'lunch?' }), null);
  assert.equal(inGroup({ extendedTextMessage: { text: 'hi all', contextInfo: { nonJidMentions: 1 } } }), null, 'everybody is nobody');
  const named = inGroup({ extendedTextMessage: { text: '@90000000000000 can you?', contextInfo: { mentionedJid: [OWNER.lid] } } });
  assert.deepEqual([named?.toMe, named?.by, named?.names], [true, BEN, [OWNER.lid]]);
  const byNumber = inGroup({ extendedTextMessage: { text: '@15550100000 can you?', contextInfo: { mentionedJid: [`15550100000:0@${'s.whatsapp.net'}`] } } });
  assert.equal(byNumber?.toMe, true, 'by phone number as well');
  assert.equal(inGroup({ imageMessage: { contextInfo: { stanzaId: 'OLD', participant: OWNER.lid } } })?.toMe, true, 'an answer to the owner');
  assert.equal(inGroup({ extendedTextMessage: { text: 'yes', contextInfo: { stanzaId: 'OLD', participant: ANA } } }), null, 'an answer to somebody else');
  assert.deepEqual(inGroup({ conversation: 'on my way' }, { fromMe: true, participant: OWNER.id }),
    { chat: TEAM, id: 'G1', at: seconds * 1000, mine: true, text: 'on my way' });
});

test('the owner is named, however many others are', () => {
  const crowd = Array.from({ length: 60 }, (_, i) => `8100000000${1000 + i}@lid`);
  const m = inGroup({ extendedTextMessage: { text: 'all of you', contextInfo: { mentionedJid: [...crowd, OWNER.lid] } } });
  assert.deepEqual([m?.toMe, m?.names?.length, m?.names?.[0]], [true, 40, OWNER.lid]);
});

test('the owner\'s reaction in the phone\'s history, and a clock ahead of this one', () => {
  const reacted = said(raw({ conversation: 'ok?' }, undefined,
    { reactions: [{ key: { fromMe: true }, text: '\u{1F44D}' }], messageTimestamp: { toNumber: () => START / 1000 + 900 } }));
  assert.equal(reacted?.reacted, true);
  assert.equal(reacted?.at, START, 'never later than now');
  assert.equal(said(raw({ conversation: 'ok?' }, undefined,
    { reactions: [{ key: { fromMe: true }, text: '' }, { key: { fromMe: false }, text: 'x' }] }))?.reacted, undefined);
});
