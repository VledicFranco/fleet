import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VaultEntry } from '@fleet/protocol';
import { browserLabel, browserProblem, keySourceText, ownSecrets, profilesOn, profileSwitchText, vaultNameProblem, vaultSpawnFields } from './vault.ts';

test('what Fleet keeps for a plugin is never among the secrets the owner changes or gives to a session', () => {
  const all = ['b', 'plugin.slack-1.token', 'plugins', 'plugin-key.board', 'a'].map((name) => ({ name }) as VaultEntry);
  assert.deepEqual(ownSecrets(all).map((s) => s.name), ['a', 'b', 'plugins']);
});

test('a secret or profile name is checked before submit, with the reason in plain words', () => {
  for (const ok of ['GITHUB_TOKEN', 'gmail.work', 'whatsapp-main', 'a', 'x'.repeat(64)]) assert.equal(vaultNameProblem(ok), null, ok);
  assert.equal(vaultNameProblem(''), 'Give it a name.');
  assert.equal(vaultNameProblem('1abc'), 'A name starts with a letter.');
  assert.equal(vaultNameProblem('_x'), 'A name starts with a letter.');
  assert.equal(vaultNameProblem('x'.repeat(65)), 'A name has at most 64 characters.');
  assert.match(vaultNameProblem('has space') ?? '', /no spaces/);
  assert.match(vaultNameProblem('a/b') ?? '', /only letters/);
});

test('the key source reads as where the key lives', () => {
  assert.match(keySourceText('keychain'), /keychain/);
  assert.match(keySourceText('file'), /key file in the hub's data folder/);
});

test("a session's browser reads as its profile, or isolated, or nothing", () => {
  assert.equal(browserLabel(undefined), null);
  assert.equal(browserLabel(null), null);
  assert.equal(browserLabel({ profile: null }), 'isolated');
  assert.equal(browserLabel({ profile: 'whatsapp' }), 'whatsapp');
});

test('a profile held by a live session on that computer blocks Start before submit; elsewhere it does not', () => {
  const profiles = [{ nodeId: 'n1', name: 'gmail', inUse: 's1', agents: false }, { nodeId: 'n2', name: 'gmail', inUse: null, agents: false }, { nodeId: 'n1', name: 'chat', inUse: null, agents: true }];
  const name = (id: string) => (id === 's1' ? 'mail-bot' : id);
  assert.match(browserProblem({ mode: 'profile', name: 'gmail' }, profiles, 'n1', name) ?? '', /open in mail-bot/);
  assert.equal(browserProblem({ mode: 'profile', name: 'gmail' }, profiles, 'n2', name), null);
  assert.equal(browserProblem({ mode: 'profile', name: 'chat' }, profiles, 'n1', name), null);
  assert.equal(browserProblem({ mode: 'profile', name: 'new-one' }, profiles, 'n1', name), null, 'a new profile is made on first use');
  assert.match(browserProblem({ mode: 'profile', name: '' }, profiles, 'n1', name) ?? '', /^Profile name: Give it a name/);
  assert.equal(browserProblem({ mode: 'isolated' }, profiles, 'n1', name), null);
  assert.equal(browserProblem({ mode: 'none' }, profiles, 'n1', name), null);
  assert.deepEqual(profilesOn(profiles, 'n1').map((p) => p.name), ['chat', 'gmail']);
});

test('the New session body carries secrets and browser only when set', () => {
  assert.deepEqual(vaultSpawnFields([], { mode: 'none' }), {});
  assert.deepEqual(vaultSpawnFields(['A', 'B', 'A'], { mode: 'none' }), { secrets: ['A', 'B'] });
  assert.deepEqual(vaultSpawnFields([], { mode: 'isolated' }), { browser: { profile: null } });
  assert.deepEqual(vaultSpawnFields(['K'], { mode: 'profile', name: ' whatsapp ' }), { secrets: ['K'], browser: { profile: 'whatsapp' } });
});

test('switching a profile for Lysica says what it means, and closed, which live session still has it open', () => {
  const name = (id: string) => (id === 's1' ? 'mail-bot' : id);
  assert.deepEqual(profileSwitchText({ name: 'gmail', inUse: null }, true, name), { title: 'Lysica may use gmail', body: 'She can start a session signed in with this profile.' });
  assert.deepEqual(profileSwitchText({ name: 'gmail', inUse: null }, false, name), { title: 'gmail is yours alone', body: 'Lysica can no longer start a session with it, nor restart or move a session she started with it.' });
  assert.equal(profileSwitchText({ name: 'gmail', inUse: 's1' }, false, name).body, 'Lysica can no longer start a session with it, nor restart or move a session she started with it. mail-bot still has it open: stop that session to end its use now.');
});

test('a profile held under another case of its name is the same profile', () => {
  const profiles = [{ nodeId: 'n1', name: 'Work', inUse: 's1', agents: false }];
  assert.match(browserProblem({ mode: 'profile', name: 'work' }, profiles, 'n1', () => 'one') ?? '', /open in one/);
});
