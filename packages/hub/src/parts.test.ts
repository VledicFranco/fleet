// What the hub is made of, put together as main.ts does it: an ability whose own tests pass is worth nothing left out here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHubEnv } from './config.ts';
import { Hub } from './fleet/index.ts';
import { openParts } from './parts.ts';
import { Db } from './store/index.ts';

test('the event desk is there with the webhook source behind it: a sender in the hub\'s vault can bring an event', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-parts-'));
  const db = new Db(dir);
  const config = readHubEnv({ FLEET_HUB_DATA: dir, FLEET_VAULT_KEY: 'file', FLEET_MEMORY: 'off', FLEET_LYSICA_KEEP: 'off', FLEET_PLUGINS: 'off' }, false);
  const hub = new Hub(db, config.hub);
  const { parts } = openParts(hub, config, 'token');
  const { desk, webhooks } = parts.events;
  try {
    assert.ok(desk && webhooks);
    const key = crypto.randomBytes(32), body = Buffer.from('{"type":"build.failed"}'), at = String(Math.floor(Date.now() / 1000));
    parts.vault.vault!.put('webhook.ci', `whsec_${key.toString('base64')}`, { agents: false });
    desk.serve();
    const signature = `v1,${crypto.createHmac('sha256', key).update(`msg_1.${at}.${body}`).digest('base64')}`;
    assert.equal(webhooks.receive('ci', { id: 'msg_1', timestamp: at, signature }, body), 'kept');
    assert.deepEqual(desk.list().sources, [{ id: 'webhook.ci', waiting: 1 }]);
  } finally {
    desk?.standby();
    hub.closeAll();
    parts.vault.vault?.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
