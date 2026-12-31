// Which acts a standing rule covers (H-10), on a real hub and its file: whatever is not certain is asked, with why, the owner's no holds,
// and their yes is no no. What is offered, granted, counted and taken back: desk.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuleWhy } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noteRefusal } from '../fleet/index.ts';
import { DAY, desk, HOUR, LIMIT, refused } from './desk.testkit.ts';
import { RULES } from './rules.ts';

test('H-10 AC-2: whatever the rule does not cover for certain is asked, with why, and nothing is sent', async () => {
  const cases: Array<[RuleWhy, (w: ReturnType<typeof desk>) => void]> = [
    ['not-idle', (w) => w.session('s2', { stateAt: new Date(w.clock.t - 24 * HOUR + 1).toISOString() })],
    ['not-idle', (w) => w.session('s2', { stateAt: undefined })],
    ['not-idle', (w) => w.session('s2', { state: 'busy' })],
    ['not-idle', (w) => w.session('s2', { state: 'awaiting-permission' })],
    ['not-idle', (w) => w.session('s2', { state: 'gate', gate: 'other' })],
    // Its computer has told of it since in a way this hub cannot read (a hub back on an older release, say): what is known of it is old.
    ['not-idle', (w) => { const s = w.session('s2', { updatedAt: new Date(w.clock.t - 48 * HOUR).toISOString() }); w.hub.unread.take('n1', { id: s.id, updatedAt: new Date(w.clock.t).toISOString() }); }],
    ['not-idle', (w) => { w.session('s2', { updatedAt: new Date(w.clock.t).toISOString() }); w.hub.unread.take('n1', { id: 's2' }); }],
    // By its own clock, which is hours behind this hub's, it has done nothing for an hour less than the rule says; or that clock tells no time.
    ['not-idle', (w) => w.takes({ s1: 0, s2: 0 }, new Date(w.clock.t - 25 * HOUR).toISOString())],
    ['not-idle', (w) => w.takes({ s1: 0, s2: 0 }, 'soon')],
    // By this hub's clock it has not either, though by its computer's own, which is ahead, it has.
    ['not-idle', (w) => { w.session('s2', { stateAt: new Date(w.clock.t - 23 * HOUR).toISOString() }); w.takes({ s1: 0, s2: 0 }, new Date(w.clock.t + 2 * HOUR).toISOString()); }],
    ['running', (w) => w.takes({ s1: 0, s2: RULES.quietCpuPct + 1 })],
    ['running', (w) => w.takes({ s1: 0, s2: null })],
    ['running', (w) => w.takes({ s1: 0 })],
    ['running', (w) => w.hub.resources.gone('n1')],
    ['in-use', (w) => { w.hub.submitRefusal = () => 'she restarts'; }],
    ['in-use', (w) => w.hub.reported.delete('n1')],
    ['in-use', (w) => w.hub.audit('system', 'handoff', { sessionId: 's2', nodeId: 'n1' }, { from: 'a1', to: 'a2' })],
    ['task', (w) => { w.hub.db.tasks.bySession = () => ({ id: 1 }) as never; }],
    ['asked', (w) => w.waits.add('s2')],
    ['asked', (w) => { w.ask('c2', 's2'); }],
    ['asked', (w) => { w.ask('c2', 's2'); w.answer('c2', 'keep'); }],
  ];
  for (const [why, change] of cases) {
    const w = desk();
    try {
      w.granted();
      change(w);
      assert.deepEqual([await w.act('s2'), w.killed, w.log('rule.refused').map((e) => e.data)], [{ uncovered: why }, [], [{ rule: 'c1', why }]], String(change));
    } finally { w.done(); }
  }
});

