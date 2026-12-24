// Standing rules over the wire (H-10): who may do what with one is the credential's to say, a card that a rule covers is not asked, and
// a worker that was ended is started again. What the desk decides: standing-rules/desk.test.ts and covers.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { MARK_LATE_MS, type AskedCard, type DoneUnderRule, type FleetEvent, type HubToBrowser, type Rules, type SessionInfo, type TaskInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import { cutTwice } from './cuts.testkit.ts';
import { owner, until, world, type Refusal } from './world.testkit.ts';

const HOUR = 3_600_000;
const LIMIT = { idleHours: 24, perDay: 5, days: 30 };
const asks = (what: string, session: string) => ({
  what, why: 'It has done nothing for two days.', options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }],
  recommend: 'end', undo: 'Start it again from its page.', act: { kind: 'session.stop', option: 'end', session }, rule: LIMIT,
});

/** The same card without its act and its rule, as from an MCP server from before H-10. */
const bare = (what: string) => { const { act: _act, rule: _rule, ...card } = asks(what, ''); return card; };

/** A hub with Lysica and two workers idle for two days, on a computer that says they take nothing; the three credentials, and a page. */
async function fleet(o: { drive?: boolean; refuse?: Record<string, Refusal>; hold?: string[]; results?: Record<string, unknown> } = {}) {
  /** How much later than now it is for the two desks. */
  const late = { ms: 0 };
  const w = await world(undefined, null, undefined, { humanActiveMs: 0 }, { cards: { now: () => Date.now() + late.ms }, tasks: true, cuts: true });
  if (o.drive !== false) w.db.setSetting(DRIVE_ALL, 'true');
  const n1 = await w.node('idle', { refuse: o.refuse, hold: o.hold, accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], results: { ...o.results, 'session.kill': { ok: true }, 'session.revive': { id: 's-n1', nodeId: 'n1', accountId: 'a2', name: 'w', role: 'worker', state: 'spawning', cwd: '/w' } } });
  const stateAt = new Date(Date.now() - 48 * HOUR).toISOString();
  n1.session('idle', { id: 'her', name: 'Lysica', role: 'supervisor' });
  n1.session('idle', { stateAt });
  n1.session('idle', { id: 's2', stateAt, cwd: '/w2' });
  n1.send({ t: 'resources', reading: { at: new Date().toISOString(), tookMs: 1, node: { memMb: 1, totalMb: 2, cpuPct: 1, cores: 8, sessionsMb: 1, limitMb: null }, sessions: ['s-n1', 's2'].map((sessionId) => ({ sessionId, memMb: 1, cpuPct: 0, procs: 1 })) } });
  await n1.heard();
  const { base, cookie } = await owner(w);
  const { apiToken, ownerToken } = loadSecrets(w.dir, {}).secrets;
  const by = (headers: Record<string, string>) => async <T>(method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() as T & { error?: string } };
  };
  const page: Rules[] = [];
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
  ws.on('message', (raw, binary) => { const m = binary ? null : JSON.parse(String(raw)) as HubToBrowser; if (m?.t === 'rules') page.push({ rules: m.rules, offers: m.offers }); });
  await until('the page to be greeted with the rules', () => page.length === 1);
  const her = by({ authorization: `Bearer ${apiToken}` }), me = by({ cookie, origin: `http://${base}` });
  return {
    w, n1, page, late, her, me, script: by({ authorization: `Bearer ${ownerToken}` }),
    /** A card of hers that the owner answered with `option`, once she has heard it. */
    heard: async (card: Record<string, unknown>, option: string): Promise<string> => {
      const { id } = (await her<AskedCard>('POST', '/api/cards', card)).body;
      assert.equal((await me('POST', `/api/cards/${id}/answer`, { option })).status, 200);
      await until('her to hear the answer', () => w.cards!.get(id).told === 'told');
      return id;
    },
    ended: () => n1.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId),
    log: (kind: string) => w.db.recentEvents(500).filter((e: FleetEvent) => e.kind === kind),
    done: async () => { ws.close(); n1.close(); await w.done(); },
  };
}
const WORDS = 'Without asking you, end any worker, one you started too, once it has done nothing for 24 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';

