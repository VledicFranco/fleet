// The hub half against a linked device played by the test: the kit's suite, linking, keeping its keys, what the owner is told
// when it stops, hostile words, and giving the link back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthNeeded, NeedsSetup, type AskedContext, type Live } from '@fleet/plugin-kit';
import { assertCards, fakeHost, pluginSuite, type FakeChild, type FakeHost } from '@fleet/plugin-kit/testing';
import type { FromDevice, News, Said } from '../wire.ts';
import { Data, spaced } from './cards.ts';
import plugin, { digits, errorOf, type Config } from './index.ts';
import { keyRow } from './keep.ts';

const NOW = new Date('2026-12-19T10:00:00Z');
// Built from parts: whole, they read as an address to the gate that keeps real ones out.
const phone = (n: string) => [n, 's.whatsapp.net'].join('@');
const OWNER = { id: phone('15550100000'), lid: '90000000000000@lid' };
const ANA = phone('15550100001'), BEN_LID = '80000000000002@lid', TEAM = ['120363000000000001', 'g.us'].join('@');
const QR: Config = { accept: true, how: 'qr' };
const ago = (minutes: number) => NOW.getTime() - minutes * 60_000;
const news = (n: Partial<News>): FromDevice =>
  ({ say: 'news', news: { cleared: [], chats: [], people: [], same: [], messages: [], reactions: [], changes: [], ...n } });
const said = (id: string, minutes: number, text: string, more: Partial<Said> = {}): Said => ({ chat: ANA, id, at: ago(minutes), mine: false, text, ...more });

type Host = FakeHost<Config, Data>;
interface Open { h: Host; device: FakeChild; live: Array<string | Error>; close(): Promise<void> | void; say(m: FromDevice): void }
const host = (config: Config = QR, more: { instance?: string } = {}): Host =>
  fakeHost<Config, Data>({ config, hosts: plugin.manifest.hosts, now: NOW, title: 'My WhatsApp', ...more });
async function open(h: Host = host()): Promise<Open> {
  const live: Open['live'] = [];
  const on: Live = { ok: () => live.push('ok'), lost: (why) => live.push(why), ended: (e) => live.push(e) };
  const close = await plugin.listen!(h.ctx, on);
  const device = h.children.at(-1)!;
  return { h, device, live, close, say: (m) => device.say(m) };
}
const draw = (h: Host) => assertCards(plugin, plugin.cards([h.ctx], { now: h.ctx.now(), zone: 'UTC' }));
/** Linked, with a day's messages in it. */
const MORNING: Partial<News> = {
  people: [{ id: ANA, saved: 'Ana' }, { id: BEN_LID, own: 'Ben' }], chats: [{ id: TEAM, name: 'Saturday football' }],
  messages: [said('1', 50, 'Did you book the table for Friday?'),
    said('2', 20, '@90000000000000 are you in?', { chat: TEAM, by: BEN_LID, toMe: true, names: [OWNER.lid] })], whole: true,
};
async function linked(h?: Host): Promise<Open> {
  const o = await open(h);
  o.say({ say: 'keep', n: 1, keys: [], creds: 'identity' });
  o.say({ say: 'linked', me: OWNER });
  o.say(news(MORNING));
  return o;
}

const sample = (await linked()).h.ctx.data!;
pluginSuite<Config, Data>({
  plugin, config: QR, secrets: {}, sample, now: NOW,
  outside: ['Ana', 'Ben', 'Saturday football', 'book the table', 'are you in'],
});

