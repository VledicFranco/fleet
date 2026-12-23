import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { Auth, loadSecrets } from './auth.ts';

const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

test('the token decides the actor: the API token cannot claim to be the owner', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  const { secrets } = loadSecrets(dir, {});
  const auth = new Auth(secrets);
  assert.equal(auth.actor(req({ authorization: `Bearer ${secrets.apiToken}` })), 'supervisor');
  assert.equal(auth.actor(req({ authorization: `Bearer ${secrets.apiToken}`, 'x-fleet-actor': 'human' })), 'supervisor');
  assert.equal(auth.actor(req({ authorization: `Bearer ${secrets.ownerToken}` })), 'human');
  assert.equal(auth.actor(req({ authorization: `Bearer ${secrets.nodeToken}` })), null);
  assert.equal(auth.actor(req({ 'x-fleet-actor': 'human' })), null);
  const cookie = auth.issueCookie().split(';')[0];
  assert.equal(auth.actor(req({ cookie })), 'human');
  // The browser socket: the cookie, a Host the hub answers to, an Origin that is that page (however it is spelled).
  assert.equal(auth.browserWsAllowed(req({ cookie, host: 'LOCALHOST:7300', origin: 'http://localhost:7300' })), true);
  assert.equal(auth.browserWsAllowed(req({ cookie, host: '127.0.0.1:7300', origin: 'http://127.0.0.1:3000' })), false, 'another port');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: '127.0.0.1:443', origin: 'http://127.0.0.1' })), false, ':80 is not :443');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: 'box.tail1.ts.net', origin: 'https://box.tail1.ts.net' })), true, 'tailscale serve');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: 'box.tail1.ts.net', origin: 'http://box.tail1.ts.net' })), false, 'a page on http :80 of the same name');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: 'evil.example:7300', origin: 'http://evil.example:7300' })), false, 'a rebound name');
  assert.equal(auth.browserWsAllowed(req({ host: '127.0.0.1:7300', origin: 'http://127.0.0.1:7300' })), false, 'no cookie');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: '127.0.0.1:7300', origin: '' })), false, 'an empty Origin is checked, as REST checks it');
  assert.equal(auth.browserWsAllowed(req({ cookie, host: '127.0.0.1:7300' })), true, 'no Origin at all: not a browser page');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('H-10 AC-6: what a request holds is one of three, by the credential alone, and the actor follows from it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  const { secrets } = loadSecrets(dir, {}), auth = new Auth(secrets);
  const holds = (headers: Record<string, string>) => { const r = req({ ...headers, 'x-fleet-credential': 'owner-token' }); return [auth.credential(r), auth.actor(r)]; };
  const cookie = auth.issueCookie().split(';')[0];
  assert.deepEqual([holds({ cookie }), holds({ authorization: `Bearer ${secrets.ownerToken}` }), holds({ authorization: `Bearer ${secrets.apiToken}` }), holds({ authorization: `Bearer ${secrets.nodeToken}` })],
    [['page-cookie', 'human'], ['owner-token', 'human'], ['api-token', 'supervisor'], [null, null]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('secrets.json keeps values the owner edited and adds missing ones', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  const file = path.join(dir, 'secrets.json');
  fs.writeFileSync(file, JSON.stringify({ nodeToken: 'n', apiToken: 'a', cookieSecret: 'c' }));
  const { secrets } = loadSecrets(dir, {});
  assert.deepEqual([secrets.nodeToken, secrets.apiToken, secrets.cookieSecret], ['n', 'a', 'c']);
  assert.ok(secrets.ownerToken.length >= 24);
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.ownerToken, secrets.ownerToken);
  // Windows has no POSIX mode to check (as in @fleet/vault's keys.test.ts).
  if (process.platform !== 'win32') assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
  assert.equal(loadSecrets(dir, { FLEET_OWNER_TOKEN: 'env' }).secrets.ownerToken, 'env');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a secrets.json from before ADR-013 loses its owner password and keeps every token', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-auth-'));
  const file = path.join(dir, 'secrets.json');
  const old = { password: 'old-owner-password', nodeToken: 'n', apiToken: 'a', ownerToken: 'o', cookieSecret: 'c' };
  fs.writeFileSync(file, JSON.stringify(old));
  const { secrets, created } = loadSecrets(dir, {});
  assert.ok(created, 'the file is rewritten');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('old-owner-password'));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { nodeToken: 'n', apiToken: 'a', ownerToken: 'o', cookieSecret: 'c' });
  assert.ok(!('password' in secrets));
  assert.equal(loadSecrets(dir, {}).created, false, 'and left alone after that');
  fs.rmSync(dir, { recursive: true, force: true });
});
