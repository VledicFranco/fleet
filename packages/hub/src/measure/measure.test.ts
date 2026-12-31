// The owner's week (H-12): time looked at counted once, the counts by week, what of the supervisor's is an act,
// and Claude Code's questions, on the hub's own file and a registry the test writes.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { addDays, dayIn } from '../days.ts';
import { outcome, type Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { Measure, pageZone } from './index.ts';
import { isAct, merged, mondayOf, quarters, seconds, union } from './rules.ts';

/** A Tuesday, noon in UTC. */
const NOON = Date.parse('2026-12-22T12:00:00Z');
const MIN = 60_000, DAY = 86_400_000;

function desk(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-measure-'));
  let db = new Db(dir);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const clock = { now: NOON };
  const open = () => {
    const bus = new EventEmitter(), sessions = new Map<string, SessionInfo>();
    /** The cards whose asker has not heard the owner's answer yet, by their desk. */
    const waiting = new Set<string>();
    const measure = new Measure({ db, bus, sessions } as unknown as Hub, { now: () => clock.now, waits: (id) => waiting.has(id) });
    measure.start();
    measure.serve();
    const heard = (actor: FleetEvent['actor'], kind: string, data: Record<string, unknown> = {}, sessionId: string | null = null) => { const e: FleetEvent = { id: 1, at: '', kind, actor, sessionId, nodeId: null, accountId: null, data }; bus.emit('event', e); return e; };
    /** What was written down before it ran went through, or did not. */
    const ended = (e: FleetEvent, done = true) => outcome(e, async () => { if (!done) throw new Error('refused'); }).catch(() => undefined);
    const did = (...of: Parameters<typeof heard>) => ended(heard(...of));
    const session = (state: SessionInfo['state'], at?: string, id = 's1') => {
      sessions.set(id, { id, state, role: 'worker', pendingPermission: state === 'awaiting-permission' ? { tool: 'Bash', summary: 'ls', ...(at ? { at } : {}) } : null } as unknown as SessionInfo);
      bus.emit('changed');
    };
    const counts = () => { const { asked, answered, acts } = measure.read().week; return [asked, answered, acts]; };
    /** Lysica's session, and what it does. */
    const lysica = (id = 'l1', state: SessionInfo['state'] = 'idle') => sessions.set(id, { id, state, role: 'supervisor', pendingPermission: state === 'awaiting-permission' ? { tool: 'Bash', summary: 'ls', at: 't1' } : null } as unknown as SessionInfo);
    const prompt = (sentBy: string | null, ownerAnswer?: { card: string; option: string }, id = 'l1') => heard('system', 'hook.UserPromptSubmit', { prompt: 'p', sentBy, ...(ownerAnswer ? { ownerAnswer } : {}) }, id);
    const stop = (id = 'l1') => heard('system', 'hook.Stop', {}, id);
    /** Whether an act of hers now counts as one without a card. */
    const alone = () => { const was = measure.read().week; heard('supervisor', 'audit.spawn'); const now = measure.read().week; assert.equal(now.acts, was.acts + 1); return now.uncarded - was.uncarded === 1; };
    return { bus, sessions, measure, heard, ended, did, session, counts, db, waiting, lysica, prompt, stop, alone };
  };
  /** The hub's process ends, and another opens the same file. */
  const restart = () => { db.close(); db = new Db(dir); return open(); };
  return { clock, open, restart };
}

test('H-12 AC-5: two pages looked at in the same minute count that minute once, and each has it as its own', (t) => {
  const { measure } = desk(t).open();
  measure.looked({ zone: 'UTC', looked: [{ page: 'fleet', from: NOON - 3 * MIN, to: NOON - 2 * MIN }] });
  measure.looked({ zone: 'UTC', looked: [{ page: 'session', from: NOON - 3 * MIN, to: NOON - 2 * MIN }] });
  assert.deepEqual([measure.read().week.seconds, measure.read().week.pages], [60, { fleet: 60, session: 60 }]);
  // Half of it at once, and the same report again: an answer that was lost on its way.
  const half = { zone: 'UTC', looked: [{ page: 'session', from: NOON - 2.5 * MIN, to: NOON - 1.5 * MIN }] };
  measure.looked(half);
  measure.looked(half);
  assert.deepEqual([measure.read().week.seconds, measure.read().week.pages], [90, { fleet: 60, session: 90 }]);
});

test('H-12 AC-2: the time is by the owner\'s own week, also across midnight on Sunday, and last week\'s stays', (t) => {
  const d = desk(t), { measure } = d.open();
  // Monday begins 13 hours east of Greenwich at 11:00 on Sunday in UTC.
  const monday = Date.parse('2026-12-20T11:00:00Z');
  measure.looked({ zone: 'Etc/GMT-13', looked: [{ page: 'fleet', from: monday - 10 * MIN, to: monday + 5 * MIN }] });
  const { week, before } = measure.read();
  assert.deepEqual([week.from, week.seconds, before.from, before.seconds], ['2026-12-21', 300, '2026-12-14', 600]);
  d.clock.now += 7 * DAY;
  assert.deepEqual([measure.read().week.seconds, measure.read().before.seconds], [0, 300]);
});

test('where the owner is, for whoever else goes by their day: the zone their page last told, also after a restart, and null before any', (t) => {
  const d = desk(t), { measure, db } = d.open();
  assert.equal(pageZone(db), null);
  for (const zone of ['Etc/GMT-13', 'Etc/GMT+8']) { measure.looked({ zone, looked: [] }); assert.equal(pageZone(db), zone); }
  assert.equal(pageZone(d.restart().db), 'Etc/GMT+8');
});

test('H-12 AC-2: a report that is none is refused, and what a wrong clock says of a time to come or long ago counts nothing', (t) => {
  const { measure } = desk(t).open();
  const l = { page: 'fleet', from: NOON - MIN, to: NOON };
  for (const bad of [null, {}, { zone: 'UTC' }, { zone: 'Nowhere/None', looked: [l] }, { zone: 'UTC', looked: [{ ...l, to: l.from }] }, { zone: 'UTC', looked: [{ ...l, page: 'My notes' }] }, { zone: 'UTC', looked: [{ ...l, from: l.to - 2 * DAY }] }]) {
    assert.throws(() => measure.looked(bad), { status: 400 }, JSON.stringify(bad));
  }
  measure.looked({ zone: 'UTC', looked: [{ page: 'fleet', from: NOON + DAY, to: NOON + DAY + MIN }, { page: 'fleet', from: NOON - 90 * DAY, to: NOON - 90 * DAY + MIN }] });
  assert.equal(measure.read().week.seconds, 0);
  // A page Fleet does not have is looked at all the same, under one name however many there are.
  measure.looked({ zone: 'UTC', looked: ['constructor', 'aa', 'ab'].map((page) => ({ ...l, page })) });
  assert.deepEqual([measure.read().week.seconds, measure.read().week.pages], [60, { other: 60 }]);
});

test('H-12 AC-2: cards asked and answered, and the supervisor\'s acts, are counted by week and there after a restart', (t) => {
  const d = desk(t), a = d.open();
  a.heard('human', 'audit.card.create', { card: 'c1' });
  a.heard('human', 'audit.card.create', { card: 'c2' });
  a.heard('human', 'audit.card.answer', { card: 'c1' });
  a.heard('supervisor', 'audit.spawn');
  a.heard('supervisor', 'audit.prompt', { text: 'go' });
  a.heard('human', 'audit.prompt', { text: 'go' });
  a.heard('system', 'audit.card.told', { card: 'c1' });
  a.measure.looked({ zone: 'UTC', looked: [{ page: 'fleet', from: NOON - MIN, to: NOON }] });
  const was = a.measure.read();
  assert.deepEqual([a.counts(), was.week.seconds], [[2, 1, 2], 60]);
  const b = d.restart();
  assert.deepEqual(b.measure.read(), was);
  d.clock.now += 7 * DAY;
  b.heard('supervisor', 'audit.spawn');
  assert.deepEqual([b.counts(), b.measure.read().before.acts], [[0, 0, 1], 2]);
});

const answer = { card: 'c1', option: 'now' };

test('H-12 AC-2: acts of a turn that began with the owner\'s answer to a card are not without a card; those after her next prompt are', (t) => {
  const a = desk(t).open();
  a.lysica();
  a.prompt('human');
  assert.equal(a.alone(), true);
  a.stop();
  a.prompt('system', answer);
  assert.deepEqual([a.alone(), a.alone()], [false, false]);
  a.stop();
  assert.equal(a.alone(), false, 'what it left running acts on');
  a.prompt('system', { card: 'c2', option: 'now' });
  assert.equal(a.alone(), false, 'another answer');
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
  assert.deepEqual([a.measure.read().week.acts, a.measure.read().week.uncarded], [6, 2]);
});

test('H-12 AC-2: an answer holds from the owner\'s tap, before her note brings it, and also when the note went in with other words; one to a worker\'s card does not', (t) => {
  const a = desk(t).open();
  a.lysica();
  a.session('busy');
  a.heard('human', 'audit.card.answer', { card: 'w1' }, 's1');
  a.heard('human', 'audit.card.answer', { card: 'n1' });
  assert.equal(a.alone(), true, 'a worker\'s, and one asked for nobody');
  a.heard('human', 'audit.card.answer', { card: 'c1' }, 'l1');
  a.waiting.add('c1');
  assert.equal(a.alone(), false, 'her own tool reads it');
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), false, 'she has not been told');
  a.stop();
  a.prompt('system'); // the note and a message as one: no mark
  a.waiting.delete('c1');
  a.heard('system', 'audit.card.told', { card: 'c1' }, 'l1');
  assert.equal(a.alone(), false);
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
  a.heard('system', 'audit.card.told', { card: 'c1' }, 'l1'); // told late: it is over
  assert.equal(a.alone(), true);
});

