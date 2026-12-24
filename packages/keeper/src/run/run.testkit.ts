// The world the keepers' tests run in (run.test.ts): stand-in hub and node processes that read what to do from a
// behavior.json beside their bin and count their starts in a shared dir, a stub of Releases, and a clock for waits.
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { HUB_EXIT_REFUSED, NODE_EXIT_HELD, NODE_EXIT_REFUSED } from '@fleet/protocol';
import type { Releases } from '../releases/index.ts';
import { StateFile } from '../releases/index.ts';

export const A = 'a'.repeat(40);
export const B = 'b'.repeat(40);
/** The keeper's limits for a hub's start and answers, out of a busy computer's reach. At their real length: limits.test.ts. */
export const PATIENT = { readyMs: 60_000, answerMs: 60_000 };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const COMMON = `import fs from 'node:fs';
import path from 'node:path';
const b = JSON.parse(fs.readFileSync(new URL('./behavior.json', import.meta.url), 'utf8'));
const count = (name) => { const f = path.join(b.shared, name); const n = (fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1; fs.writeFileSync(f, String(n)); return n; };
const told = (what) => fs.appendFileSync(path.join(b.shared, 'told'), b.name + ':' + what + '\\n');
const asked = () => fs.existsSync(path.join(b.shared, 'die'));
process.on('disconnect', () => process.exit(0));
`;

const FAKE_HUB = `${COMMON}import http from 'node:http';
// refuses: the starts at which it refuses its configuration, as the real hub does a domains file with a mistake in it.
const nth = count(b.name + '-starts');
if (b.refuses?.includes(nth)) process.exit(${HUB_EXIT_REFUSED});
fs.writeFileSync(path.join(b.shared, b.name + '-pid'), String(process.pid));
if (nth === 1) fs.writeFileSync(path.join(b.shared, b.name + '-first-pid'), String(process.pid));
const gone = (name) => { try { process.kill(Number(fs.readFileSync(path.join(b.shared, name + '-pid'), 'utf8')), 0); return false; } catch { return true; } };
if (b.failStart || b.failStarts?.includes(nth)) process.exit(4);
const t0 = Date.now();
const server = http.createServer((req, res) => { if (req.url === '/cut') { req.socket.destroy(); return; } if (req.url === '/api/me') { res.writeHead(401); res.end('{}'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>'); });
server.keepAliveTimeout = 60_000; // a test's kept connection outlasts any wait between two requests
const listen = () => server.listen(0, '127.0.0.1', () => process.send({ t: 'ready', port: server.address().port }));
// readyOnceGone: at that start it is ready only once that hub's first start has begun and ended, however long that takes.
if (b.readyOnceGone?.start === nth) { const t = setInterval(() => { const first = b.readyOnceGone.name + '-first'; if (fs.existsSync(path.join(b.shared, first + '-pid')) && gone(first)) { clearInterval(t); listen(); } }, 10); }
else setTimeout(listen, b.loadMs ?? 0);
process.on('message', (m, h) => {
  if (m.t === 'conn' && h) server.emit('connection', h);
  if (m.t === 'committed') {
    told('committed:' + JSON.stringify(m.changes));
    if (b.dieOnceCommitted) { count(b.name + '-committed'); setTimeout(() => process.exit(6), 100); }
  }
  // Committed, it dies at every start from then on: a crash loop. At start dieAsked, a canary, once asked how it is: it has heard all by then, and the watch is not over.
  if (m.t === 'active' && b.dieOnceCommitted && b.dieAsked !== nth && fs.existsSync(path.join(b.shared, b.name + '-committed'))) setTimeout(() => process.exit(6), 100);
  if (m.t === 'release.event') told('step:' + m.kind + (m.data.error ? ':' + m.data.error : ''));
  if (m.t === 'release.again') told('again:' + (m.ended.kind ?? m.ended.t));
  if (m.t === 'release.event' && m.kind === 'rolled-back') {
    told('rolled-back:' + m.data.reason);
    if (b.releaseOnRollback && count(b.name + '-rollbacks') === 1) process.send({ t: 'release', id: 2, ref: 'main', actor: 'human' });
  }
  if (m.t === 'release.answer') told('answer:' + m.id + ':' + (m.ok ? 'ok' : m.error));
  if (m.t === 'health?' && (b.dieOnHealth || b.dieAsked === nth)) process.exit(5);
  if (m.t === 'standby' && b.dieOnStandby) setTimeout(() => process.exit(4), 100);
  // nodesLater: these nodes link only that long after the start, and say meanwhile they are restarting.
  const late = b.nodesLater && Date.now() - t0 < b.nodesLater.ms;
  const health = () => process.send({ t: 'health', id: m.id, ok: b.healthy !== false, detail: b.healthy === false ? 'sick' : '', nodes: late ? [] : (b.nodes ?? b.nodesLater?.ids ?? []), restarting: late ? b.nodesLater.ids : [] });
  // sickOnceGone: it answers only once that hub has died, however long that takes.
  if (m.t === 'health?') { if (!b.sickOnceGone) health(); else { const t = setInterval(() => { if (gone(b.sickOnceGone)) { clearInterval(t); health(); } }, 10); } }
  if (m.t === 'active') {
    const n = count(b.name + '-actives');
    if (b.releaseOnFirstActive && n === 1) setTimeout(() => process.send({ t: 'release', id: 1, ref: 'main', actor: 'human' }), 100);
    if (b.dieOnActive === n) setTimeout(() => process.exit(7), 200);
    if (b.dieAtActives?.includes(n)) process.exit(8);
    if (b.dieWhenAsked) setInterval(() => { if (asked()) process.exit(9); }, 10);
    // Stuck from then on, it takes none of the connections it is given, until it dies as asked or is killed.
    if (b.stuckOnActive === n) { while (!asked()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); process.exit(3); }
    // Dying slowly: its channel closes first, the process ends once asked (the moment before a rollback).
    if (b.dyingOnActive && n === 1) {
      process.removeAllListeners('disconnect');
      process.once('disconnect', () => { told('let-go'); setInterval(() => { if (asked()) process.exit(3); }, 10); });
      process.disconnect();
    }
  }
});
// A hub takes a moment to close its sockets when stopped: that moment is when the race of a rollback lived.
process.on('SIGTERM', () => setTimeout(() => process.exit(0), b.slowStopMs ?? 0));
`;

