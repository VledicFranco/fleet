// The keeper across a release (ADR-006): a hub on standby leaves her to the hub with the port, and a node that resumed
// her with the charter it saved has her restarted between turns, with the current one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../errors.ts';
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

/** Her session `her`, idle, last launched by this hub with something older. */
function staleHer(t: ReturnType<typeof stub>) {
  t.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'idle' });
  t.settings.set(LYSICA_LAUNCHED, JSON.stringify({ id: 'her', fp: 'older-charter' }));
}
const kills = (t: ReturnType<typeof stub>) => t.calls.filter((c) => c.method === 'session.kill').length;

test('the restart waits until she has sat idle for the quiet time; going busy meanwhile starts the wait again', async () => {
  const t = stub({ refreshQuietMs: 60_000 });
  staleHer(t);
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const real = Date.now;
  Date.now = () => clock.now;
  try {
    await t.keeper.settle();
    assert.equal(kills(t), 0, 'just idle: not yet');
    clock.now += 30_000;
    t.hub.sessions.set('her', { ...t.hub.sessions.get('her')!, state: 'busy' });
    await t.keeper.settle();
    t.hub.sessions.set('her', { ...t.hub.sessions.get('her')!, state: 'idle' });
    clock.now += 40_000;
    await t.keeper.settle(); // idle seen again: the quiet time counts from here (a turn ran in between)
    clock.now += 50_000;
    await t.keeper.settle();
    assert.equal(kills(t), 0, 'idle for 50 s since the turn');
    clock.now += 10_000;
    await t.keeper.settle();
    assert.equal(kills(t), 1, 'idle for the whole quiet time: restarted');
  } finally { Date.now = real; }
});

test('no restart while a rotation\'s resume prompt waits for her, nor while her computer updates or restarts into a release', async () => {
  const t = stub();
  staleHer(t);
  t.hub.pendingResume.add('her');
  await t.keeper.settle();
  t.hub.pendingResume.clear();
  t.hub.releases.updating = (id: string) => (id === 'n1' ? 'a'.repeat(40) : null);
  await t.keeper.settle();
  t.hub.releases.updating = () => null;
  t.hub.releases.restarting = () => ['n1'];
  await t.keeper.settle();
  assert.equal(kills(t), 0);
  t.hub.releases.restarting = () => [];
  await t.keeper.settle();
  assert.equal(kills(t), 1);
});

test('no restart while a note of Fleet\'s is being typed to her: she would lose the answer to her card', async () => {
  const t = stub();
  staleHer(t);
  t.hub.telling.set('her', Promise.resolve());
  await t.keeper.settle();
  assert.equal(kills(t), 0);
  t.hub.telling.delete('her');
  await t.keeper.settle();
  assert.equal(kills(t), 1);
});

test('while she restarts for her charter a prompt to her is refused with a reason; once she is back it is taken', async () => {
  const t = stub();
  staleHer(t);
  await t.keeper.settle();
  assert.equal(kills(t), 1);
  const her = () => t.hub.sessions.get('her')!;
  assert.match(String(t.hub.submitRefusal(her())), /restarting to take her current charter/);
  assert.equal(t.hub.submitRefusal({ ...her(), id: 'worker' }), null, 'other sessions are not held');
  t.hub.sessions.set('her', { ...her(), state: 'exited' });
  assert.match(String(t.hub.submitRefusal(her())), /restarting/, 'down: refused');
  await t.keeper.settle(); // revived with the current launch (the stub answers idle)
  assert.equal(t.hub.submitRefusal(her()), null, 'idle with the current launch: taken at once, before the keeper\'s next step');
});

test('a handoff records her launch only once it succeeded: a refused one leaves her due for the restart', async () => {
  const t = stub({ failHandoff: 'node refused' });
  t.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'idle' });
  t.settings.set(LYSICA_LAUNCHED, JSON.stringify({ id: 'her', fp: 'older-charter' }));
  await assert.rejects(t.hub.handoff('her', 'a2'));
  assert.equal(JSON.parse(t.settings.get(LYSICA_LAUNCHED)!).fp, 'older-charter');
});

test('her computer said it is updating but is still linked: the offline grace applies as usual (no open-ended wait)', async () => {
  const t = stub();
  t.hub.releases.updating = () => 'a'.repeat(40); // asked, building or draining: not restarting
  t.hub.nodes.set('n1', { ...t.hub.nodes.get('n1')!, online: false, lastSeen: new Date(Date.now() - 10 * 60_000).toISOString() });
  t.hub.nodes.set('n2', { id: 'n2', name: 'laptop', online: true, roots: ['/l'], lastSeen: new Date().toISOString() } as never);
  t.hub.reported.add('n2');
  t.hub.accounts.set('a2', { id: 'a2', nodeId: 'n2', name: 'spare', status: 'ready' } as never);
  t.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'idle' });
  await t.keeper.settle();
  assert.equal(t.calls.at(-1)?.method, 'session.spawn', 'away ten minutes without saying it restarts: she starts elsewhere');
  const r = stub();
  r.hub.releases.restarting = () => ['n1'];
  r.hub.nodes.set('n1', { ...r.hub.nodes.get('n1')!, online: false, lastSeen: new Date(Date.now() - 10 * 60_000).toISOString() });
  r.hub.nodes.set('n2', { id: 'n2', name: 'laptop', online: true, roots: ['/l'], lastSeen: new Date().toISOString() } as never);
  r.hub.reported.add('n2');
  r.hub.accounts.set('a2', { id: 'a2', nodeId: 'n2', name: 'spare', status: 'ready' } as never);
  r.hub.sessions.set('her', { ...exitedLysica(), id: 'her', state: 'idle' });
  await r.keeper.settle();
  assert.equal(r.calls.length, 0, 'it said it restarts into a release: waited for');
});

test('a stop for the charter whose outcome is unknown keeps prompts held; one the node refused releases them at once', async () => {
  const unknown = stub({ failKill: new HttpError(504, 'node rpc session.kill timed out') });
  staleHer(unknown);
  await unknown.keeper.settle();
  assert.match(String(unknown.hub.submitRefusal(unknown.hub.sessions.get('her')!)), /restarting/, 'she may be going down');
  const refused = stub({ failKill: new HttpError(409, 'no', true) });
  staleHer(refused);
  await refused.keeper.settle();
  assert.equal(refused.hub.submitRefusal(refused.hub.sessions.get('her')!), null, 'the node did nothing: she runs on');
});