test('H-12 AC-2: a prompt nobody sent, one of her own or one before her turn stopped does not end what an answer led to', (t) => {
  const a = desk(t).open();
  a.lysica();
  a.prompt('system', answer);
  a.prompt('human');
  assert.equal(a.alone(), false, 'in the middle of the turn, or after one that broke off');
  a.stop();
  for (const by of [null, 'supervisor']) { a.prompt(by); assert.equal(a.alone(), false, String(by)); a.stop(); }
  a.session('busy');
  a.prompt('human', undefined, 's1');
  assert.equal(a.alone(), false, 'a worker\'s prompt');
  a.prompt('human');
  assert.equal(a.alone(), true);
});

test('H-12 AC-2: a note of Fleet\'s about anything else, as that outside events wait (E-12), does not end what an answer led to; another answer does', (t) => {
  const a = desk(t).open();
  a.lysica();
  a.prompt('system', answer);
  a.stop();
  a.prompt('system');
  assert.equal(a.alone(), false, 'she is told of something else while she still works on it');
  a.stop();
  a.prompt('system', { card: 'c2', option: 'now' });
  assert.deepEqual([...a.db.state('measure.answers', String).all()], [['c2', 'taken']]);
});

test('H-12 AC-2: a hub that restarts in the middle of such a turn, her session that ends and the one that takes its place keep the answer; both hubs of a release know it', (t) => {
  const d = desk(t), a = d.open();
  a.lysica();
  a.prompt('system', answer);
  const b = d.restart(); // no session is known until her computer reports
  assert.equal(b.alone(), false);
  b.lysica('l1', 'exited');
  b.heard('system', 'session.exited', {}, 'l1');
  b.lysica('l2');
  b.heard('system', 'session.started', {}, 'l2');
  b.prompt('system', undefined, 'l2');
  assert.equal(b.alone(), false, 'it goes on with the work');
  const next = d.open();
  assert.equal(next.alone(), false);
  b.stop('l2');
  b.prompt('human', undefined, 'l2');
  assert.deepEqual([b.alone(), next.alone()], [true, true]);
});

