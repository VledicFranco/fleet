// The keeper across a release (ADR-006): a hub on standby leaves her to the hub with the port, and a node that resumed
// her with the charter it saved has her restarted between turns, with the current one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LYSICA_LAUNCHED } from './keeper.ts';
import { exitedLysica, stub } from './keeper.testkit.ts';

test('a hub handing over to a newer release (ADR-006) leaves Lysica to the hub that has the port', async () => {
  const t = stub();
  (t.hub as unknown as { handingOver: boolean }).handingOver = true;
  await t.keeper.wakeNow();
  assert.equal(t.calls.length, 0, 'a hub on standby starts no Lysica: the active hub, on the same database, may be starting her');
  (t.hub as unknown as { handingOver: boolean }).handingOver = false;
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn']);
});

test('a node that resumed her after its release (ADR-006) with an older charter: restarted between turns, revived with the current one', async () => {
  const t = stub();
  t.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'busy' });
  // What the hub gave her before the release: same session, another launch.
  t.settings.set(LYSICA_LAUNCHED, JSON.stringify({ id: 'her', fp: 'older-charter' }));
  await t.keeper.settle();
  assert.equal(t.calls.length, 0, 'mid-turn: left alone');
  t.hub.sessions.set('her', { ...t.hub.sessions.get('her')!, state: 'idle' });
  t.hub.humanIsActive = (id: string) => id === 'her';
  await t.keeper.settle();
  assert.equal(t.calls.length, 0, 'the owner typing into her: left alone');
  t.hub.humanIsActive = () => false;
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill']);
  assert.ok(t.audits.includes('lysica.refresh'));
  // Her process exits as asked; the next step revives the same conversation with what she is launched with now.
  t.hub.sessions.set('her', { ...t.hub.sessions.get('her')!, state: 'exited' });
  await t.keeper.settle();
  const revive = t.calls.at(-1)!;
  assert.equal(revive.method, 'session.revive');
  assert.equal(revive.params.sessionId, 'her');
  assert.match(String(revive.params.appendSystemPrompt), /Memory:/);
  // Recorded: once she runs again, no further restart.
  await t.keeper.settle();
  assert.equal(t.calls.filter((c) => c.method === 'session.kill').length, 1);
});
