// Her persona and the keeper (V-10): a renamed Lysica is the same session and the same conversation; an edit of the
// persona file reaches her between turns, never in one, and never gets lost when it lands while she is being started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, Persona } from '@fleet/protocol';
import { findLysica } from '../lysica/index.ts';
import { LYSICA_CURRENT } from './keeper.ts';
import { exitedLysica, launchedNow, stub } from './keeper.testkit.ts';

const charter = (c: { params: Record<string, unknown> } | undefined) => String(c?.params.appendSystemPrompt);

test('a persona with another name finds her existing session: revived in her conversation, never a second one', async () => {
  const t = stub({ persona: () => ({ name: 'Nova' }) });
  t.hub.sessions.set('old', exitedLysica());
  t.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'old', nodeId: 'n1' }));
  await t.keeper.wakeNow();
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => [c.method, c.params.sessionId]), [['session.revive', 'old']]);
  assert.match(charter(t.calls[0]), /You are Nova,/);
  assert.equal(findLysica(t.hub.sessions.values())?.id, 'old');
  // A first start keeps the session's own name too, so any release and any later persona still finds her.
  const fresh = stub({ persona: () => ({ name: 'Nova' }) });
  await fresh.keeper.wakeNow();
  assert.deepEqual([fresh.calls[0].method, fresh.calls[0].params.name], ['session.spawn', 'Lysica']);
});

test('an edited persona reaches her between turns, in the same conversation; a new voice restarts nothing', async () => {
  let persona: Persona = {};
  const t = stub({ persona: () => persona });
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  launchedNow(t, 'old');
  await t.keeper.settle();
  persona = { voice: 'Kore' };
  await t.keeper.settle();
  assert.equal(t.calls.length, 0, 'nothing she is launched with changed');
  persona = { name: 'Nova', style: 'Short.' };
  t.hub.sessions.set('old', { ...t.hub.sessions.get('old')!, state: 'busy' });
  await t.keeper.settle();
  assert.equal(t.calls.length, 0, 'never during a turn');
  t.hub.sessions.set('old', { ...t.hub.sessions.get('old')!, state: 'idle' });
  await t.keeper.settle();
  assert.match(t.hub.submitRefusal(t.hub.sessions.get('old')!) ?? '', /^Nova is restarting/);
  await t.keeper.settle();
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => [c.method, c.params.sessionId]), [['session.kill', 'old'], ['session.revive', 'old']]);
  assert.match(charter(t.calls[1]), /You are Nova,[^]*<style>\nShort\.\n<\/style>/);
  assert.equal(t.hub.submitRefusal(t.hub.sessions.get('old')!), null, 'she is back with it');
});

test('on a computer whose Claude Code is blocked (O-3), an edited persona waits: she is not stopped where she cannot come back', async () => {
  let persona: Persona = {};
  const t = stub({ persona: () => persona });
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  launchedNow(t, 'old');
  const n1 = t.hub.nodes.get('n1')!;
  t.hub.nodes.set('n1', { ...n1, claudeBlocked: 'Claude Code 3.0.0 is blocked' });
  persona = { name: 'Nova' };
  for (let i = 0; i < 3; i++) await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => c.method), [], 'nothing stopped');
  t.hub.nodes.set('n1', { ...n1, claudeBlocked: null });
  for (let i = 0; i < 3; i++) await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => [c.method, c.params.sessionId]), [['session.kill', 'old'], ['session.revive', 'old']]);
  assert.match(charter(t.calls[1]), /You are Nova,/);
});

test('an edit that lands while she is being started, revived or moved still reaches her afterwards', async () => {
  for (const how of ['session.spawn', 'session.revive', 'move'] as const) {
    let persona: Persona = {};
    const t = stub({ persona: () => persona });
    if (how !== 'session.spawn') t.hub.sessions.set('old', exitedLysica());
    const edit = () => { persona = { name: 'Nova' }; };
    if (how === 'move') {
      t.hub.accounts.set('a1', { ...t.hub.accounts.get('a1')!, status: 'depleted', depletedUntil: '2999-01-01T00:00:00Z' } as AccountInfo);
      t.hub.accounts.set('a2', { id: 'a2', nodeId: 'n1', name: 'spare', status: 'ready' } as AccountInfo);
      const relaunched = t.hub.relaunched;
      t.hub.relaunched = (s, launch) => { edit(); relaunched(s, launch); t.hub.sessions.set('old', { ...s, accountId: 'a2', state: 'idle' }); };
    } else {
      const rpc = t.hub.rpc;
      t.hub.rpc = async (n, m, p) => { const r = await rpc(n, m, p); if (m === how) edit(); return r; };
    }
    await t.keeper.wakeNow();
    if (how !== 'move') assert.equal(t.calls[0].method, how);
    assert.doesNotMatch(how === 'move' ? String(t.handoffs[0][2].appendSystemPrompt) : charter(t.calls[0]), /Nova/);
    // A new session stands at the folder question first: the owner lets her in, and she is idle.
    for (const s of t.hub.sessions.values()) if (s.state === 'gate') t.hub.sessions.set(s.id, { ...s, state: 'idle' });
    for (let i = 0; i < 3; i++) await t.keeper.settle();
    assert.match(charter(t.calls.findLast((c) => c.method === 'session.revive')), /You are Nova,/, how);
  }
});

test('a release note and an edited persona at once: she becomes who she now is first, and is told in the same session', async () => {
  let persona: Persona = {};
  const t = stub({ persona: () => persona });
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  launchedNow(t, 'old');
  persona = { name: 'Nova' };
  t.hub.news.live('b'.repeat(40), 'a'.repeat(40), { subjects: ['First change'], total: 1, dropped: 0 });
  for (let i = 0; i < 3; i++) await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => [c.method, c.params.sessionId]), [['session.kill', 'old'], ['session.revive', 'old'], ['session.submit', 'old']]);
  assert.match(charter(t.calls[1]), /You are Nova,/);
  assert.deepEqual(t.hub.news.untold(), []);
});