test('H-12 AC-2: an act is judged as it is written down, not as it ends, and one that failed is none', async (t) => {
  const a = desk(t).open();
  a.lysica();
  const before = a.heard('supervisor', 'audit.handoff');
  a.prompt('system', answer);
  const during = a.heard('supervisor', 'audit.handoff'), failed = a.heard('supervisor', 'audit.handoff');
  const counts = () => { const { acts, uncarded } = a.measure.read().week; return [acts, uncarded]; };
  await a.ended(before);
  assert.deepEqual(counts(), [1, 1], 'begun before the answer');
  a.stop();
  a.prompt('human');
  await a.ended(during);
  await a.ended(failed, false);
  assert.deepEqual(counts(), [2, 1], 'begun for the answer');
});

test('H-12 AC-2 AC-6: what she does after a question the owner answered in her own session is not without a card; after a worker\'s it is', (t) => {
  const a = desk(t).open();
  a.session('awaiting-permission', 't1');
  a.session('busy');
  assert.equal(a.alone(), true);
  a.lysica('l1', 'awaiting-permission');
  a.bus.emit('changed');
  a.lysica('l1', 'busy');
  a.bus.emit('changed');
  assert.equal(a.alone(), false);
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
});

test('H-12 AC-2: an answer whose telling could not be written down holds until her next turn stopped and the prompt after it, not for good', (t) => {
  const a = desk(t).open();
  a.lysica();
  a.waiting.add('c1');
  a.heard('human', 'audit.card.answer', { card: 'c1' }, 'l1');
  a.waiting.delete('c1');
  const said = t.mock.method(console, 'error', () => undefined), full = t.mock.method(a.db, 'state', () => { throw new Error('disk full'); });
  a.prompt('system', answer);
  a.heard('system', 'audit.card.told', { card: 'c1' }, 'l1');
  full.mock.restore();
  assert.equal(said.mock.callCount(), 2);
  assert.equal(a.alone(), false);
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
});

