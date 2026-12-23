import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo, VaultEntry } from '@fleet/protocol';
import { browserAsked, grantRefusal, heldSecretsRefusal, profileHolder, profileKey, profileRefusal, profilesUsed, relaunchRefusal, secretsAsked } from './index.ts';

type S = Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser'>;
const s = (id: string, nodeId: string, state: SessionInfo['state'], profile?: string | null): S => ({ id, nodeId, state, browser: profile === undefined ? undefined : { profile } });
const entry = (name: string, agents: boolean): VaultEntry => ({ name, note: '', agents, updatedAt: '' });

test('a browser profile is held by a live session on the same node; an isolated one never is', () => {
  const sessions = [s('a', 'n1', 'idle', 'wa'), s('b', 'n1', 'exited', 'gmail'), s('c', 'n2', 'busy', 'gmail'), s('d', 'n1', 'idle', null), s('e', 'n1', 'idle')];
  assert.equal(profileHolder(sessions, 'n1', 'wa'), 'a');
  assert.equal(profileHolder(sessions, 'n1', 'gmail'), null, 'its holder on n1 exited; n2\'s does not count');
  assert.equal(profileHolder(sessions, 'n2', 'gmail'), 'c');
  assert.equal(profileHolder(sessions, 'n2', 'wa'), null);
  assert.equal(profileHolder(sessions, 'n1', null), null);
  assert.equal(profileHolder(sessions, 'n1', 'wa', 'a'), null, 'a session relaunched with its own profile');
  for (const same of ['WA', 'Wa', 'wa.', 'wa..']) assert.equal(profileHolder(sessions, 'n1', same), 'a', `${same} is the same folder as wa on Windows and macOS`);
});

test('the profiles sessions have used: one per node and name, with a live holder if any', () => {
  const used = profilesUsed([s('a', 'n1', 'exited', 'wa'), s('b', 'n1', 'idle', 'wa'), s('c', 'n2', 'exited', 'wa'), s('d', 'n1', 'idle', null)]);
  assert.deepEqual(used, [{ nodeId: 'n1', name: 'wa', inUse: 'b', agents: false }, { nodeId: 'n2', name: 'wa', inUse: null, agents: false }]);
  // With the hub's records: a recorded profile is listed with its flag even when no session it knows used it; a record
  // matches a session's profile case-folded.
  const recorded = profilesUsed([s('a', 'n1', 'idle', 'WA')], [{ nodeId: 'n1', name: 'wa', agents: true }, { nodeId: 'n2', name: 'gmail', agents: false }]);
  assert.deepEqual(recorded, [{ nodeId: 'n1', name: 'wa', inUse: 'a', agents: true }, { nodeId: 'n2', name: 'gmail', inUse: null, agents: false }]);
});

test('a browser for the supervisor: isolated always; a named profile only one on record that the owner opened to agents', () => {
  const open = { nodeId: 'n1', name: 'wa', agents: true };
  const closed = { nodeId: 'n1', name: 'gmail', agents: false };
  assert.equal(profileRefusal('supervisor', null, null, 'Lysica'), null, 'an isolated browser keeps nothing');
  assert.equal(profileRefusal('supervisor', 'wa', open, 'Lysica'), null);
  assert.equal(profileRefusal('supervisor', 'gmail', closed, 'Lysica')?.status, 403);
  assert.match(profileRefusal('supervisor', 'gmail', closed, 'Lysica')!.error, /has not opened the browser profile gmail to agents/);
  assert.equal(profileRefusal('supervisor', 'nope', null, 'Lysica')?.status, 403, 'a profile the hub has no record of');
  assert.equal(profileRefusal('system', 'gmail', closed, 'Lysica')?.status, 403, 'only the owner bypasses it');
  for (const [p, rec] of [['gmail', closed], ['nope', null], ['wa', open]] as const) assert.equal(profileRefusal('human', p, rec, 'Lysica'), null, 'the owner any');
});

test('a grant: each secret exists (400); the supervisor only those open to agents (403); the owner any', () => {
  const entries = [entry('OPEN', true), entry('CLOSED', false)];
  assert.equal(grantRefusal('human', ['OPEN', 'CLOSED'], entries), null);
  assert.equal(grantRefusal('supervisor', ['OPEN'], entries), null);
  assert.deepEqual(grantRefusal('supervisor', ['OPEN', 'CLOSED'], entries), { status: 403, error: 'only the owner can grant a secret closed to agents: CLOSED' });
  assert.equal(grantRefusal('human', ['GONE'], entries)?.status, 400);
  assert.equal(grantRefusal('supervisor', ['GONE', 'CLOSED'], entries)?.status, 400, 'an unknown name first');
});

test('what is kept for a plugin is granted to no session, not even by the owner (403)', () => {
  const entries = ['plugin.c1.token', 'plugin-key.c1', 'plugins'].map((n) => entry(n, true));
  for (const name of ['plugin.c1.token', 'plugin-key.c1']) {
    for (const actor of ['human', 'supervisor'] as const) assert.equal(grantRefusal(actor, ['plugins', name], entries)?.status, 403, `${actor} ${name}`);
  }
  assert.equal(grantRefusal('human', ['plugins'], entries), null, 'a name that only looks like one is the owner\'s');
});