test('H-10 AC-2: a move to another account that is over, or was another worker\'s, keeps nobody from the rule, nor does a word of its computer that could not be read before one that could', async () => {
  const w = desk();
  try {
    w.granted();
    w.session('s2', { updatedAt: new Date(w.clock.t - 47 * HOUR).toISOString() });
    w.hub.unread.take('n1', { id: 's2', updatedAt: new Date(w.clock.t - 48 * HOUR).toISOString() });
    w.hub.unread.take('n1', { id: 's1', updatedAt: new Date(w.clock.t).toISOString() });
    w.hub.audit('human', 'handoff', { sessionId: 's1', nodeId: 'n1' }, { from: 'a1', to: 'a2' });
    w.db.addEvent({ at: new Date(Date.now() - RULES.movingMs).toISOString(), kind: 'audit.handoff', actor: 'system', sessionId: 's2', nodeId: 'n1', accountId: 'a2', data: {} });
    assert.equal((await w.act('s2') as { done?: true }).done, true);
  } finally { w.done(); }
});

test('PLAN-ENDED, H-10 AC-2: a rule ends an idle worker also where Claude Code refuses its account for its plan and no other is free: that keeps notes out of it, and is nothing on its way there; what is on its way still has the owner asked', async () => {
  const w = desk(), depletedReason = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  try {
    w.granted();
    w.hub.accounts.set('a1', { id: 'a1', nodeId: 'n1', name: 'main', configDir: '/c/main', status: 'depleted', depletedUntil: null, depletedReason } as never);
    assert.match(noteRefusal(w.hub, w.hub.sessions.get('s2')!) ?? '', /^Claude Code refuses its account/);
    assert.deepEqual([await w.act('s2'), w.killed], [{ done: true, rule: 'c1', session: 's2', used: 1, perDay: 2 }, ['s2']]);
    w.hub.submitRefusal = () => 'a prompt of the owner\'s is on its way';
    assert.deepEqual([await w.act('s3'), w.killed], [{ uncovered: 'in-use' }, ['s2']]);
  } finally { w.done(); }
});

test('H-10 AC-2: another domain\'s worker is asked about, and one whose session is no worker, is gone or has ended is refused', async () => {
  const w = desk();
  try {
    w.granted();
    w.session('s2', { cwd: '/elsewhere' });
    assert.deepEqual([await w.act('s2'), w.killed], [{}, []]);
    w.session('her', { role: 'supervisor' });
    w.session('over', { state: 'exited' });
    for (const [id, status] of [['her', 400], ['gone', 404], ['over', 409]] as const) assert.equal((await refused(() => w.act(id)))[0], status, id);
    // Her say on the session is what it was: where she may not do it the owner is asked, and the owner typing there is no question.
    assert.deepEqual(await w.act('s1', () => { throw new HttpError(403, 'not granted'); }), { uncovered: 'not-allowed' });
    assert.deepEqual(w.log('rule.refused').map((e) => [e.sessionId, e.data]), [['s1', { rule: 'c1', why: 'not-allowed' }]]);
    assert.deepEqual(await refused(() => w.act('s1', () => { throw new HttpError(409, 'human is typing in this session'); })), [409, 'human is typing in this session']);
    assert.deepEqual([w.killed, w.log('audit.rule.act').length], [[], 0]);
  } finally { w.done(); }
});