test('H-12 AC-2 AC-6: a question of hers holds again once the owner answered it, though a turn ended while it was open; a folder\'s trust they gave her session holds too', (t) => {
  const a = desk(t).open();
  a.lysica('l1', 'awaiting-permission');
  a.bus.emit('changed');
  a.stop(); // an agent of hers asks beside it
  a.prompt('human');
  a.lysica('l1', 'busy');
  a.bus.emit('changed');
  assert.equal(a.alone(), false);
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
  a.heard('human', 'audit.trust', {}, 's1');
  assert.equal(a.alone(), true, 'a worker\'s');
  a.heard('human', 'audit.trust', {}, 'l1');
  assert.equal(a.alone(), false);
});

test('H-12 AC-2: a question of hers holds again from the owner\'s answer also when her session is idle after it, as her own turn had stopped beside it', (t) => {
  const a = desk(t).open();
  a.lysica('l1', 'awaiting-permission');
  a.bus.emit('changed');
  a.stop(); // an agent of hers asks beside it
  a.prompt('human');
  assert.equal(a.alone(), true, 'what it held from when it was asked is over');
  a.lysica('l1', 'idle');
  a.bus.emit('changed');
  assert.deepEqual(a.counts().slice(0, 2), [1, 1]);
  assert.equal(a.alone(), false);
  a.stop();
  a.prompt('human');
  assert.equal(a.alone(), true);
});

test('H-12 AC-2: a week counted before acts without a card were told apart has none known to be, and goes on from there', (t) => {
  const d = desk(t), a = d.open();
  a.db.state('measure.weeks', (v) => v).set('2026-12-21', { asked: 3, answered: 2, acts: 9, later: 'kept' });
  const { asked, answered, acts, uncarded } = a.measure.read().week;
  assert.deepEqual([asked, answered, acts, uncarded], [3, 2, 9, 0]);
  a.heard('supervisor', 'audit.spawn');
  assert.deepEqual(a.db.state('measure.weeks', (v) => v).get('2026-12-21'), { asked: 3, answered: 2, acts: 10, uncarded: 1, later: 'kept' });
});

test('H-12 AC-2: two hubs of a release count on one file, and neither writes over the other', (t) => {
  const d = desk(t), old = d.open(), next = d.open();
  old.heard('supervisor', 'audit.spawn');
  next.heard('supervisor', 'audit.spawn');
  old.measure.standby();
  old.heard('supervisor', 'audit.kill'); // an act under way as it was replaced
  old.session('awaiting-permission', 't1'); // what sessions ask is the new one's to say
  assert.deepEqual([old.counts(), next.counts()], [[0, 0, 3], [0, 0, 3]]);
});

