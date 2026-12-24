// WhatsApp's stand-in, asked as its plugin asks: a code and then a phone that takes it, a week that looks alive, keys that
// link at once, and each way to break.
import test, { mock, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { world, type Mode } from './provider.ts';
import { whatsapp } from './whatsapp.ts';

const START = Date.parse('2026-12-19T10:00:00Z');
interface Message { chat: string; id: string; at: number; mine: boolean; text: string; by?: string; toMe?: boolean; names?: string[]; reacted?: boolean }
interface News { cleared: string[]; chats: Array<{ id: string; name?: string; mutedUntil?: number }>;
  people: Array<{ id: string; saved?: string; own?: string }>; same: Array<{ lid: string; phone: string }>; messages: Message[]; reactions: unknown[];
  changes: unknown[]; whole?: boolean }
interface Says { say: string; text?: string; code?: string; until?: number; n?: number; creds?: string;
  keys?: Array<{ type: string; id: string; value: string | null }>; me?: { id: string; lid?: string }; why?: string; news?: News }

function opened(t: TestContext, order: object, broken: { mode: Mode } = { mode: 'ok' }, w = world(() => new Date())) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
  t.after(() => mock.timers.reset());
  const said: Says[] = [];
  const provider = whatsapp(w);
  // Over the wire it is JSON: what does not survive that is not there.
  const device = provider.open((m) => said.push(JSON.parse(JSON.stringify(m)) as Says), () => broken.mode);
  device.said({ tell: 'open', creds: null, order: 'read', how: 'qr', ...order });
  const pass = (ms: number) => { for (let left = ms; left > 0; left -= 1000) mock.timers.tick(Math.min(1000, left)); };
  /** The plugin keeps the keys it is given, and says so. */
  const keep = () => { const k = said.findLast((m) => m.say === 'keep')!; device.said({ tell: 'kept', n: k.n }); return k; };
  const news = () => said.flatMap((m) => (m.news ? [m.news] : []));
  return { provider, device, said, pass, keep, news, kinds: () => said.map((m) => m.say) };
}

test('it stands in for the file the plugin runs', (t) => {
  const { provider } = opened(t, {});
  assert.deepEqual([provider.name, provider.entry], ['whatsapp', 'plugin-whatsapp/src/adapter/link.ts']);
});

