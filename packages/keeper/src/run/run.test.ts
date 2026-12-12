// The keepers' state machines against stand-in hub and node processes: each fake reads what to do from a
// behavior.json beside its bin and counts its starts in a shared dir, so one test scripts a whole release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Releases } from '../releases/index.ts';
import { StateFile } from '../releases/index.ts';
import { HubKeeper } from './hub-keeper.ts';
import { NodeKeeper } from './node-keeper.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const COMMON = `import fs from 'node:fs';
import path from 'node:path';
const b = JSON.parse(fs.readFileSync(new URL('./behavior.json', import.meta.url), 'utf8'));
const count = (name) => { const f = path.join(b.shared, name); const n = (fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1; fs.writeFileSync(f, String(n)); return n; };
const told = (what) => fs.appendFileSync(path.join(b.shared, 'told'), b.name + ':' + what + '\\n');
process.on('disconnect', () => process.exit(0));
`;

const FAKE_HUB = `${COMMON}import http from 'node:http';
const server = http.createServer((req, res) => { if (req.url === '/api/me') { res.writeHead(401); res.end('{}'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>'); });
server.listen(0, '127.0.0.1', () => process.send({ t: 'ready', port: server.address().port }));
process.on('message', (m, h) => {
  if (m.t === 'conn' && h) server.emit('connection', h);
  if (m.t === 'health?') process.send({ t: 'health', id: m.id, ok: b.healthy !== false, detail: b.healthy === false ? 'sick' : '', nodes: b.nodes ?? [] });
  if (m.t === 'active') {
    const n = count(b.name + '-actives');
    if (b.releaseOnFirstActive && n === 1) setTimeout(() => process.send({ t: 'release', id: 1, ref: 'main', actor: 'human' }), 100);
    if (b.dieOnActive === n) setTimeout(() => process.exit(7), 200);
  }
});
// A hub takes a moment to close its sockets when stopped: that moment is when the race of a rollback lived.
process.on('SIGTERM', () => setTimeout(() => process.exit(0), b.slowStopMs ?? 0));
`;

const FAKE_NODE = `${COMMON}const n = count(b.name + '-starts');
const act = (b.starts ?? [])[n - 1] ?? 'up';
let terms = 0;
process.on('SIGTERM', () => { terms++; if (act === 'slow-stop' && terms === 1) return; told('sigterm' + terms); process.exit(0); });
process.on('message', (m) => {
  if (m.t === 'health?') process.send({ t: 'health', id: m.id, ok: true, detail: 'fine' });
  if (m.t === 'committed' || m.t === 'rolled-back') told(m.t);
});
if (act === 'exit1') setTimeout(() => process.exit(1), 100);
else setTimeout(() => process.send({ t: 'up' }), 50);
if (act === 'switch-exit1') setTimeout(() => process.send({ t: 'switch', release: b.to }, () => process.exit(1)), 200);
setInterval(() => {}, 1000);
`;

/** A temp world: a release dir per id with the fake bin and its behavior, a shared dir, and a stub of Releases. */
function world(role: 'hub' | 'node', behaviors: Record<string, Record<string, unknown>>) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-run-')));
  const shared = path.join(dir, 'shared');
  fs.mkdirSync(shared);
  for (const [release, b] of Object.entries(behaviors)) {
    const bin = path.join(dir, release, 'packages', role, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, `fleet-${role}.mjs`), role === 'hub' ? FAKE_HUB : FAKE_NODE);
    fs.writeFileSync(path.join(bin, 'behavior.json'), JSON.stringify({ name: release === A ? 'A' : 'B', shared, ...b }));
  }
  const releases = {
    root: (r: string | null) => path.join(dir, r ?? 'none'),
    ready: (r: string) => r in behaviors,
    resolve: async () => B,
    contains: async () => true,
    prepare: async (r: string) => path.join(dir, r),
    gc: () => undefined,
    stop: () => undefined,
  } as unknown as Releases;
  const state = new StateFile(path.join(dir, 'state'), role === 'hub' ? 'hub' : 'node-x');
  state.save({ current: A, previous: null });
  const logs: string[] = [];
  const told = () => { try { return fs.readFileSync(path.join(shared, 'told'), 'utf8').trim().split('\n'); } catch { return []; } };
  return { dir, releases, state, logs, log: (l: string) => logs.push(l), told, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const until = async (what: string, fn: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (fn()) return;
  assert.fail(`timed out: ${what}`);
};
const get = (port: number) => new Promise<string>((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/me', agent: false, timeout: 2000 }, (res) => { res.resume(); resolve(`HTTP ${res.statusCode}`); });
  req.on('error', (e) => resolve(`error: ${e.message}`));
  req.on('timeout', () => req.destroy(new Error('timeout')));
});

test('hub: the hub that took the port back after a rollback is restarted if it dies; the port keeps answering', async () => {
  const w = world('hub', { [A]: { releaseOnFirstActive: true, dieOnActive: 2, nodes: [] }, [B]: { healthy: false, slowStopMs: 1500 } });
  const k = new HubKeeper({ host: '127.0.0.1', port: 0, watchMs: 500, releaseBranch: 'main', env: process.env, log: w.log }, w.releases, w.state);
  try {
    await k.start();
    await until('the canary fails and A is back', () => w.logs.some((l) => /failed its canary: the new hub is not healthy: sick/.test(l)));
    await until('A, dead again, is restarted', () => w.logs.some((l) => /restarting it/.test(l)));
    await until('the restarted A serves the port', () => w.logs.filter((l) => /public port → hub aaaaaaaaaaaa/.test(l)).length >= 3);
    assert.equal(await get(k.port), 'HTTP 401');
    assert.deepEqual(w.state.load(), { current: A, previous: null }, 'nothing committed');
  } finally { await k.stop(); w.done(); }
});

test('node: after switch, a daemon that exits non-zero still hands over to the new release', async () => {
  const w = world('node', { [A]: { starts: ['switch-exit1'], to: B }, [B]: {} });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => assert.fail('not fatal') }, w.releases, w.state);
  try {
    k.start();
    await until('B committed', () => w.told().includes('B:committed'));
    assert.deepEqual(w.state.load(), { current: B, previous: A });
    assert.ok(!w.logs.some((l) => /restarting it/.test(l)), 'the exit was the switch, not a crash');
  } finally { await k.stop(); w.done(); }
});

test('node: a rolled-back daemon hears why even when it needs more than one start to come up', async () => {
  const w = world('node', { [A]: { starts: ['switch-exit1', 'exit1', 'up'], to: B }, [B]: { starts: ['exit1'] } });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => assert.fail('not fatal') }, w.releases, w.state);
  try {
    k.start();
    await until('A is told it was rolled back', () => w.told().includes('A:rolled-back'));
    assert.deepEqual(w.state.load(), { current: A, previous: null });
  } finally { await k.stop(); w.done(); }
});

test('node: a forced stop tells the daemon twice (it kills its sessions), never only SIGKILLs its group', async () => {
  const w = world('node', { [A]: { starts: ['slow-stop'] } });
  const k = new NodeKeeper({ watchMs: 300, env: process.env, log: w.log, fatal: () => undefined }, w.releases, w.state);
  try {
    k.start();
    await sleep(300);
    const stopping = k.stop();
    await sleep(100);
    await k.kill();
    await stopping;
    assert.deepEqual(w.told(), ['A:sigterm2']);
  } finally { w.done(); }
});