test('H-10 AC-1 AC-2 AC-3 AC-6: a card is answered, its rule offered and granted, the next act is done and not asked, and the rule is taken back', async () => {
  const f = await fleet();
  try {
    const first = await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'));
    assert.deepEqual([first.status, first.body.state, first.body.rule, f.ended()], [200, 'open', 'offered', []]);
    await f.me('POST', `/api/cards/${first.body.id}/answer`, { option: 'end' });
    await until('the page to be offered the rule', () => f.page.at(-1)!.offers.length === 1);
    assert.deepEqual([f.page.at(-1)!.offers[0].words, (await f.her<Rules>('GET', '/api/rules')).body], [WORDS, f.page.at(-1)]);
    const path = `/api/cards/${first.body.id}/rule`;
    assert.deepEqual([(await f.her('POST', path, { grant: true, words: WORDS })).status, (await f.her('POST', path, { grant: false })).status], [403, 403], 'she never grants');
    assert.deepEqual([(await f.me('POST', path, { words: WORDS })).status, (await f.me('POST', path, { grant: true, words: `${WORDS} And pay.` })).status], [400, 409]);
    assert.equal((await f.script<Rules>('POST', path, { grant: true, words: WORDS })).body.rules.length, 1);
    await until('the page to show it', () => f.page.at(-1)!.rules.length === 1);

    const next = await f.her<DoneUnderRule>('POST', '/api/cards', asks('End the second?', 's2'));
    assert.deepEqual([next.status, next.body, f.ended()], [200, { done: true, rule: first.body.id, session: 's2', used: 1, perDay: 5 }, ['s2']]);
    assert.equal((await f.me<{ cards: unknown[] }>('GET', '/api/cards')).body.cards.length, 1, 'no card was made of it');

    assert.deepEqual((await f.her('POST', `/api/rules/${first.body.id}/take-back`, {})).body, { rule: first.body.id, takenBack: true, underWay: 0 });
    f.n1.session('idle', { id: 's3', stateAt: new Date(Date.now() - 48 * HOUR).toISOString() });
    await f.n1.heard();
    assert.equal((await f.her<AskedCard>('POST', '/api/cards', asks('End the third?', 's3'))).body.state, 'open', 'she asks again');
    assert.deepEqual(f.ended(), ['s2']);
    const said = (kind: string) => f.log(kind).map((e) => [e.actor, e.data.credential, e.data.rule === first.body.id]);
    assert.deepEqual([said('audit.rule.grant'), said('audit.rule.act'), said('audit.rule.take-back')], [[['human', 'owner-token', true]], [['supervisor', 'api-token', true]], [['supervisor', 'api-token', true]]]);
  } finally { await f.done(); }
});

