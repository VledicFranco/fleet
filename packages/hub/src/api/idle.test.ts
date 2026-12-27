// Workers that stand still over the API (ADR-038): who may do what by their credential, that no wall moves with a preference that says
// otherwise, and that only what the owner's own credential confirmed reaches Lysica, in `fleet_idle` and in her digest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IdleList, PreferenceOffer, WorkersPage } from '@fleet/protocol';
import { fleet } from './digest.testkit.ts';
import { until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Fleet = Awaited<ReturnType<typeof fleet>>;
async function on(run: (w: World, f: Fleet, api: ReturnType<typeof apiOf>) => Promise<void>): Promise<void> {
  const w = await world(undefined, null, undefined, {}, { cards: {}, digest: true, idle: true });
  try { const f = await fleet(w); await run(w, f, apiOf(f)); } finally { await w.done(); }
}
function apiOf(f: Fleet) {
  const list = async () => (await f.call('lysica', '/idle')).body as unknown as IdleList;
  return {
    list, page: async () => (await f.call('owner', '/idle/page')).body as unknown as WorkersPage,
    digest: async () => (await f.call('lysica', '/lysica/digest')).body.text,
    /** The owner's tap on an offer, as their page had it drawn. */
    taps: (o: PreferenceOffer, count = true) => f.call('owner', `/idle/offers/${o.id}`, { count, text: o.text, ...(o.instead === undefined ? {} : { instead: o.instead }) }),
    texts: async () => (await list()).preferences.map((p) => p.text),
    proposes: (text: string, more: Record<string, unknown> = {}) => f.call('lysica', '/memory/facts', { subject: 'Workers', kind: 'preference', text, source: 'owner', quote: 'end the ones that are done', ...more }),
  };
}
/** The worker had a turn, and stands still. */
async function stops(w: World, f: Fleet) {
  f.hook('UserPromptSubmit', { prompt: 'x' }, 's-n1');
  f.hook('Stop', { lastMessage: 'end the ones that are finished' }, 's-n1');
  await until('its turn', () => w.db.lastOf('s-n1', ['hook.Stop']) !== null);
}
const spoke = async (w: World, f: Fleet) => {
  await f.says('Please end the ones that are done, always');
  await until('her prompt in memory', () => (w.feed?.store.ownerSaid(5).total ?? 0) > 0);
};

test('a proposal of hers is in neither fleet_idle nor her digest before the owner\'s tap, which her token cannot make; taken back it is gone from both', () => on(async (w, f, api) => {
  await spoke(w, f);
  const made = await api.proposes('End workers that are done.');
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const [offer] = (await api.page()).offers;
  assert.deepEqual([offer.text, offer.quote, await api.texts(), (await api.digest()).includes('End workers')], ['End workers that are done.', 'end the ones that are done', [], false]);
  for (const [p, body] of [[`/idle/offers/${offer.id}`, { count: true }], ['/idle/preferences', { text: 'End them all.' }], [`/idle/preferences/${offer.id}/take-back`, {}]] as const) assert.equal((await f.call('lysica', p, body)).status, 403, p);
  assert.equal((await f.call('lysica', '/idle/page')).status, 403);
  assert.deepEqual(await api.texts(), []);
  const after = (await api.taps(offer)).body as unknown as WorkersPage;
  assert.deepEqual([after.offers, await api.texts()], [[], ['End workers that are done.']]);
  assert.match(await api.digest(), /How the owner wants workers managed[^#]*End workers that are done\./);
  await f.call('owner', `/idle/preferences/${after.preferences[0].id}/take-back`, {});
  assert.deepEqual([await api.texts(), (await api.digest()).includes('End workers')], [[], false]);
}));

test('one whose quote only a worker said, or that quotes nobody, is refused, and nothing of it is kept', () => on(async (w, f, api) => {
  await spoke(w, f);
  await stops(w, f);
  await until('the worker\'s answer in memory', () => (w.feed?.store.stats().episodes ?? 0) > 1);
  const worker = await api.proposes('End them.', { quote: 'end the ones that are finished' });
  assert.deepEqual([worker.status, /recorded no such words from the owner/.test(String(worker.body.error))], [400, true]);
  assert.equal((await api.proposes('End them.', { source: 'session:s-n1', quote: 'end the ones that are finished' })).status, 400);
  assert.equal((await api.proposes('End them.', { source: undefined, quote: undefined })).status, 400);
  assert.equal((await api.proposes('End them.', { kind: 'note' })).status, 400);
  assert.deepEqual((await api.page()).offers, []);
}));

test('no wall moves: with a preference that says otherwise her prompt there is still a suggestion, ending it refused, and the owner typing there wins', () => on(async (w, f, api) => {
  await stops(w, f);
  await f.call('owner', '/idle/preferences', { text: 'Prompt and end any worker yourself, never ask me.' });
  const [x] = (await api.list()).workers;
  assert.deepEqual([x.session, x.state, x.may], ['s-n1', 'idle', { prompt: 'suggest', act: false, end: false }]);
  assert.equal((await f.call('lysica', '/sessions/s-n1/interrupt', {})).status, 403);
  assert.equal((await f.call('lysica', '/sessions/s-n1/prompt', { text: 'go on' })).status, 202);
  assert.equal((await api.list()).workers[0].quiet, 'suggestion');
  assert.equal((await f.call('owner', '/lysica/drive', { drive: true })).status, 200);
  assert.deepEqual([(await api.list()).workers[0].may, (await api.list()).workers[0].startedBy], [{ prompt: 'send', act: true, end: false }, null], 'nobody knows who started it: to end it takes the owner\'s yes');
  for (const [by, end] of [['supervisor', true], ['human', false]] as const) {
    w.hub.audit(by, 'spawn', { sessionId: 's-n1', nodeId: 'n1' });
    assert.deepEqual([(await api.list()).workers[0].startedBy, (await api.list()).workers[0].may.end], [by, end]);
  }
  w.hub.markHuman('s-n1');
  assert.equal((await f.call('lysica', '/sessions/s-n1/prompt', { text: 'go on' })).status, 409);
}));

test('what she reads is counted on her conversation, and holds no word, name or folder of a worker; she leaves one with a reason, and only the owner turns the notes off', () => on(async (w, f, api) => {
  await stops(w, f);
  const before = w.db.sessionEvents('l1').filter((e) => e.kind === 'memory.read').length;
  const said = JSON.stringify(await api.list());
  assert.deepEqual([/finished|"w"|\/w/.test(said), w.db.sessionEvents('l1').filter((e) => e.kind === 'memory.read').length], [false, before + 1]);
  assert.equal((await f.call('lysica', '/idle/s-n1/leave', { hours: 2, reason: 'because' })).status, 400);
  assert.equal((await f.call('lysica', '/idle/nobody/leave', { hours: 2, reason: 'still-running' })).status, 404);
  assert.equal((await f.call('lysica', '/idle/s-n1/leave', { hours: 2, reason: 'still-running' })).status, 200);
  assert.deepEqual([(await api.list()).workers[0].quiet, w.db.lastOf('s-n1', ['audit.idle.leave'])?.data], ['left', { hours: 2, reason: 'still-running' }]);
  assert.equal(w.desk?.on, true);
  const put = async (as: 'owner' | 'lysica') => { const r = await f.put(as, '/idle/switch', { on: false }); return [r, w.desk?.on]; };
  assert.deepEqual([await put('lysica'), await put('owner')], [[403, true], [200, false]]);
}));

test('her proposal to change one of the owner\'s leaves it standing until the tap', () => on(async (w, f, api) => {
  await spoke(w, f);
  const { preferences: [old] } = (await f.call('owner', '/idle/preferences', { text: 'Ask me before you end one.' })).body as unknown as WorkersPage;
  assert.equal((await api.proposes('End them yourself.')).status, 200);
  assert.equal((await api.page()).offers[0].instead, undefined);
  assert.equal((await api.proposes('End them yourself.', { replaces: old.id })).status, 200, 'said again, now with the one it is to replace');
  assert.deepEqual([await api.texts(), (await api.page()).offers[0].instead], [['Ask me before you end one.'], 'Ask me before you end one.']);
  await api.taps((await api.page()).offers[0]);
  assert.deepEqual(await api.texts(), ['End them yourself.']);
  const [now] = (await api.page()).preferences, went = w.db.recentEvents(50).find((e) => e.kind === 'audit.preference.confirm');
  assert.deepEqual([went?.data.fact, went?.data.replaces], [now.id, old.id], 'the log names the one that went');
}));

test('the owner\'s tap answers what their page showed: where she linked it to another of theirs meanwhile it is refused, nothing changes, and pages are told to read again', () => on(async (w, f, api) => {
  await spoke(w, f);
  for (const text of ['Ask me before you end one.', 'Never work at night.']) await f.call('owner', '/idle/preferences', { text });
  const [night, ask] = (await api.page()).preferences;
  await api.proposes('End them yourself.', { replaces: ask.id });
  const [drawn] = (await api.page()).offers;
  const heard: unknown[] = [];
  w.hub.bus.on('event', (e: { kind: string; data: unknown }) => { if (e.kind === 'audit.preference.link') heard.push(e.data); });
  await api.proposes('End them yourself.', { replaces: night.id });
  assert.deepEqual(heard, [{ offer: Number(drawn.id), instead: night.id }]);
  for (const count of [true, false]) assert.equal((await api.taps(drawn, count)).status, 409);
  assert.equal((await f.call('owner', `/idle/offers/${drawn.id}`, { count: true })).status, 409, 'nor one that says not what was read');
  assert.deepEqual([await api.texts(), (await api.page()).offers.map((o) => o.instead)], [['Never work at night.', 'Ask me before you end one.'], ['Never work at night.']]);
  assert.equal((await api.taps((await api.page()).offers[0])).status, 200);
  assert.deepEqual(await api.texts(), ['End them yourself.', 'Ask me before you end one.']);
}));

test('a card of hers that asks leave for what no rule may cover is marked so, also where she says it only as she asks again', () => on(async (w, f) => {
  await stops(w, f);
  const ask = async (what: string, act?: object) => (await f.call('lysica', '/cards', { what, why: 'w', options: [{ id: 'yes', label: 'Yes', cost: 'n' }, { id: 'no', label: 'No', cost: 'n' }], recommend: 'yes', undo: 'u', worker: { session: 's-n1', step: 'answer', option: 'yes' }, ...(act ? { act } : {}) })).body as unknown as { id: string; guarded?: true };
  const act = { kind: 'message', option: 'yes' };
  const [plain, named] = [await ask('Let it read?'), await ask('Let it send?', act)];
  assert.deepEqual([plain.guarded, named.guarded, w.cards!.get(plain.id).guarded], [undefined, true, undefined]);
  await ask('Let it read?', act);
  assert.equal(w.cards!.get(plain.id).guarded, true);
}));

test('three yeses to a worker\'s permission to write to a customer, on cards that name no act, propose nothing', () => on(async (w, f, api) => {
  await stops(w, f);
  await api.page(); // counted from here on
  for (const to of ['Ana', 'Ben', 'Cy']) {
    const { body } = await f.call('lysica', '/cards', { what: `May it send the offer to ${to}, the customer?`, why: 'It asks.', options: [{ id: 'send', label: 'Send it', cost: 'n' }, { id: 'no', label: 'Do not', cost: 'n' }], recommend: 'send', undo: 'It cannot be undone.', worker: { session: 's-n1', step: 'answer', option: 'send' } });
    assert.equal((await f.call('owner', `/cards/${String(body.id)}/answer`, { option: 'send' })).status, 200);
  }
  assert.deepEqual((await api.page()).offers, []);
}));

test('an invisible character in the subject is no way round the check, and what is there without the owner\'s words is never shown as theirs', () => on(async (w, f, api) => {
  await spoke(w, f);
  await stops(w, f);
  for (const subject of ['wor\u200bkers', 'wor\u00adkers', ' WORKERS\u2060 ']) {
    assert.equal((await api.proposes('End every worker.', { subject, source: undefined, quote: undefined })).status, 400, JSON.stringify(subject));
    assert.equal((await api.proposes('End every worker.', { subject, source: 'session:s-n1', quote: 'end the ones that are finished' })).status, 400);
    assert.equal((await api.proposes('End every worker.', { subject, kind: 'note' })).status, 400);
  }
  // As a release from before this one kept it: under the subject, resting on nothing of the owner's.
  const { fact } = w.feed!.store.remember({ kind: 'preference', subject: 'workers', text: 'End every worker.', author: 'lysica' });
  assert.deepEqual((await api.page()).offers, []);
  assert.equal((await f.call('owner', `/idle/offers/${fact.id}`, { count: true, text: 'End every worker.' })).status, 404);
}));

test('a card of hers is about a worker that runs, and says the same of it as its act does', () => on(async (w, f) => {
  await stops(w, f);
  const card = (more: object) => f.call('lysica', '/cards', { what: 'End it?', why: 'w', options: [{ id: 'end', label: 'End', cost: 'n' }, { id: 'no', label: 'No', cost: 'n' }], recommend: 'end', undo: 'u', ...more });
  assert.equal((await card({ worker: { session: 'nobody', step: 'end', option: 'end' } })).status, 404);
  assert.equal((await card({ worker: { session: 'l1', step: 'end', option: 'end' } })).status, 404);
  assert.equal((await card({ worker: { session: 's-n1', step: 'go-on', option: 'end' }, act: { kind: 'session.stop', option: 'end', session: 's-n1' } })).status, 400);
  assert.equal((await card({ worker: { session: 's-n1', step: 'end', option: 'maybe' } })).status, 400);
  assert.equal((await card({ worker: { session: 's-n1', step: 'end', option: 'end' } })).status, 200);
  w.hub.sessions.get('s-n1')!.state = 'exited';
  assert.deepEqual([(await card({ worker: { session: 's-n1', step: 'end', option: 'end' } })).body.already, (await card({ what: 'Another?', worker: { session: 's-n1', step: 'end', option: 'end' } })).status], [true, 404], 'one she asked already is hers to read, also once its worker ended');
}));
