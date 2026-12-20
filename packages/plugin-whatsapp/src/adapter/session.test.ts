// The life of a linked device against one without the library: codes until a phone takes it, keys kept only then, coming
// back by itself, and every way to stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { FromDevice, ToDevice } from '../wire.ts';
import { Session, type Device } from './session.ts';
import { FakeClock, fakeDevices, group, newsIn, OWNER, phone, settle, START, type FakeDevice } from './device.testkit.ts';

const ANA = phone('15550100001');
const HI = { key: { remoteJid: ANA, id: '1' }, message: { conversation: 'hi' }, messageTimestamp: START / 1000 };
interface Made { session: Session; said: FromDevice[]; clock: FakeClock; opened: FakeDevice[]; kinds(): string[]; keep: boolean }
function made(order: object = {}, over: Partial<Omit<Device, 'me'>> = {}): Made {
  const said: FromDevice[] = [], clock = new FakeClock(), { opened, open } = fakeDevices(over);
  const m: Made = { said, clock, opened, keep: true, kinds: () => said.map((x) => x.say), session: null as never };
  m.session = new Session({
    device: open, clock, chance: () => 0.5, codec: { pack: (v) => JSON.stringify(v), unpack: (_, t) => JSON.parse(t) as unknown },
    say: (x) => { said.push(x); if (x.say === 'keep') queueMicrotask(() => m.session.told({ tell: m.keep ? 'kept' : 'failed', n: x.n })); },
  });
  m.session.told({ tell: 'open', creds: null, order: 'read', how: 'qr', whole: Boolean((order as { creds?: string }).creds), ...order } as ToDevice);
  return m;
}
const identity = (text: string, name?: string) => ({ name, text: () => text });

test('a code to scan, renewed, then linked: its keys are kept from then on, and the phone\'s history makes it whole', async () => {
  const { said, clock, opened, kinds } = made();
  const [d] = opened;
  d.on.creds(identity('nobody yet'));
  d.on.qr('one');
  await clock.pass(60_000);
  d.on.qr('two');
  assert.deepEqual(said, [{ say: 'qr', text: 'one', until: START + 60_000 }, { say: 'qr', text: 'two', until: START + 80_000 }]);
  d.who = OWNER;
  d.on.creds(identity('mine'));
  await settle();
  assert.deepEqual(said[2], { say: 'keep', n: 1, keys: [], creds: 'mine' });
  assert.equal(d.on.ended(515), 0, 'WhatsApp asks to start again, and it does at once');
  d.on.opened(undefined);
  assert.deepEqual(kinds(), ['qr', 'qr', 'keep', 'linked'], 'and nobody is told it was lost');
  d.on.caughtUp(false);
  await clock.pass(2000);
  assert.equal(newsIn(said).some((n) => n.whole), false, 'not whole before the phone has sent the past');
  d.on.history({ contacts: [], messages: [HI] });
  d.on.caughtUp(true);
  await clock.pass(2000);
  assert.deepEqual(newsIn(said).map((n) => [n.messages.length, n.whole]).at(-1), [1, true]);
});

test('a code to type is asked for once, and stays while the owner types it', async () => {
  const asked: string[] = [];
  const { said, opened } = made({ how: 'code', phone: '15550100000' }, { code: async (p) => { asked.push(p); return 'ABCD1234'; } });
  opened[0].on.qr('one');
  opened[0].on.qr('two');
  await settle();
  assert.deepEqual([asked, said], [['15550100000'], [{ say: 'code', code: 'ABCD1234', until: START + 160_000 }]]);
});

test('a number WhatsApp gives no code for stops; a connection that broke meanwhile does not', async () => {
  for (const [status, why] of [[400, 'refused'], [429, 'refused'], [428, null], [undefined, null]] as const) {
    const { said, opened } = made({ how: 'code', phone: '15550100000' }, { code: async () => { throw Object.assign(new Error('no'), { status }); } });
    opened[0].on.qr('one');
    await settle();
    assert.deepEqual(said, why ? [{ say: 'ended', why }] : [], String(status));
  }
});

test('a code nobody takes: new keys each round, and after three the owner is asked', async () => {
  const { said, clock, opened } = made();
  for (let round = 0; round < 3; round++) {
    opened[round].on.qr(`r${round}`);
    assert.equal(opened[round].on.ended(408), false);
    await clock.pass(10);
  }
  assert.equal(opened.length, 3);
  assert.deepEqual(opened.map((d) => d.creds), [null, null, null]);
  assert.deepEqual(said.at(-1), { say: 'ended', why: 'unscanned' });
  assert.ok(opened.every((d) => d.did.includes('end')));
  opened[0].on.qr('late');
  assert.equal(said.length, 4, 'a device that was given up is not listened to');
});