test('H-10 AC-1, AC-6: a hub that serves no more refuses a yes to a rule, a «Not now» and a rule taken back, and the same request sent again counts with the hub that serves; then both tell it as given', async () => {
  for (const [what, body] of [['yes', { grant: true, words: WORDS, mark: 'm1' }], ['not now', { grant: false, mark: 'm1' }]] as const) {
    const f = await fleet(), next = await world(f.w.dir, null, undefined, {}, { cards: {} });
    try {
      const id = await f.heard(asks('End w?', 's-n1'), 'end'), { base, cookie } = await owner(next);
      const there = async (path: string, sent: object) => {
        const r = await fetch(`http://${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(sent) });
        return { status: r.status, body: await r.json() as Record<string, unknown> };
      };
      f.w.hub.standby();
      next.hub.activate();
      const ELSEWHERE = { status: 503, body: { error: 'another hub serves now: ask again' } }, path = `/api/cards/${id}/rule`, back = `/api/rules/${id}/take-back`;
      const rules = what === 'yes' ? 1 : 0, counted = (r: { status: number; body: object }) => [r.status, (r.body as Rules).rules?.length];
      assert.deepEqual([await f.me('POST', path, body), await f.me('POST', path, body)], [ELSEWHERE, ELSEWHERE], what);
      assert.deepEqual([counted(await there(path, body)), counted(await there(path, body)), counted(await f.me('POST', path, body))], [[200, rules], [200, rules], [200, rules]], what);
      assert.equal(f.log(what === 'yes' ? 'audit.rule.grant' : 'audit.rule.decline').length, 1, 'given once');
      if (what !== 'yes') continue;
      const TAKEN = { status: 200, body: { rule: id, takenBack: true, underWay: 0 } };
      assert.deepEqual(await f.me('POST', back, { mark: 'm2' }), ELSEWHERE);
      assert.deepEqual([await there(back, { mark: 'm2' }), await there(back, { mark: 'm2' }), await f.me('POST', back, { mark: 'm2' })], [TAKEN, TAKEN, TAKEN]);
      assert.equal(f.log('audit.rule.take-back').length, 1, 'taken back once');
    } finally { await next.done(true); await f.done(); }
  }
});

test('H-10 AC-2: a rule gives no power she has not: while she may end no worker none is offered, and one that stands says that it does nothing and asks', async () => {
  const f = await fleet({ drive: false });
  try {
    const drive = (on: boolean) => f.me('POST', '/api/lysica/drive', { drive: on });
    const first = (await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'))).body;
    assert.deepEqual([first.state, first.rule], ['open', 'not-allowed']);
    await f.me('POST', `/api/cards/${first.id}/answer`, { option: 'end' });
    const grant = () => f.me<Rules>('POST', `/api/cards/${first.id}/rule`, { grant: true, words: WORDS });
    assert.deepEqual([(await f.me<Rules>('GET', '/api/rules')).body.offers, (await grant()).status], [[], 409]);
    await drive(true);
    await until('the page to be offered the rule once she may', () => f.page.at(-1)!.offers.length === 1);
    assert.equal((await grant()).body.rules[0].problem, undefined);
    await drive(false);
    await until('the page to say that it does nothing now', () => f.page.at(-1)!.rules[0]?.problem === 'not-allowed');
    const asked = await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'));
    assert.deepEqual([asked.status, asked.body.state, asked.body.uncovered, f.ended(), f.log('audit.rule.act')], [200, 'open', 'not-allowed', [], []], 'the owner is asked as without a rule');
    assert.deepEqual(f.log('rule.refused').map((e) => [e.sessionId, e.data]), [['s2', { rule: first.id, why: 'not-allowed' }]]);
  } finally { await f.done(); }
});

test('H-10 AC-1 AC-2: with her switch off, the page hears at once that a worker granted to her makes a rule possible, and that its end stops it', async () => {
  const f = await fleet({ drive: false });
  try {
    const id = await f.heard(asks('End w?', 's-n1'), 'end');
    f.n1.session('idle', { id: 's2', grant: 'drive' });
    await until('the page to be offered the rule', () => f.page.at(-1)!.offers.length === 1);
    assert.equal((await f.me<Rules>('POST', `/api/cards/${id}/rule`, { grant: true, words: WORDS })).body.rules[0].problem, undefined);
    f.n1.session('exited', { id: 's2', grant: 'drive' });
    await until('the page to say that it does nothing now', () => f.page.at(-1)!.rules[0]?.problem === 'not-allowed');
  } finally { await f.done(); }
});

test('H-10 AC-2: a question the owner has before them stays theirs, in other words too, and their no holds', async () => {
  const f = await fleet();
  try {
    const { id } = (await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'))).body;
    const second = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'))).body;
    await f.me('POST', `/api/cards/${id}/answer`, { option: 'end' });
    await f.me('POST', `/api/cards/${id}/rule`, { grant: true, words: WORDS });
    const again = (await f.her<AskedCard>('POST', '/api/cards', asks('End the second?', 's2'))).body;
    assert.deepEqual([again.id, again.already, again.rule, f.ended()], [second.id, true, 'not-taken', []]);
    // In other words it is the same worker, and that question waits.
    const other = (await f.her<AskedCard>('POST', '/api/cards', asks('End s2 now?', 's2'))).body;
    assert.equal(other.uncovered, 'asked');
    await f.me('POST', `/api/cards/${second.id}/answer`, { option: 'keep' });
    await f.me('POST', `/api/cards/${other.id}/answer`, { option: 'keep' });
    assert.equal((await f.her<AskedCard>('POST', '/api/cards', asks('And s2 today?', 's2'))).body.uncovered, 'asked');
    assert.deepEqual(f.ended(), []);
  } finally { await f.done(); }
});

test('H-10 AC-2: a question she asks already stays the owner\'s when she asks it again with the act it did not name, though a rule covers that', async () => {
  const f = await fleet();
  try {
    const { id } = (await f.her<AskedCard>('POST', '/api/cards', bare('End s2?'))).body;
    await f.me('POST', `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    const again = (await f.her<AskedCard>('POST', '/api/cards', asks('End s2?', 's2'))).body;
    assert.deepEqual([again.id, again.already, again.state, f.ended()], [id, true, 'open', []]);
    assert.equal((await f.her<DoneUnderRule>('POST', '/api/cards', asks('End w now?', 's-n1'))).body.done, true, 'the rule covers another');
  } finally { await f.done(); }
});

test('H-10 AC-2: a worker of which its computer has since told what this hub cannot read is asked about, and so is one with a prompt of hers that waits for the owner', async () => {
  const f = await fleet();
  try {
    await f.me('POST', `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    const uncovered = async (what: string, worker: string) => (await f.her<AskedCard>('POST', '/api/cards', asks(what, worker))).body.uncovered;
    const s2 = f.w.hub.sessions.get('s2')!;
    f.n1.send({ t: 'session', session: { ...s2, state: 'asks-you', updatedAt: new Date(Date.parse(s2.updatedAt) + 1).toISOString() } });
    await f.n1.heard();
    assert.deepEqual([f.w.hub.sessions.get('s2')!.state, await uncovered('End s2?', 's2'), f.ended()], ['idle', 'not-idle', []]);
    f.w.db.addSuggestion('s-n1', 'go on with the oven');
    assert.deepEqual([await uncovered('End w now?', 's-n1'), f.ended()], ['asked', []]);
  } finally { await f.done(); }
});

test('H-10 AC-2: a no she has heard holds when she asks the very same question again, now with its act: it is a card, and stays a no about that worker', async () => {
  const f = await fleet();
  try {
    const no = await f.heard(bare('End s2?'), 'keep');
    await f.me('POST', `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    const again = (await f.her<AskedCard>('POST', '/api/cards', asks('End s2?', 's2'))).body;
    assert.deepEqual([again.state, again.uncovered, again.already, again.id === no, f.ended()], ['open', 'asked', undefined, false, []]);
    assert.deepEqual(f.log('rule.refused').map((e) => [e.sessionId, e.data.why]), [['s2', 'asked']]);
    // Nobody answers that card in time: what they said before stands, for the same question and for one in other words.
    f.late.ms += 8 * 24 * HOUR;
    for (const what of ['End s2?', 'And s2 today?']) {
      const { state, uncovered } = (await f.her<AskedCard>('POST', '/api/cards', asks(what, 's2'))).body;
      assert.deepEqual([state, uncovered, f.ended()], ['open', 'asked', []], what);
      f.late.ms += 8 * 24 * HOUR;
    }
    assert.equal((await f.her<DoneUnderRule>('POST', '/api/cards', asks('End w now?', 's-n1'))).body.done, true, 'it says nothing about another');
  } finally { await f.done(); }
});

test('H-10 AC-2: a no she has heard holds when she asks the very same question again for another worker, until the owner says yes to it', async () => {
  const f = await fleet();
  try {
    await f.heard(asks('End w and s2?', 's-n1'), 'keep');
    await f.me('POST', `/api/cards/${await f.heard(asks('End one?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    const again = (await f.her<AskedCard>('POST', '/api/cards', asks('End w and s2?', 's2'))).body;
    assert.deepEqual([again.state, again.uncovered, f.ended()], ['open', 'asked', []]);
    f.late.ms += 8 * 24 * HOUR;
    const other = (await f.her<AskedCard>('POST', '/api/cards', asks('And s2 today?', 's2'))).body;
    assert.deepEqual([other.uncovered, f.ended()], ['asked', []], 'it is kept for that worker, in other words too');
    // Their last answer to a question counts: after a yes to it, the rule covers the next worker she asks it for.
    await f.heard(asks('End w and s2?', 's2'), 'end');
    assert.equal((await f.her<AskedCard>('POST', '/api/cards', asks('End s2 then?', 's2'))).body.uncovered, 'asked', 'not for one a no is kept for: she has their yes, and ends it by that');
    f.n1.session('idle', { id: 's3', stateAt: new Date(Date.now() - 48 * HOUR).toISOString() });
    f.n1.send({ t: 'resources', reading: { at: new Date().toISOString(), tookMs: 1, node: { memMb: 1, totalMb: 2, cpuPct: 1, cores: 8, sessionsMb: 1, limitMb: null }, sessions: [{ sessionId: 's3', memMb: 1, cpuPct: 0, procs: 1 }] } });
    await f.n1.heard();
    assert.equal((await f.her<DoneUnderRule>('POST', '/api/cards', asks('End w and s2?', 's3'))).body.done, true);
    assert.deepEqual(f.ended(), ['s3']);
  } finally { await f.done(); }
});

test('H-10 AC-2: a worker whose work a restart cut, and that the owner said to leave there, is asked about: it is not idle for having nothing to do', async () => {
  const f = await fleet();
  try {
    await f.me('POST', `/api/cards/${await f.heard(asks('End s2?', 's2'), 'end')}/rule`, { grant: true, words: WORDS });
    const { id } = await cutTwice(f.w, f.n1);
    await f.me('POST', `/api/cards/${id}/answer`, { option: 'leave' });
    await until('it to hear that', () => f.w.cards!.get(id).told === 'told');
    assert.deepEqual([(await f.her<AskedCard>('POST', '/api/cards', asks('End w?', 's-n1'))).body.uncovered, f.ended()], ['asked', []]);
    assert.equal((await f.her<DoneUnderRule>('POST', '/api/cards', asks('End s2 now?', 's2'))).body.done, true, 'it says nothing about another');
  } finally { await f.done(); }
});

test('H-10 AC-2: a worker the owner has just moved to another account is asked about, though it reads as idle until its computer says that it starts there', async () => {
  const f = await fleet({ hold: ['session.handoff'] });
  try {
    await f.me('POST', `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    const moved = f.me<SessionInfo>('POST', '/api/sessions/s2/handoff', { accountId: 'a3' });
    await until('the move to be under way', () => f.n1.held.length === 1);
    assert.equal(f.w.hub.sessions.get('s2')!.state, 'idle');
    assert.deepEqual([(await f.her<AskedCard>('POST', '/api/cards', asks('End s2?', 's2'))).body.uncovered, f.ended()], ['in-use', []]);
    f.n1.send({ t: 'rpc.result', id: f.n1.held[0].id, ok: true, result: { ...f.w.hub.sessions.get('s2')!, accountId: 'a3', state: 'spawning' } });
    assert.equal((await moved).body.state, 'spawning');
  } finally { await f.done(); }
});

test('H-10 AC-6: a task\'s worker that a rule ends while Fleet\'s own stop of it is not answered is told as ended under the rule alone', async () => {
  const t = new Date(Date.now() - 48 * HOUR).toISOString();
  const worker = (state: SessionInfo['state']) => ({ id: 's-task', nodeId: 'n1', accountId: 'a2', name: 'task-1', cwd: '/t', role: 'worker', state, createdAt: t, updatedAt: t, stateAt: t, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
  const hold = ['session.kill'], f = await fleet({ hold, results: { 'workdirs.resolve': { cwd: '/t' }, 'session.spawn': worker('idle') } });
  try {
    f.w.tasks!.start();
    await f.me('POST', `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`, { grant: true, words: WORDS });
    assert.equal((await f.me('POST', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/t', done: { kind: 'owner' } })).status, 200);
    await f.w.tasks!.tick();
    f.n1.send({ t: 'resources', reading: { at: new Date().toISOString(), tookMs: 1, node: { memMb: 1, totalMb: 2, cpuPct: 1, cores: 8, sessionsMb: 1, limitMb: null }, sessions: [{ sessionId: 's-task', memMb: 1, cpuPct: 0, procs: 1 }] } });
    f.n1.send({ t: 'session', session: worker('idle') });
    await f.n1.heard();
    await f.me('POST', '/api/tasks/1/cancel');
    await f.w.tasks!.tick();
    await until('Fleet to ask for its stop', () => f.ended().length === 1);
    hold.length = 0;
    const done = await f.her<DoneUnderRule>('POST', '/api/cards', asks('End that worker?', 's-task'));
    assert.deepEqual([done.body.done, f.ended()], [true, ['s-task', 's-task']]);
    f.n1.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId: 's-task', accountId: 'a2', kind: 'session.exited', actor: 'system', data: { exitCode: 0, requested: true } } });
    f.n1.send({ t: 'session', session: worker('exited') });
    await f.n1.heard();
    await f.w.tasks!.tick();
    assert.deepEqual([f.w.db.tasks.owed(), f.log('audit.kill'), f.log('audit.rule.act').map((e) => [e.actor, e.sessionId])], [[], [], [['supervisor', 's-task']]]);
  } finally { await f.done(); }
});

test('H-10 AC-4: an act that moves money is refused on a card and so is its rule; one toward a person, without undo or with a login outside is asked, and offers no rule', async () => {
  const f = await fleet();
  try {
    const card = (kind: string) => { const { act: _act, ...rest } = asks(`Do this: ${kind}?`, ''); return { ...rest, act: { kind, option: 'end' } }; };
    assert.equal((await f.her('POST', '/api/cards', card('money'))).status, 403);
    for (const kind of ['message', 'irreversible', 'outside-login']) {
      const { body } = await f.her<AskedCard>('POST', '/api/cards', card(kind));
      assert.deepEqual([body.state, body.rule], ['open', 'refused'], kind);
      await f.me('POST', `/api/cards/${body.id}/answer`, { option: 'end' });
      assert.equal((await f.me('POST', `/api/cards/${body.id}/rule`, { grant: true, words: WORDS })).status, 409, kind);
    }
    assert.deepEqual([(await f.me('GET', '/api/rules')).body, f.log('audit.rule.grant')], [{ rules: [], offers: [] }, []]);
    assert.equal((await f.her('POST', '/api/cards', card('session.start'))).status, 400);
  } finally { await f.done(); }
});

test('H-10 AC-5: a rule without its limit is refused with the card, and nobody but Lysica drafts one', async () => {
  const f = await fleet();
  try {
    const card = asks('End w?', 's-n1');
    for (const wrong of [{ ...card, rule: {} }, { ...card, rule: { idleHours: 24, days: 30 } }, { ...card, act: undefined }, { ...card, act: { ...card.act, option: 'burn' } }]) assert.equal((await f.her('POST', '/api/cards', wrong)).status, 400, JSON.stringify(wrong));
    for (const mine of [card, { ...card, rule: undefined }]) assert.equal((await f.me('POST', '/api/cards', mine)).status, 400);
    assert.deepEqual((await f.me('GET', '/api/cards')).body, { cards: [] });
  } finally { await f.done(); }
});

test('H-10 AC-2: a worker into which a message of the owner\'s is on its way is asked about, however long that takes and whichever hub took it, until somebody says what became of it; and for as long where nobody can tell, or it was typed and not taken', async () => {
  const f = await fleet({ hold: ['session.marked'] });
  try {
    const rule = `/api/cards/${await f.heard(asks('End w?', 's-n1'), 'end')}/rule`;
    assert.equal((await f.me('POST', rule, { grant: true, words: WORDS })).status, 200);
    /** Why she had to ask, and the owner said yes to it, which she has heard. */
    const asked = async (session: string) => {
      const { id, uncovered } = (await f.her<AskedCard>('POST', '/api/cards', asks(`End ${session}?`, session))).body;
      await f.me('POST', `/api/cards/${id}/answer`, { option: 'end' });
      await until('her to hear the answer', () => f.w.cards!.get(id).told === 'told');
      return uncovered;
    };
    const done = async (session: string) => (await f.her<DoneUnderRule>('POST', '/api/cards', asks(`End ${session} by now?`, session))).body.done;
    const kept = f.w.db.state('prompts.marks', (v) => v as { at: number });
    // Its words may stand in the worker's prompt box still.
    for (const [mark, status, result] of [['typed', 200, { accepted: false }], ['unknown', 409, { unknown: true }]] as const) {
      const sent = f.me('POST', '/api/sessions/s2/prompt', { words: 'and the shop', mark });
      await until('its computer to be given it', () => f.n1.held.length === 1);
      f.n1.send({ t: 'rpc.result', id: f.n1.held.pop()!.id, ok: true, result });
      assert.deepEqual([(await sent).status, await asked('s2'), f.ended()], [status, 'in-use', []], mark);
      kept.set(mark, { ...kept.get(mark)!, at: Date.now() - MARK_LATE_MS });
    }
    const sent = f.me('POST', '/api/sessions/s2/prompt', { words: 'and the shop', mark: 'm1' });
    await until('its computer to be given it', () => f.n1.held.length === 1);
    assert.deepEqual([await asked('s2'), f.ended()], ['in-use', []]);
    f.n1.send({ t: 'rpc.result', id: f.n1.held[0].id, ok: true, result: { accepted: true } });
    assert.deepEqual([(await sent).status, await done('s2'), f.ended()], [200, true, ['s2']]);
    // One that the hub before this one took, which never said what became of it: its page sends it again for as long as it still goes in.
    const at = Date.now(), m2 = { session: 's-n1', at, words: 'x' };
    kept.set('m2', m2);
    assert.deepEqual([await asked('s-n1'), f.ended()], ['in-use', ['s2']]);
    kept.set('m2', { ...m2, at: at - MARK_LATE_MS });
    assert.deepEqual([await done('s-n1'), f.ended()], [true, ['s2', 's-n1']]);
  } finally { await f.done(); }
});

test('H-10: the owner starts a worker again that ended, beside others in its folder too; nobody else does, nor one that runs, or where a task is at work', async () => {
  const f = await fleet();
  try {
    const again = '/api/sessions/s-n1/start-again';
    assert.deepEqual([(await f.her('POST', again)).status, (await f.me('POST', again)).status, (await f.me('POST', '/api/sessions/her/start-again')).status], [403, 409, 400]);
    f.n1.session('exited');
    f.n1.session('idle', { id: 's4' });
    await f.n1.heard();
    const { folders } = f.w.tasks!, taskIn = folders.taskIn.bind(folders);
    folders.taskIn = (node, cwd) => (node === 'n1' && cwd === '/w' ? { id: 7 } as TaskInfo : undefined);
    const held = await f.me('POST', again);
    assert.deepEqual([held.status, held.body.error, f.n1.calls.some((c) => c.method === 'session.revive')], [409, 'task 7 is working in that folder', false]);
    folders.taskIn = taskIn;
    // s4 is at work in the same folder, as it was before the rule ended this one.
    const back = await f.me<SessionInfo>('POST', again);
    assert.deepEqual([back.status, back.body.state, f.n1.calls.filter((c) => c.method === 'session.revive').map((c) => c.params.sessionId), f.log('audit.start-again').map((e) => [e.actor, e.sessionId])], [200, 'spawning', ['s-n1'], [['human', 's-n1']]]);
  } finally { await f.done(); }
});

test('H-10 AC-1 AC-3: the owner\'s yes, their «Not now» and their taking back, sent twice by the browser, each count once and are told as given, whatever became of the rule in between', async () => {
  const f = await fleet();
  try {
    const card = async (n: string) => `/api/cards/${await f.heard(asks(`End ${n}?`, n), 'end')}/rule`;
    const grant = { grant: true, words: WORDS, mark: 'm1' }, given = (kind: string) => f.log(`audit.rule.${kind}`).map((e) => e.actor);
    const first = await card('s-n1'), rule = first.split('/')[3], back = `/api/rules/${rule}/take-back`;
    assert.equal((await f.me<Rules>('POST', first, grant)).body.rules.length, 1);
    assert.equal((await f.her('POST', back, { mark: 'm1' })).status, 403, 'only the owner has marks');
    assert.equal((await f.her('POST', back, {})).status, 200);
    const again = await f.me<Rules>('POST', first, grant);
    assert.deepEqual([again.status, again.body.rules, given('grant'), given('take-back')], [200, [], ['human'], ['supervisor']], 'told as given, and granted no second time');
    assert.deepEqual([(await f.me('POST', first, { ...grant, mark: 'm2' })).status, (await f.me('POST', first, { ...grant, grant: false })).status], [409, 409], 'another tap is another answer, and a mark is for one');

    const second = await card('s2'), next = `/api/rules/${second.split('/')[3]}/take-back`;
    assert.equal((await f.me<Rules>('POST', second, { ...grant, mark: 'm3' })).body.rules.length, 1);
    const taken = { status: 200, body: { rule: second.split('/')[3], takenBack: true, underWay: 0 } };
    assert.deepEqual([await f.me('POST', next, { mark: 'm4' }), await f.me('POST', next, { mark: 'm4' }), given('take-back')], [taken, taken, ['supervisor', 'human']]);

    f.n1.session('idle', { id: 's3', stateAt: new Date(Date.now() - 48 * HOUR).toISOString() });
    await f.n1.heard();
    const third = await card('s3'), no = { grant: false, mark: 'm5' };
    const said = [await f.me<Rules>('POST', third, no), await f.me<Rules>('POST', third, no)];
    assert.deepEqual([said.map((r) => [r.status, r.body.offers]), given('decline')], [[[200, []], [200, []]], ['human']]);
    // Refused, it stays so in the same words: the rule it was for reads otherwise by then.
    const wrong = { grant: true, words: 'any other', mark: 'm6' }, refused = await f.me('POST', third, wrong);
    assert.deepEqual([refused.status, await f.me('POST', third, wrong)], [409, refused]);
  } finally { await f.done(); }
});

test('H-10: «Start again» sent twice by the browser starts the worker once, and both are told so', async () => {
  const f = await fleet({ hold: ['session.revive'] }), again = '/api/sessions/s-n1/start-again', tap = { mark: 'm1' };
  try {
    f.n1.session('exited');
    await f.n1.heard();
    const both = [f.me<SessionInfo>('POST', again, tap), f.me<SessionInfo>('POST', again, tap)];
    await until('its computer to be asked', () => f.n1.held.length > 0);
    f.n1.send({ t: 'rpc.result', id: f.n1.held[0].id, ok: true, result: { id: 's-n1', nodeId: 'n1', accountId: 'a2', name: 'w', role: 'worker', state: 'spawning', cwd: '/w' } });
    f.n1.session('idle');
    await f.n1.heard();
    const later = await f.me<SessionInfo>('POST', again, tap);
    assert.deepEqual([(await Promise.all(both)).map((r) => r.status), later.status, later.body.id], [[200, 200], 200, 's-n1']);
    assert.deepEqual([f.n1.calls.filter((c) => c.method === 'session.revive').length, f.log('audit.start-again').length], [1, 1]);
  } finally { await f.done(); }
});

test('H-10: a start again that its computer refused is on record as one that failed', async () => {
  const f = await fleet({ refuse: { 'session.revive': 'account a2 needs login' } });
  try {
    f.n1.session('exited');
    await f.n1.heard();
    assert.equal((await f.me('POST', '/api/sessions/s-n1/start-again')).status, 400);
    assert.deepEqual(f.log('audit.start-again').map((e) => [e.actor, e.sessionId, e.data]), [['human', 's-n1', { failed: 'account a2 needs login' }]]);
  } finally { await f.done(); }
});