test('H-12 AC-2: an act is what the supervisor did, not what she asked, read, noted or failed at, nor the secrets beside a session she started', () => {
  const by = (kind: string, data: Record<string, unknown> = {}, actor: FleetEvent['actor'] = 'supervisor') => isAct({ kind, actor, data });
  for (const kind of ['audit.spawn', 'audit.kill', 'audit.prompt', 'audit.answer', 'audit.handoff', 'audit.task', 'audit.lysica.image', 'audit.rule.act', 'audit.some.new.act']) assert.equal(by(kind), true, kind);
  for (const kind of ['audit.gate.shadow', 'audit.card.create', 'audit.suggest', 'audit.memory.remember', 'audit.idle.leave', 'audit.preference.link', 'audit.workstream.create', 'audit.lysica.look', 'audit.lysica.ask', 'audit.browser.look', 'audit.vault.read', 'audit.vault.grant', 'audit.plugin.read', 'audit.rule.take-back', 'session.state']) assert.equal(by(kind), false, kind);
  assert.deepEqual([by('audit.kill', { failed: 'away' }), by('audit.prompt', { refused: 'busy' }), by('audit.answer.refused', { answer: 1, choice: 1, refused: 'It asks for nothing now' })], [false, false, false]);
  assert.deepEqual([by('audit.plugin.tool', { effect: 'write' }), by('audit.plugin.tool', { effect: 'read' })], [true, false]);
  assert.deepEqual([by('audit.event.triage', { outcome: 'dismissed' }), by('audit.event.triage', { outcome: 'carded' })], [true, false]);
  assert.deepEqual([by('audit.spawn', {}, 'human'), by('audit.spawn', {}, 'system')], [false, false]);
  // What a computer tells of a login that changed is nobody's act, whoever moved the session (ADR-036).
  for (const kind of ['session.login.changed', 'account.login.changed']) for (const actor of ['system', 'supervisor'] as const) assert.equal(by(kind, { account: 'main' }, actor), false, kind);
});

test('H-10 AC-6: an act under a standing rule counts as hers once it went through, and not when it failed', async (t) => {
  const a = desk(t).open();
  const act = (used: number) => a.heard('supervisor', 'audit.rule.act', { rule: 'c1', used, perDay: 5 }, 's1');
  const under = act(1);
  assert.deepEqual(a.counts(), [0, 0, 0], 'it is not known yet');
  await a.ended(under);
  assert.deepEqual(a.counts(), [0, 0, 1]);
  await a.ended(act(2), false);
  assert.deepEqual(a.counts(), [0, 0, 1]);
});

test('H-12 AC-6: a question of Claude Code\'s counts as a card asked, once however often it is told, and as answered when its session goes on', (t) => {
  const d = desk(t), a = d.open();
  a.session('awaiting-permission', 't1');
  a.session('awaiting-permission', 't1');
  assert.deepEqual(a.counts(), [1, 0, 0]);
  const b = d.restart(); // and its computer says the same question again
  b.session('awaiting-permission', 't1');
  assert.deepEqual(b.counts(), [1, 0, 0]);
  // Agents that ask side by side: the card goes from one to the other and back.
  b.session('awaiting-permission', 't2');
  b.session('awaiting-permission', 't1');
  assert.deepEqual(b.counts(), [2, 0, 0]);
  b.session('busy');
  assert.deepEqual(b.counts(), [2, 2, 0]);
  // From a node that says no time, and one nobody answered: its session was stopped, or removed.
  b.session('awaiting-permission');
  b.session('exited');
  b.session('awaiting-permission', 't3', 's2');
  b.sessions.delete('s2');
  b.bus.emit('changed');
  assert.deepEqual(b.counts(), [4, 2, 0]);
});

test('H-12 AC-6: a question the supervisor answered did not need the owner; one she tried and the owner answered did', async (t) => {
  const a = desk(t).open();
  a.session('awaiting-permission', 't1');
  await a.did('supervisor', 'audit.answer', { choice: 1 }, 's1');
  a.session('busy');
  assert.deepEqual(a.counts(), [0, 0, 1]);
  a.session('awaiting-permission', 't2');
  await a.did('supervisor', 'audit.answer', { choice: 1 }, 's1');
  await a.did('human', 'audit.answer', { choice: 3 }, 's1');
  a.session('idle');
  assert.deepEqual(a.counts(), [1, 1, 2]);
});