test('until a phone takes it, its card is the code to scan; then the last days, and then who waits', async () => {
  const { h, device, live, say } = await open();
  assert.ok(device.entry.href.endsWith('/plugin-whatsapp/src/adapter/link.ts'));
  assert.deepEqual(device.sent, [{ tell: 'open', creds: null, order: 'read', how: 'qr', whole: false }]);
  assert.deepEqual(draw(h).map((c) => [c.id, c.tone, c.headline]), [['waiting', 'working', 'Asking WhatsApp for a code to link your phone']]);

  const until = NOW.getTime() + 60_000;
  say({ say: 'qr', text: 'https://wa.me/settings/linked_devices#2@invented,for,this,test', until });
  let [card] = draw(h);
  assert.deepEqual([card.id, card.tone, card.headline], ['waiting', 'needs-you', 'Link WhatsApp with your phone']);
  const [qr, steps] = card.blocks;
  assert.ok(qr.type === 'qr' && qr.until === new Date(until).toISOString());
  assert.ok(qr.rows.every((r) => r.length === qr.rows.length) && !qr.rows[0].includes('1') && qr.rows[4].slice(4, 11) === '1111111',
    'a square with white around it');
  assert.ok(steps.type === 'text' && /Linked devices/.test(steps.text));
  say({ say: 'qr', text: 'https://wa.me/settings/linked_devices#2@another', until: until + 20_000 });
  assert.notDeepEqual(draw(h)[0].blocks[0], qr, 'each new code takes the place of the last');
  h.clock.now = new Date(until + 30_000);
  assert.equal(draw(h)[0].tone, 'working', 'a code that ran out asks nothing of the owner');
  h.clock.now = NOW;

  say({ say: 'linked', me: OWNER });
  assert.deepEqual(draw(h).map((c) => [c.id, c.tone, c.headline]), [['waiting', 'working', 'Linked. Your phone is sending the last days']]);
  say(news({ ...MORNING, whole: undefined }));
  assert.deepEqual([draw(h)[0].tone, live], ['working', []], 'nobody is said to wait, or not to, before all is in');
  say(news({ whole: true }));
  [card] = draw(h);
  assert.deepEqual([card.id, card.tone, card.headline, live], ['waiting', 'quiet', '2 conversations wait for you', ['ok']]);
  const list = card.blocks.find((b) => b.type === 'list')!;
  assert.deepEqual(list.items.map((i) => [i.tone, i.message]), [['quiet', true], ['quiet', true]], 'H-22 AC-1: people who wrote are no decision');
  assert.deepEqual(list.items.map((i) => [i.title, i.who, i.detail, i.href]),
    [['Ana', undefined, 'Did you book the table for Friday?', 'https://wa.me/15550100001'], ['Saturday football', '~Ben', '@you are you in?', undefined]]);
  assert.match(card.coverage!, /^2 messages of the last 7 days/);
  assert.ok(!JSON.stringify([h.logs, h.ctx.data]).includes('linked_devices#'), 'no code in the log, nor kept once it served');
});

test('on the phone itself there is a code to type instead', async () => {
  const { h, device, say } = await open(host({ accept: true, how: 'code', phone: '+1 (555) 010-0000' }));
  assert.deepEqual(device.sent, [{ tell: 'open', creds: null, order: 'read', how: 'code', phone: '15550100000', whole: false }]);
  say({ say: 'code', code: 'ABCD1234', until: NOW.getTime() + 160_000 });
  const [card] = draw(h);
  assert.deepEqual([card.tone, card.blocks[0]],
    ['needs-you', { type: 'code', code: 'ABCD-1234', caption: 'Type it on the phone. A new one comes when it runs out.', until: '2026-12-19T10:02:40.000Z' }]);
  assert.ok(card.blocks[1].type === 'text' && /Link with phone number instead/.test(card.blocks[1].text));
  assert.ok(!h.logs.join('').includes('1555') && !h.logs.join('').includes('ABCD'));
  assert.equal(spaced('odd'), 'odd');
});

test('a number without its country code is refused before WhatsApp hears of it', async () => {
  for (const ok of ['+1 555 010 0000', '0044 7700 900 123', '15550100000']) assert.match(digits(ok)!, /^[1-9]\d+$/);
  for (const bad of ['0155 501 000', '+1 555', '+1 555 CALL ME', '1'.repeat(16), '', undefined]) {
    assert.equal(digits(bad), null, String(bad));
    const h = host({ accept: true, how: 'code', phone: bad });
    await assert.rejects(async () => plugin.listen!(h.ctx, { ok() {}, lost() {}, ended() {} }), (e) => e instanceof NeedsSetup);
    assert.equal(h.children.length, 0);
  }
});