test('linked before: lost and back by itself, whole again at the latest after a minute', async () => {
  const { said, clock, opened, kinds } = made({ creds: 'mine' });
  const [d] = opened;
  assert.equal(d.creds, 'mine');
  d.on.opened('Robin');
  await clock.pass(61_000);
  assert.equal(newsIn(said).at(-1)?.whole, true);
  assert.equal(d.on.ended(408), 2000);
  assert.equal(d.on.ended(408), 4000);
  d.on.opened('Robin');
  assert.equal(d.on.ended(408), 8000, 'a connection of a moment does not count as a good one');
  d.on.opened('Robin');
  d.on.caughtUp(false);
  await clock.pass(61_000);
  assert.equal(d.on.ended(undefined), 2000);
  assert.deepEqual(kinds().filter((k) => k !== 'news'), ['linked', 'lost', 'lost', 'lost', 'lost']);
  assert.equal(opened.length, 1);
});

test('the phone unlinked it, another process took its place, WhatsApp limited the number: each stops with its reason', () => {
  for (const [status, why] of [[401, 'logged-out'], [440, 'replaced'], [402, 'limited'], [405, 'outdated']] as const) {
    const { said, opened } = made({ creds: 'mine' });
    opened[0].on.opened('Robin');
    assert.equal(opened[0].on.ended(status), false);
    assert.deepEqual(said.at(-1), { say: 'ended', why });
    assert.equal(opened[0].did.at(-1), 'end');
  }
});

test('what was heard goes out before it stops', () => {
  const { opened, kinds } = made({ creds: 'mine' });
  opened[0].on.opened('Robin');
  opened[0].on.messages([HI]);
  opened[0].on.ended(440);
  assert.deepEqual(kinds(), ['linked', 'news', 'ended']);
});

test('learning the owner\'s name on line opens the connection again, once: only then does WhatsApp hear that nobody looks here', async () => {
  const { clock, opened } = made({ creds: 'mine' });
  const [d] = opened;
  d.on.opened(undefined);
  d.on.creds(identity('mine, named', 'Robin'));
  d.on.creds(identity('mine, named', 'Robin'));
  await clock.pass(31_000);
  assert.deepEqual(d.did, ['connect', 'renew']);
  d.on.opened('Robin');
  d.on.creds(identity('mine, again', 'Robin'));
  await clock.pass(120_000);
  assert.deepEqual(d.did, ['connect', 'renew']);
});

test('an identity the hub cannot keep stops it: after a restart it would be a stranger', async () => {
  const m = made({ creds: 'mine' });
  m.keep = false;
  m.opened[0].on.creds(identity('changed'));
  await settle();
  assert.deepEqual(m.said.at(-1), { say: 'ended', why: 'unkept' });
  const same = made({ creds: 'mine' });
  same.opened[0].on.creds(identity('mine'));
  await settle();
  assert.deepEqual(same.said.map((m) => m.say), ['linked'], 'the same again is not written again');
});

test('what came while this computer was off is read before the connection calls itself open: whom it names is known already', async () => {
  const { said, clock, opened } = made({ creds: 'mine' });
  const [d] = opened, TEAM = group('120363000000000001'), BEN = '80000000000002@lid';
  d.on.messages([{ key: { remoteJid: TEAM, id: '1', participant: BEN }, messageTimestamp: START / 1000,
    message: { extendedTextMessage: { text: 'can you come?', contextInfo: { mentionedJid: [OWNER.lid] } } } }]);
  d.on.opened('Robin');
  await clock.pass(100);
  assert.deepEqual([said[0].say, newsIn(said)[0]?.messages.map((m) => m.toMe)], ['linked', [true]]);
});

test('WhatsApp says «that was all» before the last of it is opened: whole only when no more comes', async () => {
  const { said, clock, opened } = made({ creds: 'mine' });
  const [d] = opened, whole = () => newsIn(said).some((n) => n.whole);
  d.on.opened('Robin');
  d.on.caughtUp(false);
  for (let i = 0; i < 5; i++) { await clock.pass(1500); d.on.messages([{ ...HI, key: { remoteJid: ANA, id: String(i) } }]); }
  assert.equal(whole(), false);
  await clock.pass(4000);
  assert.equal(whole(), true);
});