test('H-12 AC-6: her answer that was refused leaves the question the owner\'s; one that went through is hers, also when the session went on before it was told', async (t) => {
  const a = desk(t).open();
  a.session('awaiting-permission', 't1');
  await a.ended(a.heard('supervisor', 'audit.answer', { choice: 1 }, 's1'), false);
  a.session('busy');
  assert.deepEqual(a.counts(), [1, 1, 0]);
  for (const [at, done, counts] of [['t2', true, [1, 1, 1]], ['t3', false, [2, 2, 1]]] as const) {
    a.session('awaiting-permission', at);
    const e = a.heard('supervisor', 'audit.answer', { choice: 1 }, 's1');
    a.session('busy');
    await a.ended(e, done);
    assert.deepEqual(a.counts(), counts, at);
  }
});

test('H-12 AC-6: the owner\'s keys in the terminal take a question back that she answered, and keys that answer nothing do not', async (t) => {
  const a = desk(t).open();
  for (const [at, keys, counts] of [['t1', '\x1b[B', [0, 0, 1]], ['t2', '1', [1, 1, 2]]] as const) {
    a.session('awaiting-permission', at);
    await a.did('supervisor', 'audit.answer', { choice: 1 }, 's1');
    a.bus.emit('typed', 's1', keys);
    a.session('busy');
    assert.deepEqual(a.counts(), counts, at);
  }
});

test('H-12 AC-5: a report is worked on by the time in it, not by how often it says it, and one stretch is an hour at most', (t) => {
  const { measure } = desk(t).open(), H = 60 * MIN;
  const days = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts');
  measure.looked({ zone: 'UTC', looked: Array.from({ length: 1000 }, () => ({ page: 'fleet', from: NOON - H, to: NOON })) });
  assert.ok(days.mock.callCount() <= 10, `${days.mock.callCount()} pieces for one hour`);
  assert.equal(measure.read().week.seconds, 3600);
  assert.throws(() => measure.looked({ zone: 'UTC', looked: [{ page: 'fleet', from: NOON - H - 1, to: NOON }] }), { status: 400 });
  // The most a report can hold: a thousand hours, none of them twice.
  const before = process.cpuUsage(); // its own work: a busy computer adds nothing to it
  measure.looked({ zone: 'UTC', looked: Array.from({ length: 1000 }, (_, i) => ({ page: 'fleet', from: NOON - (i + 1) * H, to: NOON - i * H })) });
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 10_000_000, `${Math.round((user + system) / 1000)} ms`);
  assert.deepEqual([...merged([{ page: 'fleet', from: 5, to: 9 }, { page: 'list', from: 0, to: 20 }, { page: 'fleet', from: 8, to: 12 }], [6, 11])], [['fleet', [[6, 11]]], ['list', [[6, 11]]]]);
});

test('H-12 AC-6: a folder\'s trust counts when the owner answered it: Fleet answers some of them itself', (t) => {
  const a = desk(t).open();
  a.heard('human', 'audit.trust', {}, 's1');
  a.heard('system', 'audit.lysica.trust', {}, 's1');
  assert.deepEqual(a.counts(), [1, 1, 0]);
});

test('H-12 AC-2: a count that cannot be written never throws into who made the event', (t) => {
  const a = desk(t).open(), said = t.mock.method(console, 'error', () => undefined);
  t.mock.method(a.db, 'atomic', () => { throw new Error('disk full'); });
  a.heard('supervisor', 'audit.spawn');
  a.session('awaiting-permission', 't1');
  assert.equal(said.mock.callCount(), 2);
});

test('H-12 AC-2: weeks begin on Monday, across a year too, and a stretch is cut where a day of any zone can begin', () => {
  assert.deepEqual(['2026-12-21', '2026-12-27', '2027-01-01', '2028-03-01'].map(mondayOf), ['2026-12-21', '2026-12-21', '2026-12-28', '2028-02-28']);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dayIn('+05:45')(Date.parse('2026-12-21T18:15:00Z')), '2026-12-22');
  assert.deepEqual(quarters([899_000, 1_801_000]), [[899_000, 900_000], [900_000, 1_800_000], [1_800_000, 1_801_000]]);
  assert.deepEqual(quarters([5, 5]), []);
  assert.deepEqual(union([[5, 9], [0, 2], [2, 3], [6, 7]]), [[0, 3], [5, 9]]);
  assert.equal(seconds([[0, 1500], [1000, 2400]]), 2);
});
