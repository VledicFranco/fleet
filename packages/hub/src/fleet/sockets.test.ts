// How soon the hub sees a peer go and says what changed, on a clock the test holds: a browser test waits up to a minute for
// either, so that a busy computer is not taken for a fault, and would not see one that comes late.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@fleet/protocol';
import { Db } from '../store/index.ts';
import { Hub } from './hub.ts';

class Peer extends EventEmitter {
  readyState = 1;
  pings = 0;
  sent: Array<{ t: string; node?: { online: boolean }; session?: { state: string } }> = [];
  send(m: string): void { this.sent.push(JSON.parse(m)); }
  ping(): void { this.pings++; }
  terminate(): void { this.close(); }
  close(): void { if (this.readyState === 1) { this.readyState = 3; this.emit('close'); } }
  say(m: unknown): void { this.emit('message', Buffer.from(JSON.stringify(m)), false); }
  get ws(): WebSocket { return this as unknown as WebSocket; }
}
const BEAT = 1000;

/** A hub that beats every BEAT ms, a page open on it and a computer with one session, all in one step: no timer has rung. */
function fleet(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hub-sockets-')), db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: '', humanActiveMs: 200, heartbeatMs: BEAT });
  const page = new Peer(), computer = new Peer();
  t.after(() => { page.close(); computer.close(); hub.closeAll(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  hub.acceptBrowser(page.ws);
  hub.acceptNode(computer.ws);
  computer.say({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'desk', hostname: 'h', os: 'linux', version: '0', claudeVersion: null, roots: [] });
  const at = new Date().toISOString();
  const session = (state: string) => ({ id: 's', nodeId: 'n1', accountId: 'a', name: 'w', cwd: '/w', role: 'worker', state, createdAt: at, updatedAt: at, cols: 80, rows: 24, autoRotate: false, grant: 'observe' });
  computer.say({ t: 'inventory', accounts: [], sessions: [session('idle')] });
  /** What the page was last told of the computer and of its session. */
  const told = () => [page.sent.findLast((m) => m.t === 'node')?.node?.online, page.sent.findLast((m) => m.t === 'session')?.session?.state];
  return { hub, page, computer, told, works: () => computer.say({ t: 'session', session: session('busy') }) };
}

test('what changes in the fleet is told to the open pages in that very step, by no timer: a computer that comes, a session\'s state, a link that closes', (t) => {
  const f = fleet(t);
  assert.equal(f.told()[0], true, 'the computer is there');
  f.works();
  assert.deepEqual(f.told(), [true, 'busy']);
  f.computer.close();
  assert.equal(f.told()[0], false, 'as its link closes, not at a heartbeat');
});

test('a computer or a page that stops answering is dropped at the second heartbeat the hub was told to keep, and no sooner; one that answers is kept', (t) => {
  const f = fleet(t), answers = new Peer();
  f.hub.acceptBrowser(answers.ws);
  answers.ping = () => answers.emit('pong');
  t.mock.timers.tick(BEAT - 1);
  assert.deepEqual([f.computer.pings, f.page.pings], [0, 0]);
  t.mock.timers.tick(1);
  assert.deepEqual([f.computer.pings, f.page.pings], [1, 1], 'both are asked');
  t.mock.timers.tick(BEAT - 1);
  assert.deepEqual([f.computer.readyState, f.page.readyState], [1, 1], 'not before the next one');
  t.mock.timers.tick(1);
  assert.deepEqual([f.computer.readyState, f.page.readyState, answers.readyState], [3, 3, 1]);
  assert.equal(answers.sent.findLast((m) => m.t === 'node')?.node?.online, false, 'and the page that is left is told the computer is gone');
});