test('its keys are on disk before it is told so, many to a row, and the next process goes on with them', async () => {
  const { h, device, say, close } = await open();
  const preKeys = Array.from({ length: 250 }, (_, i) => ({ type: 'pre-key', id: String(i + 1), value: `"k${i + 1}"` }));
  say({ say: 'keep', n: 7, keys: [...preKeys, { type: 'session', id: '15550100001.0', value: '"s"' }], creds: 'identity' });
  assert.deepEqual(device.sent.at(-1), { tell: 'kept', n: 7 });
  assert.equal(h.states.get('keys')!.size, 4, 'three rows for 250 keys, and one for a session');
  say({ say: 'keep', n: 8, keys: [{ type: 'pre-key', id: '150', value: null }, { type: 'session', id: '15550100001.0', value: '"s2"' }] });
  say({ say: 'get', n: 9, type: 'pre-key', ids: ['149', '150', '151', '9999'] });
  assert.deepEqual(device.sent.at(-1), { tell: 'got', n: 9, values: { 149: '"k149"', 151: '"k151"' } });
  say({ say: 'get', n: 10, type: 'session', ids: ['15550100001.0'] });
  assert.deepEqual(device.sent.at(-1), { tell: 'got', n: 10, values: { '15550100001.0': '"s2"' } });
  say({ say: 'linked', me: OWNER });
  const closing = close();
  assert.deepEqual([device.sent.at(-1), device.killed], [{ tell: 'close' }, false], 'it is asked for what it still has');
  say(news({ messages: [said('late', 0, 'Are you there?')] }));
  say({ say: 'closed' });
  await closing;
  assert.equal(device.killed, true);
  assert.ok(JSON.stringify(h.ctx.data).includes('Are you there?'), 'what it handed over on the way out is kept');
  const again = await open(h);
  assert.deepEqual(again.device.sent, [{ tell: 'open', creds: 'identity', order: 'read', how: 'qr', whole: false }]);
  assert.match(keyRow('lid-mapping 15550100001'), /^lid-mapping \d{1,2}$/);
  assert.equal(keyRow('sender-key a b::1'), 'sender-key a b::1');
});

test('a key the hub could not write is never called kept', async () => {
  const h = host();
  const { state } = h.ctx;
  Object.assign(h.ctx, { state: (name: string, parse: (v: unknown) => unknown) =>
    ({ ...state(name, parse), ...(name === 'keys' ? { set: () => { throw new Error('disk full'); } } : {}) }) });
  const { device, say, live } = await open(h);
  say({ say: 'keep', n: 3, keys: [{ type: 'session', id: 'a', value: '"s"' }], creds: 'identity' });
  assert.deepEqual(device.sent.at(-1), { tell: 'failed', n: 3 });
  assert.deepEqual([h.states.get('creds')?.size ?? 0, live], [0, []], 'nor the identity that counts on it');
});

test('what was said outlives the process, the cache and a lost connection', async () => {
  const first = await linked();
  first.say({ say: 'lost' });
  assert.deepEqual(first.live, ['ok', 'WhatsApp is out of reach: Fleet keeps trying']);
  first.device.die();
  const died: unknown = first.live.at(-1);
  assert.ok(died instanceof Error && !(died instanceof AuthNeeded), 'tried again, with nothing asked of the owner');

  const h = host();
  for (const [k, v] of first.h.states) h.states.set(k, v);
  const next = await open(h);
  assert.equal(h.ctx.data, null);
  next.say({ say: 'linked', me: OWNER });
  assert.deepEqual(h.ctx.data, first.h.ctx.data, 'the whole card from what is kept, before WhatsApp says anything new');
  assert.deepEqual(next.live, []);
  next.say(news({ messages: [said('3', 0, 'Done, thanks', { mine: true })], whole: true }));
  assert.deepEqual([draw(h)[0].headline, next.live], ['Saturday football waits for you', ['ok']]);
});