test('a tampered secret is granted to no one, the owner included, until the owner replaces it (409)', () => {
  const entries = [entry('OPEN', true), { ...entry('BENT', true), tampered: true as const }, { ...entry('BENT_CLOSED', false), tampered: true as const }];
  for (const actor of ['human', 'supervisor'] as const) {
    assert.deepEqual(grantRefusal(actor, ['OPEN', 'BENT'], entries), { status: 409, error: 'a secret was changed outside Fleet and reads nothing until the owner replaces it: BENT' }, actor);
  }
  assert.equal(grantRefusal('supervisor', ['BENT_CLOSED'], entries)?.status, 409, 'tampered is said before closed');
  assert.equal(grantRefusal('human', ['GONE', 'BENT'], entries)?.status, 400, 'an unknown name first');
  assert.equal(grantRefusal('human', ['OPEN'], entries), null);
});

test('what a spawn asks: secrets a list of names (deduplicated), browser {profile: name|null}', () => {
  assert.deepEqual(secretsAsked(undefined), { names: [] });
  assert.deepEqual(secretsAsked(['A', 'B', 'A']), { names: ['A', 'B'] });
  for (const bad of ['A', [1], ['../x'], {}]) assert.equal('status' in secretsAsked(bad), true, JSON.stringify(bad));
  assert.deepEqual(browserAsked(undefined), { browser: undefined });
  assert.deepEqual(browserAsked({ profile: null }), { browser: { profile: null } });
  assert.deepEqual(browserAsked({ profile: 'wa', extra: 1 }), { browser: { profile: 'wa' } });
  for (const bad of [{}, { profile: 'a/b' }, 'wa', { profile: 3 }]) assert.equal('status' in browserAsked(bad), true, JSON.stringify(bad));
});

test("a relaunch on a profile: the owner always; Lysica only one open to agents; the hub only the owner's choice or an open one", () => {
  const open = { nodeId: 'n1', name: 'wa', agents: true };
  const closed = { nodeId: 'n1', name: 'gmail', agents: false };
  for (const by of ['human', 'supervisor', null] as const) {
    assert.equal(relaunchRefusal('human', by, 'gmail', closed, 'Lysica'), null, 'the owner may relaunch any');
    assert.equal(relaunchRefusal('system', by, null, null, 'Lysica'), null, 'an isolated browser keeps nothing');
    assert.equal(relaunchRefusal('supervisor', by, 'gmail', closed, 'Lysica')?.status, 403, 'Lysica: closed, whoever chose it');
    assert.equal(relaunchRefusal('supervisor', by, 'wa', open, 'Lysica'), null);
    assert.equal(relaunchRefusal('system', by, 'wa', open, 'Lysica'), null, 'open: the hub may rotate it');
  }
  assert.equal(relaunchRefusal('system', 'human', 'gmail', closed, 'Lysica'), null, "the owner chose it: rotation keeps the owner's choice");
  const lysicas = relaunchRefusal('system', 'supervisor', 'gmail', closed, 'Lysica');
  assert.equal(lysicas?.status, 403, 'Lysica chose it and the owner closed it: not started again there');
  assert.match(lysicas!.error, /Lysica chose this session's browser profile gmail, which the owner has not opened to agents/);
  assert.equal(relaunchRefusal('system', null, 'gmail', closed, 'Lysica')?.status, 403, 'no record of who chose it: fails closed');
  assert.equal(relaunchRefusal('system', 'supervisor', 'gone', null, 'Lysica')?.status, 403, 'no record of the profile');
});

test('a supervisor relaunch of a session holding a secret closed to agents is refused; a deleted name is not held', () => {
  const entries = [entry('OPEN', true), entry('CLOSED', false)];
  assert.equal(heldSecretsRefusal([], entries), null);
  assert.equal(heldSecretsRefusal(['OPEN', 'GONE'], entries), null);
  assert.deepEqual(heldSecretsRefusal(['OPEN', 'CLOSED', 'CLOSED'], entries), { status: 403, error: 'only the owner can hand off a session that holds a secret closed to agents: CLOSED' });
});

test("the profile key the hub records by is the node's folder rule (one home, @fleet/protocol)", () => {
  assert.equal(profileKey('Work'), profileKey('work'));
});

test('V-10 AC-1: what is refused of a browser profile names her as the owner calls her', () => {
  const closed = { nodeId: 'n1', name: 'gmail', agents: false };
  for (const [refused, says] of [
    [profileRefusal('supervisor', 'gmail', closed, 'Nova'), /to agents \(Nova may use a fresh browser: profile null\)$/],
    [profileRefusal('supervisor', 'nope', null, 'Nova'), /opened to agents \(Nova may use a fresh browser: profile null\)$/],
    [relaunchRefusal('supervisor', 'human', 'gmail', closed, 'Nova'), /\(Nova may use a fresh browser/],
    [relaunchRefusal('system', 'supervisor', 'gmail', closed, 'Nova'), /^Nova chose this session's browser profile gmail/],
  ] as const) {
    assert.match(refused?.error ?? '', says);
    assert.doesNotMatch(refused!.error, /Lysica/);
  }
});