test('days of messages that take minutes to come in are waited for, also before WhatsApp says how many there are', async () => {
  const { said, clock, opened } = made({ creds: 'mine' });
  const [d] = opened, whole = () => newsIn(said).some((n) => n.whole);
  d.on.opened('Robin');
  for (let i = 0; i < 6; i++) { await clock.pass(30_000); d.on.messages([{ ...HI, key: { remoteJid: ANA, id: String(i) }, messageTimestamp: START / 1000 - 86_400 }]); }
  assert.equal(whole(), false);
  // What is said now does not hold it up.
  for (let i = 0; i < 2; i++) { await clock.pass(30_000); d.on.messages([{ ...HI, key: { remoteJid: ANA, id: `now${i}` }, messageTimestamp: clock.now() / 1000 }]); }
  await clock.pass(2000);
  assert.equal(whole(), true);
});

test('started again while the phone was still sending the past, it waits for the rest', async () => {
  const { said, clock, opened } = made({ creds: 'mine', whole: false });
  const [d] = opened;
  d.on.opened('Robin');
  d.on.caughtUp(false);
  for (let i = 0; i < 4; i++) { await clock.pass(200_000); d.on.history({ contacts: [], messages: [] }); }
  assert.equal(newsIn(said).some((n) => n.whole), false, 'as long as some of it comes');
  await clock.pass(300_000);
  assert.equal(newsIn(said).at(-1)?.whole, true, 'but not for ever');
});

test('the connection is not opened again over the owner\'s name while the phone sends the past', async () => {
  const { clock, opened } = made({ creds: 'mine', whole: false });
  const [d] = opened;
  d.on.opened(undefined);
  d.on.creds(identity('named', 'Robin'));
  await clock.pass(120_000);
  assert.deepEqual(d.did, ['connect']);
  d.on.caughtUp(true);
  await clock.pass(31_000);
  assert.deepEqual(d.did, ['connect', 'renew']);
});

test('told to unlink, it connects only for that, and says nothing it hears', async () => {
  const { said, opened } = made({ order: 'unlink', creds: 'mine' });
  opened[0].on.messages([HI]);
  opened[0].on.opened('Robin');
  await settle();
  assert.deepEqual([said, opened[0].did], [[{ say: 'ended', why: 'unlinked' }], ['connect', 'unlink', 'end']]);

  const gone = made({ order: 'unlink', creds: 'mine' });
  gone.opened[0].on.ended(401);
  assert.deepEqual(gone.said, [{ say: 'ended', why: 'unlinked' }], 'gone already');

  const unsaid = made({ order: 'unlink', creds: 'mine' }, { unlink: async () => { throw new Error('closed'); } });
  unsaid.opened[0].on.opened('Robin');
  await settle();
  assert.deepEqual(unsaid.said, [{ say: 'ended', why: 'unreachable' }], 'a phone that was not told still lists it');

  const never = made({ order: 'unlink', creds: null });
  assert.deepEqual([never.said, never.opened.length], [[{ say: 'ended', why: 'unlinked' }], 0]);

  const down = made({ order: 'unlink', creds: 'mine' });
  down.opened[0].on.ended(408);
  await down.clock.pass(21_000);
  assert.deepEqual(down.said.at(-1), { say: 'ended', why: 'unreachable' });
});

test('closed by the hub it stays linked: the connection ends and the phone is not told', async () => {
  const { session, clock, opened, kinds } = made({ creds: 'mine' });
  opened[0].on.opened('Robin');
  session.close();
  await clock.pass(3_600_000);
  assert.deepEqual([opened[0].did, kinds()], [['connect', 'end'], ['linked']]);
});

test('told to close, it hands over at once what it had gathered, and says so', async () => {
  const { session, opened, clock, said, kinds } = made({ creds: 'kept' });
  const [d] = opened;
  d.who = OWNER;
  d.on.opened('Me');
  d.on.messages([HI]);
  await settle();
  await clock.pass(30);
  const before = kinds().length;
  d.on.messages([{ ...HI, key: { ...HI.key, id: '2' } }]);
  await settle();
  session.told({ tell: 'close' });
  assert.deepEqual(kinds().slice(before), ['news', 'closed']);
  assert.deepEqual(newsIn(said).flatMap((n) => n.messages).map((m) => m.id), ['1', '2']);
  assert.equal(d.did.at(-1), 'end', 'and its connection is closed, still linked');
});