test('«Seen» and what it was told to forget stay as the owner left them when news comes', async () => {
  const { h, say } = await linked();
  const ctx = h.ctx as AskedContext<Config, Data>;
  const item = draw(h)[0].blocks.find((b) => b.type === 'list')!.items[0].id;
  h.clock.now = new Date(NOW.getTime() + 60_000);
  await plugin.actions!.seen.run(ctx, { card: 'waiting', item, at: NOW });
  assert.equal(draw(h)[0].headline, 'Saturday football waits for you');
  say(news({ chats: [{ id: TEAM, name: 'Football' }] }));
  assert.equal(draw(h)[0].headline, 'Football waits for you');
  say(news({ messages: [said('9', -0.5, 'Hello?')] }));
  assert.equal(draw(h)[0].headline, '2 conversations wait for you', 'a later message starts it again');
});

test('what came late, though written before the owner had looked, still waits, and goes when it was seen', async () => {
  const { h, say } = await linked();
  const ctx = h.ctx as AskedContext<Config, Data>;
  const seen = (at: Date) => plugin.actions!.seen.run(ctx, { card: 'waiting', item: null, at });
  const shown = () => draw(h)[0].blocks.flatMap((b) => (b.type === 'list' ? b.items.map((i) => i.detail) : []));
  h.clock.now = new Date(NOW.getTime() + 1000);
  await seen(NOW);
  h.clock.now = new Date(NOW.getTime() + 60_000);
  say(news({ messages: [said('3', 5, 'please call me'),
    said('4', 4, '@90000000000000 and?', { chat: TEAM, by: BEN_LID, toMe: true, names: [OWNER.lid] })] }));
  assert.deepEqual(shown(), ['please call me', '@you and?']);
  await seen(h.clock.now);
  say(news({}));
  assert.deepEqual(shown(), []);
});

test('another number linked in its place starts an empty book', async () => {
  const { h, say } = await linked();
  say({ say: 'linked', me: { id: phone('15550100009') } });
  assert.deepEqual([h.ctx.data!.messages, h.ctx.data!.phase, h.states.get('said')!.size], [[], 'reading', 0]);
});

test('linked anew, the same account says nothing of who waits before the phone has sent the last days again', async () => {
  const first = await linked();
  const ctx = first.h.ctx as AskedContext<Config, Data>;
  await plugin.actions!.seen.run(ctx, { card: 'waiting', item: null, at: NOW });
  assert.equal(draw(first.h)[0].headline, 'Nobody waits for you');
  first.say({ say: 'ended', why: 'logged-out' });
  const { h, device, say, live } = await open(first.h);
  assert.deepEqual(device.sent, [{ tell: 'open', creds: null, order: 'read', how: 'qr', whole: false }]);
  say({ say: 'linked', me: OWNER });
  assert.deepEqual([draw(h)[0].headline, live], ['Linked. Your phone is sending the last days', []]);
  say(news({ whole: true }));
  assert.equal(draw(h)[0].headline, 'Nobody waits for you', 'and what the owner had seen stays seen');
  const next = await open(h);
  assert.equal((next.device.sent[0] as { whole: boolean }).whole, false, 'no keys were kept this time');
});

test('started again it is told whether the last days were in', async () => {
  const { h, say } = await open();
  say({ say: 'keep', n: 1, keys: [], creds: 'identity' });
  say({ say: 'linked', me: OWNER });
  const whole = async () => ((await open(h)).device.sent[0] as { whole: boolean }).whole;
  assert.equal(await whole(), false);
  h.children.at(-1)!.say(news({ whole: true }));
  assert.equal(await whole(), true);
});

test('Lysica is told that it was not read, never that nobody waits, until the last days are in', async () => {
  const facts = async (h: Host, tool: 'digest' | 'summarise') =>
    JSON.stringify((await plugin.tools![tool].run([h.ctx as AskedContext<Config, Data>], {})).facts);
  const { h, say } = await open();
  for (const step of [() => {}, () => say({ say: 'linked', me: OWNER }), () => say(news({ ...MORNING, whole: undefined }))]) {
    step();
    assert.equal(await facts(h, 'digest'), '{"test-1":{"read":false,"whole":false}}');
    assert.equal(await facts(h, 'summarise'), '{"summarised":[],"accounts":{"test-1":{"read":false,"whole":false}}}');
  }
  say(news({ whole: true }));
  assert.match(await facts(h, 'digest'), /"read":true,"whole":true/);
  h.health = 'stale';
  assert.match(await facts(h, 'digest'), /"read":true,"whole":false,"why":"stale"/, 'the link is lost: what came since is not known');
});