test('H-10 AC-2: the owner\'s no about a worker holds as long as that worker is there, whatever became of the card they said it on', async () => {
  const cases: Array<[string, (w: ReturnType<typeof desk>) => void]> = [
    ['a month later', (w) => { w.ask('no', 's2'); w.answer('no', 'keep'); w.clock.t += 31 * DAY; }],
    ['its card forgotten', (w) => { w.ask('no', 's2'); w.answer('no', 'keep'); w.cards.delete('no'); }],
    ['nobody can say how its card ended', (w) => { w.ask('no', 's2'); w.cards.delete('no'); w.clock.t += 31 * DAY; }],
    ['asked without its act first', (w) => { w.ask('no', 's2'); w.db.state('rules.standing', (v) => v).delete('no'); assert.deepEqual(w.again('no', 's2'), { rule: 'not-taken' }); w.answer('no', 'keep'); }],
    ['asked for another worker first', (w) => { w.ask('no', 's3'); w.again('no', 's2'); w.again('no', 's2'); w.answer('no', 'keep'); }],
    ['on this very question, on a card that named no act', (w) => { w.ask('no', 's2'); w.db.state('rules.standing', (v) => v).delete('no'); w.answer('no', 'keep'); w.heed('no', 's2'); w.cards.delete('no'); }],
    ['on this very question, about another worker', (w) => { w.ask('no', 's3'); w.answer('no', 'keep'); w.heed('no', 's2'); w.heed('no', 's2'); }],
    ['on this very question, its options in other words then', (w) => { w.ask('no', 's2'); w.db.state('rules.standing', (v) => v).delete('no'); w.answer('no', 'end'); w.heed('no', 's2', 'End it now'); }],
    ['on this very question, the yes under the id of the no now', (w) => { w.ask('no', 's3'); w.answer('no', 'keep'); w.heed('no', 's2', 'Leave it'); }],
    ['on a card whose options were others', (w) => { w.ask('no', 's2'); w.db.state('rules.standing', (v) => v).delete('no'); w.again('no', 's2', ['options']); w.answer('no', 'end'); }],
    ['while this hub cannot read what its computer says of it', (w) => { w.ask('no', 's2'); w.answer('no', 'keep'); w.hub.unread.take('n1', { id: 's2', state: 'idle' } as never); w.hub.sessions.delete('s2'); w.clock.t += 40 * DAY; w.rules.tick(); w.hub.unread.forget('s2'); w.session('s2'); }],
    ['before its computer is back', (w) => { w.ask('no', 's2'); w.answer('no', 'keep'); w.hub.reported.delete('n1'); w.hub.sessions.delete('s2'); w.clock.t += 40 * DAY; w.rules.tick(); w.hub.reported.add('n1'); w.session('s2'); w.takes({ s2: 0 }); }],
  ];
  for (const [what, change] of cases) {
    const w = desk();
    try {
      w.granted('c1', { ...LIMIT, days: 90 });
      change(w);
      w.rules.tick();
      w.takes({ s1: 0, s2: 0 });
      assert.deepEqual([await w.act('s2'), w.killed], [{ uncovered: 'asked' }, []], what);
      assert.equal((await w.act('s1') as { done?: true }).done, true, `${what}: it says nothing about another`);
      for (const gone of ['s2', 's3']) w.hub.sessions.delete(gone);
      w.rules.tick();
      assert.deepEqual([...w.db.state('rules.standing', (v) => v).all().keys()], ['c1'], `${what}: with the workers it was about goes the record`);
    } finally { w.done(); }
  }
});

test('H-10 AC-2: the owner\'s yes to this very question is no no: the next worker she asks it for is ended under the rule, and nothing is kept of it', async () => {
  const w = desk();
  try {
    w.granted();
    w.ask('yes', 's3');
    w.answer('yes');
    for (const record of ['kept', 'spent']) {
      if (record === 'spent') w.db.state('rules.standing', (v) => v).delete('yes');
      w.heed('yes', 's2');
      assert.equal((w.db.state('rules.standing', (v) => v as { about: unknown[] }).get('yes')?.about ?? [0]).length, 1, record);
    }
    // What is no worker, or no act a rule may cover, is not written down: the request is refused or asked for that.
    w.answer('yes', 'keep');
    w.session('her', { role: 'supervisor' });
    for (const session of ['her', 'gone']) w.heed('yes', session);
    w.rules.heed(w.cards.get('yes')!, { kind: 'message', option: 'end' }, 'End it');
    assert.equal(w.db.state('rules.standing', (v) => v).get('yes'), null);
    assert.equal((await w.act('s2') as { done?: true }).done, true);
  } finally { w.done(); }
});