const FAKE_NODE = `${COMMON}const n = count(b.name + '-starts');
const act = (b.starts ?? [])[n - 1] ?? 'up';
let terms = 0;
process.on('SIGTERM', () => { terms++; told('sigterm' + terms); if (act !== 'slow-stop' || terms > 1) process.exit(0); });
if (act === 'slow-stop') told('running');
process.on('message', (m) => {
  if (m.t === 'health?') process.send({ t: 'health', id: m.id, ok: true, detail: 'fine' });
  if (m.t === 'committed' || m.t === 'rolled-back') told(m.t);
  if (m.t === 'switched') { told('switched:' + m.ok + (m.retry ? ':retry' : '')); if (m.ok && act !== 'switch-late') process.exit(1); }
});
// refused / held: the node's exit codes its keeper reads (@fleet/protocol), as the real node exits with them.
if (act === 'exit1' || act === 'refused' || act === 'held') setTimeout(() => process.exit(act === 'refused' ? ${NODE_EXIT_REFUSED} : act === 'held' ? ${NODE_EXIT_HELD} : 1), 100);
else setTimeout(() => { process.send({ t: 'up' }); if (act === 'switch-in-canary') ask(); }, 50);
// Asks to switch (in its canary as soon as its watch begins); on yes exits 1 (a stop watchdog), as a daemon may.
const ask = () => process.send({ t: 'switch', id: 1, release: b.to });
if (act === 'switch-exit1') setTimeout(ask, 200);
// The yes comes after the daemon stopped waiting for it: it runs on, and crashes later, when asked.
if (act === 'switch-late') { setTimeout(ask, 100); setInterval(() => { if (asked()) process.exit(1); }, 10); }
setInterval(() => {}, 1000);
`;

