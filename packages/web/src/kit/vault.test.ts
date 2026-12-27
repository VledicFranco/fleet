import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VaultEntry } from '@fleet/protocol';
import type { SessionInfo } from '@fleet/protocol';
import { sharable, browserLabel, browserProblem, keySourceText, ownSecrets, profilesOn, profileSwitchText, vaultNameProblem, vaultSpawnFields } from './vault.ts';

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
  assert.equal(browserProblem({ mode: 'own' }, profiles, 'n1', name), null);
  assert.deepEqual(profilesOn(profiles, 'n1').map((p) => p.name), ['chat', 'gmail']);
});

const live = (id: string, more: object = {}) => ({ id, name: id, nodeId: 'n1', role: 'worker', state: 'idle', createdAt: `2026-01-01T00:00:0${id.length}Z`, browser: { profile: null }, ...more }) as unknown as SessionInfo;

test('ADR-040 §6: a session can start in the browser of one that runs on the same computer with a browser of its own, and of no other', () => {
  const all = [live('shop'), live('ended', { state: 'exited' }), live('elsewhere', { nodeId: 'n2' }), live('guest', { browser: { profile: null, join: 'shop' } }), live('login', { role: 'login' }), live('old', { browser: undefined }), live('mail', { browser: { profile: 'gmail' }, createdAt: '2026-01-02T00:00:00Z' })];
  assert.deepEqual(sharable(all, 'n1').map((s) => s.id), ['shop', 'mail'], 'oldest first; not one that ended, is elsewhere, is itself a guest, logs an account in or has none');
  assert.deepEqual(vaultSpawnFields([], { mode: 'shared', join: 'shop' }), { browser: { profile: null, join: 'shop' } });
  assert.equal(browserProblem({ mode: 'shared', join: 'shop' }, [], 'n1', (id) => id, all), null);
  for (const gone of ['ended', 'elsewhere', 'guest', 'nobody', '']) assert.match(browserProblem({ mode: 'shared', join: gone }, [], 'n1', (id) => id, all) ?? '', /no longer runs on that computer/, gone);
});

test('the New session body carries secrets and browser only when set', () => {
  assert.deepEqual(vaultSpawnFields(['A', 'B', 'A'], { mode: 'own' }), { secrets: ['A', 'B'] });
  assert.deepEqual(vaultSpawnFields([], { mode: 'own' }), {}, 'its own is what the hub gives by itself');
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
