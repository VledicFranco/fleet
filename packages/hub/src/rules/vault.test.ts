import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo, VaultEntry } from '@fleet/protocol';
import { browserAsked, grantRefusal, profileHolder, profileRefusal, profilesUsed, secretsAsked } from './index.ts';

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
  assert.equal(profileRefusal('supervisor', null, null), null, 'an isolated browser keeps nothing');
  assert.equal(profileRefusal('supervisor', 'wa', open), null);
  assert.equal(profileRefusal('supervisor', 'gmail', closed)?.status, 403);
  assert.match(profileRefusal('supervisor', 'gmail', closed)!.error, /has not opened the browser profile gmail to agents/);
  assert.equal(profileRefusal('supervisor', 'nope', null)?.status, 403, 'a profile the hub has no record of');
  assert.equal(profileRefusal('system', 'gmail', closed)?.status, 403, 'only the owner bypasses it');
  for (const [p, rec] of [['gmail', closed], ['nope', null], ['wa', open]] as const) assert.equal(profileRefusal('human', p, rec), null, 'the owner any');
});

test('a grant: each secret exists (400); the supervisor only those open to agents (403); the owner any', () => {
  const entries = [entry('OPEN', true), entry('CLOSED', false)];
  assert.equal(grantRefusal('human', ['OPEN', 'CLOSED'], entries), null);
  assert.equal(grantRefusal('supervisor', ['OPEN'], entries), null);
  assert.deepEqual(grantRefusal('supervisor', ['OPEN', 'CLOSED'], entries), { status: 403, error: 'only the owner can grant a secret closed to agents: CLOSED' });
  assert.equal(grantRefusal('human', ['GONE'], entries)?.status, 400);
  assert.equal(grantRefusal('supervisor', ['GONE', 'CLOSED'], entries)?.status, 400, 'an unknown name first');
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
