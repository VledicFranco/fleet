// What the owner uses a computer for (E-11), from its file to the wire: the real Daemon on a stand-in link and a stand-in operating
// system that names every program of the computer. What the node says is read as the bytes it sent, and all of them.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { PresenceMessage } from '@fleet/protocol';
import type { ProcUse, ResourceReader } from '../resources/index.ts';
import { saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';

const MB = 1024 * 1024;
const GAME = 'game.exe', CALL = 'video-call.exe';
/** Made up, and on nobody's list; two begin as one that is. Not even their one word of their own may be in a byte the node sends. */
const OTHERS = ['diary-of-nobody.exe', 'game.exe.helper', 'video-call-setup.exe', 'patience.exe'];
const THEIRS = /diary|helper|setup|patience/i;

async function fixture(t: TestContext) {
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  const errors = t.mock.method(console, 'error', () => {});
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-presence-')));
  saveState(path.join(dir, 'state.json'), { nodeId: 'node_t', accounts: [], sessions: [] });
  const pc = { runs: [...OTHERS] as Array<string | undefined>, freeMb: 9000, named: 0, plain: 0 };
  const reader: ResourceReader = {
    async processes(named) {
      if (named) pc.named++; else pc.plain++;
      return new Map(pc.runs.map((name, i): [number, ProcUse] => [i + 1, { pid: i + 1, ppid: 0, pgid: 0, started: 1, memBytes: MB, cpuMs: 0, endedCpuMs: 0, ...(named && name ? { name } : {}) }]));
    },
    machine: async () => ({ memBytes: (16_000 - pc.freeMb) * MB, totalBytes: 16_000 * MB, cpuMs: 0, cores: 1 }),
    rest() {},
  };
  const hub = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(hub, 'listening');
  /** Every frame of every link, as it came. */
  const links: Array<{ ws: WebSocket; raw: string[] }> = [];
  hub.on('connection', (ws) => { const raw: string[] = []; links.push({ ws, raw }); ws.on('message', (data) => { raw.push(String(data)); }); });
  const d = new Daemon({ name: 't', dataDir: dir, hubUrl: `ws://127.0.0.1:${(hub.address() as AddressInfo).port}`, nodeToken: 'x', roots: [dir], claudeBin: path.join(dir, 'none'), maxSessions: 1, version: '0' }, undefined, reader);
  t.after(async () => {
    await d.shutdown();
    for (const c of hub.clients) c.terminate();
    await new Promise((r) => hub.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const until = async (what: string, ok: () => boolean) => { for (const end = Date.now() + 10_000; !ok(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); };
  let heard = 0;
  /** What came of this since the last look, on the newest link, once all that is on its way is here. */
  const said = async () => {
    const { ws, raw } = links.at(-1)!;
    ws.ping();
    await once(ws, 'pong');
    const news = raw.slice(heard).map((r) => JSON.parse(r) as { t: string }).filter((m) => m.t === 'presence').map((m) => PresenceMessage.parse(m));
    heard = raw.length;
    return news;
  };
  return {
    d, pc, links, said, errors,
    write: (file: unknown) => fs.writeFileSync(path.join(dir, 'presence.json'), typeof file === 'string' ? file : JSON.stringify(file)),
    remove: () => fs.rmSync(path.join(dir, 'presence.json')),
    /** The next regular reading, some seconds on. (The daemon's own round is 10 s of the real clock away.) */
    async read(s = 10) { ahead += s * 1000; assert.ok(await d.resources.read()); return said(); },
    /** The hub takes the node in, on its next link. */
    async link() {
      const k = links.length;
      if (k) links[k - 1].ws.close(1012, 'the hub restarts'); else await d.start();
      await until('its hello', () => (links[k]?.raw.length ?? 0) > 0);
      heard = 0;
      links[k].ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0', release: null }));
      await until('its inventory', () => links[k].raw.length > 1);
      return said();
    },
    all: () => links.flatMap((l) => l.raw).join('\n'),
  };
}
const names = (m?: PresenceMessage) => m?.programs.map((p) => p.name);

test('E-11 AC-2: of all that runs, only names from the owner\'s list are ever in a byte the node sends, however the list, the programs and the link change', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  f.write({ programs: ['Game.exe', CALL], freeMemoryMb: 3000 });
  await f.link();
  f.pc.runs = [...OTHERS, GAME];
  assert.deepEqual((await f.read()).map(names), [['Game.exe']], 'as the owner wrote it, and once');
  assert.deepEqual(await f.read(), [], 'the same again is not said');
  f.pc.runs = [GAME, ...OTHERS, 'VIDEO-CALL.EXE'];
  assert.deepEqual((await f.read()).map(names), [['Game.exe', CALL]]);
  f.write('{"programs": ["game.exe", "diary-of-nobody.exe" "x"]}');
  assert.deepEqual((await f.read()).map((m) => [m.mistake, m.programs]), [[{ line: 1 }, []]], 'a list that cannot be read names nobody, also not from its own text');
  f.write({ programs: [CALL] });
  assert.deepEqual((await f.read()).map(names), [[CALL]]);
  assert.deepEqual((await f.link()).map(names), [[CALL]]);
  f.remove();
  assert.deepEqual((await f.read()).map((m) => [m.watching, m.programs]), [[false, []]]);
  assert.ok(f.pc.named >= 4, 'the system did name them all, each time');
  assert.match(f.all(), /VIDEO-CALL|video-call/, 'what is searched is what it sent');
  assert.doesNotMatch(f.all(), THEIRS);
  assert.doesNotMatch(JSON.stringify(f.errors.mock.calls.map((c) => c.arguments)), THEIRS, 'nor is one in its log');
});

test('E-11 AC-1, AC-3: each program and the memory are told as they change, with what is free, and each once', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  f.write({ programs: [GAME], freeMemoryMb: 3000 });
  await f.link();
  for (let i = 0; i < 7; i++) await f.read();
  f.pc.runs = [...OTHERS, GAME];
  f.pc.freeMb = 2210;
  const [started, ...more] = await f.read();
  assert.deepEqual([names(started), started.low, started.freeMb, more], [[GAME], null, 2210, []]);
  assert.equal(started.programs[0].since, started.at);
  const short = [...await f.read(), ...await f.read(), ...await f.read()];
  assert.deepEqual(short.map((m) => [names(m), m.low?.belowMb, m.low?.since === m.at]), [[[GAME], 3000, true]], '30 s');
  f.pc.runs = OTHERS;
  f.pc.freeMb = 9000;
  const ends: PresenceMessage[] = [];
  for (let i = 0; i < 7; i++) ends.push(...await f.read());
  assert.deepEqual(ends.map((m) => [names(m), m.low]), [[[], null]], 'both over after a minute');
});

test('E-11 AC-4: names are asked for only while the list has any, and nothing is asked at all where there is neither a list nor a session', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  await f.link();
  await f.read();
  f.write({ freeMemoryMb: 3000 });
  await f.read();
  assert.deepEqual([f.pc.named, f.pc.plain], [0, 0], 'memory alone needs no process');
  f.write({ programs: [GAME] });
  await f.read();
  assert.deepEqual([f.pc.named, f.pc.plain], [1, 0]);
});

test('E-11 AC-5: a new link hears how the computer stands now, whole, with since when; what changed while the hub was away is in it once', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  f.write({ programs: [GAME, CALL], freeMemoryMb: 3000 });
  f.pc.runs = [...OTHERS, GAME];
  const first = [...await f.link(), ...await f.read()];
  assert.equal('low' in first.at(-1)!, false, 'how memory stands is not known yet, and is not said to be fine');
  const since = first.at(-1)!.programs[0].since;
  const again = await f.link();
  assert.deepEqual(again.map((m) => m.programs), [[{ name: GAME, since }]]);
  const { raw } = f.links.at(-1)!;
  assert.deepEqual(raw.map((r) => (JSON.parse(r) as { t: string }).t).filter((k) => k === 'inventory' || k === 'presence'), ['inventory', 'presence'], 'after what the computer has');
});

test('E-11 AC-6: a mistake ends nothing: the programs before it run on under the same start once it is put right, and a system that names nobody ends nothing either', { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  f.write({ programs: [GAME] });
  f.pc.runs = [...OTHERS, GAME];
  const { since } = [...await f.link(), ...await f.read()].at(-1)!.programs[0];
  f.write('{\n"programs": 3}');
  const told = await f.read();
  assert.deepEqual(told.map((m) => [m.mistake, m.watching, 'low' in m]), [[{ line: 2 }, true, false]]);
  assert.deepEqual(await f.read(300), [], 'told once');
  f.write({ programs: [GAME] });
  assert.deepEqual((await f.read()).map((m) => [m.programs, m.mistake]), [[[{ name: GAME, since }], undefined]]);
  f.pc.runs = [undefined, undefined];
  assert.deepEqual([...await f.read(), ...await f.read(300)], []);
  const log = f.errors.mock.calls.map((c) => c.arguments.join(' ')).filter((l) => l.includes('is not told'));
  assert.deepEqual(log, ['[fleet-node] what the owner uses this computer for is not told: presence.json:2: programs: Expected array, received number', '[fleet-node] what the owner uses this computer for is not told: this computer\'s system names no program that runs']);
});