test('a code to scan, then a phone takes it, and only once its keys are kept is it linked', (t) => {
  const { said, pass, keep, kinds, news } = opened(t, {});
  assert.deepEqual([kinds(), said[0].until], [['qr'], START + 20_000]);
  assert.match(said[0].text!, /^https:\/\/wa\.me\/settings\/linked_devices#/);
  pass(4000);
  assert.deepEqual(kinds(), ['qr', 'keep']);
  pass(16_000);
  assert.deepEqual(kinds(), ['qr', 'keep', 'qr'], 'a new code every twenty seconds until then');
  assert.notEqual(said[2].text, said[0].text);
  const k = keep();
  assert.ok(k.creds && k.keys!.every((x) => x.type && x.id && typeof x.value === 'string'));
  assert.equal(said.at(-1)!.say, 'linked');
  pass(2000);
  assert.deepEqual(news().map((n) => [n.people.length > 0, n.messages.length > 0, n.whole]), [[true, false, undefined], [false, true, true]]);
  pass(30_000);
  assert.equal(kinds().filter((x) => x === 'qr').length, 2, 'no more codes');
});

test('the week: some wait for the owner, some do not, and nobody looks real', (t) => {
  const { pass, keep, news } = opened(t, {});
  pass(4000);
  keep();
  pass(2000);
  const messages = news().flatMap((n) => n.messages), [{ people, chats, same }] = news();
  const last = new Map(messages.sort((a, b) => a.at - b.at).map((m) => [m.chat, m]));
  const direct = [...last.values()].filter((m) => !m.chat.endsWith('g.us'));
  assert.ok(direct.some((m) => !m.mine && !m.reacted) && direct.some((m) => m.mine || m.reacted));
  assert.ok(messages.some((m) => m.by && m.toMe) && messages.every((m) => !m.chat.endsWith('g.us') || m.mine || m.toMe));
  assert.equal(new Set(messages.map((m) => m.id)).size, messages.length);
  assert.ok(messages.every((m) => m.at <= Date.now() && m.at > START - 7 * 86_400_000));
  for (const p of people) assert.match(p.saved ?? p.own!, /^[A-Z][a-z]+$/, 'a first name');
  for (const id of [...people.map((p) => p.id), ...same.map((s) => s.phone)]) if (id.endsWith('whatsapp.net')) assert.match(id, /^15550100\d{3}@/,
    'a number kept for stories');
  assert.ok(chats.some((c) => c.name) && chats.some((c) => c.mutedUntil));
});

test('something new every forty-five seconds, each once', (t) => {
  const { pass, news, kinds } = opened(t, { creds: JSON.stringify({ standIn: 'first' }) });
  assert.deepEqual([kinds(), news()[0].whole], [['linked', 'news'], true], 'with keys it has kept it is linked at once, and no phone sends the past again');
  pass(46_000 * 9);
  const later = news().slice(1).flatMap((n) => n.messages);
  assert.equal(later.length, 9);
  assert.equal(new Set(later.map((m) => m.id)).size, 9);
  assert.ok(later.some((m) => m.mine) && later.some((m) => !m.mine));
});

test('in a world without news it says what it said when it linked, and nothing new', (t) => {
  const { pass, news } = opened(t, { creds: JSON.stringify({ standIn: 'first' }) }, { mode: 'ok' }, world(() => new Date(), { news: false }));
  pass(46_000 * 9);
  assert.deepEqual(news().map((n) => n.messages.length), [0]);
});

test('a code to type stays the same, and a number that ends in 2 is another account', (t) => {
  const { said, pass, keep, kinds } = opened(t, { how: 'code', phone: '15550100002' });
  assert.match(said[0].code!, /^[A-Z0-9]{8}$/);
  pass(30_000);
  assert.deepEqual(kinds(), ['code', 'keep']);
  const { creds } = keep();
  const other = said.at(-1)!.me!.id;
  mock.timers.reset();
  const again = opened(t, { creds });
  assert.equal(again.said[0].me!.id, other, 'its keys remember which');
  mock.timers.reset();
  assert.notEqual(opened(t, { creds: JSON.stringify({ standIn: 'first' }) }).said[0].me!.id, other);
});

test('broken on purpose: logged out, lost and back, never reached', (t) => {
  const broken: { mode: Mode } = { mode: 'ok' };
  const { pass, kinds, said } = opened(t, { creds: '{}' }, broken);
  broken.mode = 'down';
  pass(3000);
  broken.mode = 'ok';
  pass(2000);
  assert.deepEqual(kinds(), ['linked', 'news', 'lost', 'news']);
  broken.mode = 'auth';
  pass(1000);
  assert.deepEqual(said.at(-1), { say: 'ended', why: 'logged-out' });
  pass(120_000);
  assert.equal(said.length, 5, 'then it says nothing more');

  mock.timers.reset();
  const down = opened(t, {}, { mode: 'down' });
  assert.deepEqual(down.said, [{ say: 'ended', why: 'unreachable' }]);
  mock.timers.reset();
  const late: { mode: Mode } = { mode: 'slow' };
  const back = opened(t, { creds: '{}' }, late);
  assert.deepEqual(back.kinds(), ['linked', 'lost'], 'whose it is, it knows from its keys');
  late.mode = 'ok';
  back.pass(1000);
  assert.deepEqual(back.kinds(), ['linked', 'lost', 'news']);
  mock.timers.reset();
  assert.deepEqual(opened(t, { creds: '{}' }, { mode: 'auth' }).kinds(), ['linked', 'ended']);
});

test('told to unlink it does, and closed it is silent', (t) => {
  assert.deepEqual(opened(t, { order: 'unlink', creds: '{}' }).said, [{ say: 'ended', why: 'unlinked' }]);
  mock.timers.reset();
  const { device, pass, said } = opened(t, {});
  device.close();
  pass(60_000);
  assert.equal(said.length, 1);
});

test('told to close it says that it has, and then nothing', (t) => {
  const { device, pass, kinds } = opened(t, { creds: '{}' });
  assert.deepEqual(kinds(), ['linked', 'news']);
  device.said({ tell: 'close' });
  pass(60_000);
  assert.deepEqual(kinds(), ['linked', 'news', 'closed']);
});