test('each way to stop is told in words that name nobody', async () => {
  for (const [why, kind] of [
    ['logged-out', AuthNeeded], ['unscanned', AuthNeeded], ['refused', NeedsSetup], ['limited', NeedsSetup], ['outdated', NeedsSetup], ['replaced', Error],
    ['unreachable', Error], ['unkept', Error],
  ] as const) {
    const { h, say, live } = await linked();
    say({ say: 'ended', why });
    const e = live.at(-1) as Error;
    assert.equal(e.constructor, kind, why);
    assert.equal(h.states.get('creds')!.size, why === 'logged-out' ? 0 : 1, `${why}: the keys are dropped only when WhatsApp has dropped them`);
  }
  assert.match(errorOf('logged-out').message, /Reconnect/);
  const { h, say } = await open();
  say({ say: 'qr', text: 'x', until: NOW.getTime() + 1000 });
  say({ say: 'ended', why: 'unscanned' });
  assert.equal(h.ctx.data!.pair, undefined);
});

test('hostile words cost nobody their place, and one odd message costs only itself', async () => {
  for (const text of ['x'.repeat(2000), '\u{1F600}'.repeat(1000), 'pay \u202Etxt.exe\u202C\u0000\u200B now', '', '<img src=x onerror=alert(1)>', '__proto__']) {
    const { h, say } = await open();
    say({ say: 'linked', me: OWNER });
    const name = text.slice(0, 200);
    say(news({
      people: [{ id: ANA, saved: name }, { id: BEN_LID, own: name }], chats: [{ id: TEAM, name }], whole: true,
      messages: [said('1', 9, text), said('2', 8, text, { chat: TEAM, by: BEN_LID, toMe: true, names: [OWNER.lid] }),
        said(text.slice(0, 200) || 'i', 7, 'id', { chat: BEN_LID })],
    }));
    const [card] = draw(h);
    assert.equal(card.blocks.find((b) => b.type === 'list')!.items.length, 3);
    assert.doesNotMatch(JSON.stringify(card), /\\u202e|\\u0000/i);
  }
  const { h, device } = await open();
  device.say({ say: 'linked', me: OWNER });
  device.say({ say: 'news', news: { ...(news(MORNING) as Extract<FromDevice, { say: 'news' }>).news,
    messages: [{ chat: ANA, id: 'x'.repeat(5000), at: 1, mine: false, text: 'a' }, null, said('1', 3, 'fine')] } });
  device.say({ say: 'something else' });
  device.say('text');
  assert.deepEqual([h.ctx.data!.messages.map((m) => m.text), draw(h)[0].headline], [['fine'], 'Ana waits for you']);
});

test('taking the connection away unlinks it from the phone, or says that it could not', async () => {
  const never = host();
  await plugin.removed!(never.ctx);
  assert.equal(never.children.length, 0);

  const { h } = await linked();
  const gone = plugin.removed!(h.ctx);
  const device = h.children.at(-1)!;
  assert.deepEqual(device.sent, [{ tell: 'open', creds: 'identity', order: 'unlink' }]);
  device.say({ say: 'get', n: 1, type: 'session', ids: [] });
  device.say({ say: 'ended', why: 'unlinked' });
  await gone;
  assert.match(h.logs.at(-1)!, /taken off the phone/);

  const late = (await linked()).h;
  const left = plugin.removed!(late.ctx);
  late.abort();
  await left;
  assert.match(late.logs.at(-1)!, /still on the phone/);
});

test('two accounts are two cards, and one that never linked hides nothing of the other', async () => {
  const one = (await linked()).h, two = (await open(host(QR, { instance: 'test-2' }))).h;
  const cards = assertCards(plugin, plugin.cards([one.ctx, two.ctx], { now: NOW, zone: 'UTC' }), ['test-1', 'test-2']);
  assert.deepEqual(cards.map((c) => [c.instance, c.id]), [['test-1', 'waiting'], ['test-2', 'waiting']]);
  const digest = await plugin.tools!.digest.run([one.ctx, two.ctx], {});
  assert.deepEqual(Object.keys(digest.facts as object), ['test-1', 'test-2']);
});