/** A temp world: a release dir per id with the fake bin and its behavior, a shared dir, and a stub of Releases. */
export function world(role: 'hub' | 'node', behaviors: Record<string, Record<string, unknown>>) {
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
    tip: async () => B,
    prepare: async (r: string) => path.join(dir, r),
    changes: async (from: string | null, to: string) => ({ subjects: [`${from?.[0]} to ${to[0]}`], total: 1, dropped: 0 }),
    gc: async () => undefined,
    stop: () => undefined,
  } as unknown as Releases;
  const state = new StateFile(path.join(dir, 'state'), role === 'hub' ? 'hub' : 'node-x');
  const started = (name: string) => fs.existsSync(path.join(shared, `${name}-starts`));
  state.save({ current: A, previous: null });
  const logs: string[] = [];
  const told = () => { try { return fs.readFileSync(path.join(shared, 'told'), 'utf8').trim().split('\n'); } catch { return []; } };
  return { dir, releases, state, logs, log: (l: string) => logs.push(l), told, started, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** The processes that run here for the tests: this one, and the stand-in hubs and nodes, as Node tells of each it starts. */
const running = new Set<{ pid?: number }>([process]);
subscribe('child_process', (m) => {
  const { process: child } = m as { process: ChildProcess };
  running.add(child);
  child.once('exit', () => { running.delete(child); });
});
/** How long each of them has waited for a CPU so far, in ms: Linux tells it (/proc/<pid>/schedstat), elsewhere nothing does. */
function cpuWaits(): Map<object, number> {
  const waits = new Map<object, number>();
  for (const p of running) try { waits.set(p, Number(fs.readFileSync(`/proc/${p.pid}/schedstat`, 'utf8').split(' ')[1]) / 1e6); } catch { /* it has just ended, or this is no Linux */ }
  return waits;
}
/**
 * What a look counts of the `gap` since the one before, in `waited` of which one of the tests' processes stood waiting for
 * a CPU: all but the wait, and never less than the 10 ms between two looks. The keeper blocking this process counts,
 * however it slices the block; a busy computer that holds a stand-in's start up does not. So what comes seconds late is
 * seen on a calm computer; on a busy one only what is late while nothing here waits for a CPU. A busy-wait (a loop
 * spinning until a deadline) counts only the CPU it got on a starved computer, since no clock tells it from slowed work.
 */
export const counted = (gap: number, waited: number) => Math.max(Math.min(gap, 10), gap - waited);
/**
 * What the looks of one wait count together, told each look's gap and what each process waited for a CPU since the look
 * before. Linux tells a wait only once it is over, so one longer than the gap was the looks' before too: theirs count less.
 */
export function tally() {
  const looks: Array<{ gap: number; waited: number }> = [];
  let sum = 0;
  return (gap: number, waits: readonly number[]): number => {
    looks.push({ gap, waited: 0 });
    sum += counted(gap, 0);
    for (let left of waits) for (let i = looks.length - 1; i >= 0 && left > 0; left -= looks[i--]!.gap) {
      const look = looks[i]!, before = counted(look.gap, look.waited);
      look.waited = Math.max(look.waited, Math.min(left, look.gap));
      sum += counted(look.gap, look.waited) - before;
    }
    return sum;
  };
}
/** Waits for `fn` up to `ms`, in looks 10 ms apart, each `counted`. Where nothing tells the wait, the clock counts whole. */
export const until = async (what: string, fn: () => boolean, ms = 8000) => {
  const count = tally();
  for (let waited = 0, last = Date.now(), held = cpuWaits(); waited < ms;) {
    if (fn()) return;
    await sleep(10);
    const [now, w] = [Date.now(), cpuWaits()];
    waited = count(now - last, [...w].map(([p, t]) => t - (held.get(p) ?? 0)));
    [last, held] = [now, w];
  }
  assert.fail(`timed out: ${what}`);
};

/** What the hub behind `port` answers, or the error; the minute only ends a hang. */
export const get = (port: number) => new Promise<string>((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/me', agent: false, timeout: 60_000 }, (res) => { res.resume(); resolve(`HTTP ${res.statusCode}`); });
  req.on('error', (e) => resolve(`error: ${e.message}`));
  req.on('timeout', () => req.destroy(new Error('timeout')));
});

/** A connection to `port` that the keeper has given to a hub: what came on it so far, and whether it has ended. */
export async function dial(port: number) {
  const socket = net.connect(port, '127.0.0.1').unref(); // one left open for ever fails its test and does not hold up the run
  const c = { got: '', ended: false, ask: (path = '/api/me') => { socket.write(`GET ${path} HTTP/1.1\r\nhost: x\r\n\r\n`); }, close: () => { socket.destroy(); } };
  socket.on('data', (d) => { c.got += d; }).on('error', () => undefined).on('close', () => { c.ended = true; });
  await new Promise((r) => socket.once('connect', r).once('close', r));
  await sleep(20); // the keeper runs in this process: its turn to accept it and send it on
  return c;
}
