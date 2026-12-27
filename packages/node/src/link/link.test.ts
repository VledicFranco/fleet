// The hub link's redial rule: at once when the hub hands over to a new release, patiently otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeToHub } from '@fleet/protocol';
import { hello } from './hello.ts';
import { redial } from './hub-link.ts';
import { Outbox } from './outbox.ts';

test('A-23 AC-5: a node says in its hello that it guards folder trust, and the hub reads it', () => {
  const m = NodeToHub.parse(hello({ nodeId: 'n', name: 'n', version: '0', claudeVersion: null, roots: [], release: null, keeper: false, worktreesRefusal: null }));
  assert.deepEqual(m.t === 'hello' && [m.guardsTrust, m.dismissesQuestions], [true, true]);
});

test('a link handed over to a new hub (1012) redials at once without growing the backoff; others back off', () => {
  assert.deepEqual(redial(1012, 4000), { delay: 50, backoff: 4000 });
  assert.deepEqual(redial(1001, 500), { delay: 500, backoff: 1000 });
  assert.deepEqual(redial(1006, 8000), { delay: 8000, backoff: 10_000 });
  assert.deepEqual(redial(4409, 500), { delay: 10_000, backoff: 10_000 }, 'another daemon with this id: the longest wait');
  assert.deepEqual(redial(4500, 500), { delay: 5_000, backoff: 10_000 }, 'a hub that cannot write: each dial costs it more than half a second');
});

test('until the hub welcomed this computer only its hello and its answers to calls go; events wait, and the rest is in the inventory that follows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-outbox-'));
  try {
    const sent: string[] = [];
    const link = { connected: true, welcomed: false, send: (m: NodeToHub) => { sent.push(m.t === 'event' ? m.event.kind : m.t); } };
    const box = new Outbox(() => link, path.join(dir, 'outbox.json'), () => true);
    const all: NodeToHub[] = [{ t: 'hello' } as NodeToHub, { t: 'rpc.result', id: 1, ok: true }, { t: 'account.removed', accountId: 'a' }, { t: 'event', event: { at: '2026-01-01T00:00:00Z', kind: 'hook.Stop', data: {} } }];
    for (const m of all) box.send(m);
    assert.deepEqual(sent, ['hello', 'rpc.result']);
    link.welcomed = true;
    box.flush();
    for (const m of all.slice(2)) box.send(m);
    assert.deepEqual(sent.slice(2), ['hook.Stop', 'account.removed', 'hook.Stop']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('events the node could not send are on disk a moment later, with no stop, and sent by its next start, once, oldest first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-outbox-'));
  const file = path.join(dir, 'outbox.json');
  const ev = (kind: string) => ({ t: 'event' as const, event: { at: '2026-01-01T00:00:00Z', kind, data: {} } });
  try {
    const before = new Outbox(() => null, file, () => true);
    before.send(ev('one'));
    before.send(ev('two'));
    await new Promise((r) => setTimeout(r, 300)); // killed outright from here on: nothing more is written
    const loser = new Outbox(() => null, path.join(dir, 'not-mine.json'), () => false);
    loser.send(ev('x'));
    loser.save();
    assert.equal(fs.existsSync(path.join(dir, 'not-mine.json')), false, 'a daemon without the data dir writes nothing');
    const sent: unknown[] = [];
    const link = { connected: false, welcomed: true, send: (m: unknown) => { sent.push(m); } };
    const after = new Outbox(() => link, file, () => true);
    after.load();
    after.send(ev('three'));
    after.flush();
    assert.equal(fs.existsSync(file), true, 'the link is still down: kept');
    link.connected = true;
    after.flush();
    assert.deepEqual(sent, [ev('one'), ev('two'), ev('three')]);
    assert.equal(fs.existsSync(file), false);
    fs.writeFileSync(file, '{broken');
    const torn = new Outbox(() => link, file, () => true);
    torn.load();
    torn.flush();
    assert.equal(sent.length, 3, 'a torn file does not stop the node');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('W-2: a node says in its hello that it shows its sessions\' browsers (`views`), and the hub reads it', () => {
  const m = NodeToHub.parse(hello({ nodeId: 'n', name: 'n', version: '0', claudeVersion: null, roots: [], release: null, keeper: false, worktreesRefusal: null }));
  assert.equal(m.t === 'hello' && m.views, true);
});
