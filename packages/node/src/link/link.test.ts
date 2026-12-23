// The hub link's redial rule: at once when the hub hands over to a new release, patiently otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redial } from './hub-link.ts';
import { Outbox } from './outbox.ts';

test('a link handed over to a new hub (1012) redials at once without growing the backoff; others back off', () => {
  assert.deepEqual(redial(1012, 4000), { delay: 50, backoff: 4000 });
  assert.deepEqual(redial(1001, 500), { delay: 500, backoff: 1000 });
  assert.deepEqual(redial(1006, 8000), { delay: 8000, backoff: 10_000 });
  assert.deepEqual(redial(4409, 500), { delay: 10_000, backoff: 10_000 }, 'another daemon with this id: the longest wait');
  assert.deepEqual(redial(4500, 500), { delay: 5_000, backoff: 10_000 }, 'a hub that cannot write: each dial costs it more than half a second');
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
    const link = { connected: false, send: (m: unknown) => { sent.push(m); } };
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
