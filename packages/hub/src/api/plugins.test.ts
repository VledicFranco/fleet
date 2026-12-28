// The plugins' routes: where a login may come back to, what is audited and what never is, and the gate on Lysica's writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Actor } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { PluginHost } from '../plugins/index.ts';
import { Db } from '../store/index.ts';
import { apiRouter } from './features.ts';
import { pageOf } from './plugins.ts';
import type { Ctx } from './router.ts';

const refuses = (status: number) => (e: unknown) => e instanceof HttpError && e.status === status;

test('a login comes back only to the address this request was sent to, over https or to this computer', () => {
  assert.equal(pageOf('https://fleet.tail.example', 'fleet.tail.example'), 'https://fleet.tail.example');
  assert.equal(pageOf('http://127.0.0.1:7300', '127.0.0.1:7300'), 'http://127.0.0.1:7300');
  for (const [said, host] of [['https://evil.example', 'fleet.tail.example'], ['https://fleet.tail.example/x', 'fleet.tail.example'], ['https://fleet.tail.example:444', 'fleet.tail.example'], ['nothing', 'nothing'], [undefined, 'a'], ['https://a', undefined]] as const) assert.throws(() => pageOf(said, host), refuses(400), `${said}`);
  assert.throws(() => pageOf('http://fleet:7300', 'fleet:7300'), refuses(409));
});

function ground(host: Partial<PluginHost> | null, db: object = { setting: () => null }) {
  const audits: Array<[Actor, string, unknown]> = [];
  const hub = { sessions: new Map(), cfg: {}, db, audit: (a: Actor, action: string, _r: unknown, d: unknown) => { audits.push([a, action, d]); } } as unknown as Hub;
  const router = apiRouter(hub, { plugins: { host: host as PluginHost | null, problem: 'switched off' } });
  const call = async (actor: Actor, method: string, path: string, body: Record<string, unknown> = {}) => {
    const hit = router.match(method, path)!;
    return hit.route.h({ actor, body, params: hit.raw, req: { headers: { host: 'fleet.tail.example' } }, countOnce: () => () => undefined, url: new URL(`http://x${path}`) } as unknown as Ctx);
  };
  return { call, audits };
}

test('every call of a tool is audited by its name, never by what was asked or answered; her writes pass the gate', async () => {
  const { call, audits } = ground({ tool: (name: string) => ({ plugin: { manifest: { id: 'board' } }, def: {}, effect: name === 'board_pin' ? 'write' : 'read' }) as never, callTool: async (_n: string, input: Record<string, unknown>, actor: string) => `${actor} ${JSON.stringify(input)}` });
  assert.deepEqual(await call('supervisor', 'POST', '/api/plugins/tools/board_pin', { input: { title: 'Ana' } }), { result: 'supervisor {"title":"Ana"}' });
  await call('supervisor', 'POST', '/api/plugins/tools/board_list', { input: ['not', 'a', 'bag'] });
  assert.deepEqual(audits.map(([a, x]) => [a, x]), [['supervisor', 'gate.shadow'], ['supervisor', 'plugin.tool'], ['supervisor', 'plugin.tool']]);
  assert.ok(!JSON.stringify(audits).includes('Ana'));
});

test('a setting that changed is audited by its name; a refused change is not audited as done', async () => {
  const { call, audits } = ground({ update: async (id: string) => { if (id === 'c2') throw new HttpError(404, 'no such connection'); return ['title']; } });
  await call('human', 'POST', '/api/plugins/connections/c1', { values: { token: 'xyz' }, words: 'lysica', title: 'Family' });
  await assert.rejects(call('human', 'POST', '/api/plugins/connections/c2', { title: 'x' }), refuses(404));
  assert.deepEqual(audits, [['human', 'plugin.update', { connection: 'c1', changed: ['title'], words: 'lysica', fields: ['token'] }]]);
});

test('a login is begun with the page\'s own address and finished with its state and code', async () => {
  const { call, audits } = ground({ connect: (id: string, page: string) => `${page} ${id}`, finish: async () => 'c1' });
  assert.deepEqual(await call('human', 'POST', '/api/plugins/connections/c1/login', { page: 'https://fleet.tail.example' }), { url: 'https://fleet.tail.example c1' });
  await assert.rejects(call('human', 'POST', '/api/plugins/connections/c1/login', { page: 'https://evil.example' }), refuses(400));
  assert.deepEqual(await call('human', 'POST', '/api/plugins/login', { state: 'the-state', code: 'the-code' }), { id: 'c1' });
  assert.deepEqual(audits.map((a) => a[2]), [{ connection: 'c1' }, { connection: 'c1' }], 'neither state nor code is audited');
});

test('a hub without plugins lists none, and says why to a write', async () => {
  const { call } = ground(null);
  assert.deepEqual([await call('human', 'GET', '/api/plugins'), await call('supervisor', 'GET', '/api/plugins/tools')], [{ plugins: [], problem: 'switched off' }, { tools: [] }]);
  await assert.rejects(call('human', 'POST', '/api/plugins/connections', { plugin: 'x' }), (e) => refuses(503)(e) && /switched off/.test((e as Error).message));
});

test('a button that fails is audited all the same: it may have done its work', async () => {
  const { call, audits } = ground({ act: async () => { throw new HttpError(502, 'That did not work'); } });
  await assert.rejects(call('human', 'POST', '/api/plugins/act/slack', { instance: 'c1', card: 'waiting', item: 'what Ana wrote', action: 'seen' }), refuses(502));
  assert.deepEqual(audits, [['human', 'plugin.act', { plugin: 'slack', action: 'seen', connection: 'c1' }]]);
});

test('taking a button back is audited as whose it was, also when it fails; one that is too late did nothing', async () => {
  const of = { plugin: 'slack', connection: 'c1' };
  const { call, audits } = ground({ undo: async (name: string, about?: (x: typeof of) => void) => {
    if (name === 'late') throw new HttpError(409, 'it is too late to undo that');
    about!(of);
    if (name === 'broken') throw new HttpError(502, 'That did not work');
  } });
  assert.deepEqual(await call('human', 'POST', '/api/plugins/undo/n1'), { ok: true });
  await assert.rejects(call('human', 'POST', '/api/plugins/undo/broken'), refuses(502));
  await assert.rejects(call('human', 'POST', '/api/plugins/undo/late'), refuses(409));
  assert.deepEqual(audits, [['human', 'plugin.undo', of], ['human', 'plugin.undo', of]]);
});

test('a card\'s button, and its «Undo», that the browser sent twice are pressed once: the second is told what the first was, with the same way back; another hub knows only that it counted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-press-')), db = new Db(dir), done: string[] = [];
  const once = (what: string) => { if (done.includes(what)) throw new HttpError(409, 'that is no longer there: it changed meanwhile'); done.push(what); };
  const gone = () => { throw new HttpError(503, 'the hub is taking over: try again in a few seconds'); };
  const host = { mustRun: () => undefined, act: async () => { once('act'); return { message: 'Archived', undo: 'n1' }; }, undo: async () => once('undo') };
  try {
    const { call, audits } = ground(host, db), next = ground(host, db), old = ground({ mustRun: gone, act: async () => gone(), undo: async () => gone() }, db), press = { instance: 'c1', card: 'waiting', item: 'm', action: 'archive', mark: 'p1' };
    const act = (c = call, more: object = {}) => c('human', 'POST', '/api/plugins/act/slack', { ...press, ...more }), undo = (c = call) => c('human', 'POST', '/api/plugins/undo/n1', { mark: 'u1' });
    await assert.rejects(act(old.call), refuses(503), 'a hub that gives way to the next says nothing of the press: sent again it counts there');
    assert.deepEqual([await act(), await act(), await act(next.call)], [{ message: 'Archived', undo: 'n1' }, { message: 'Archived', undo: 'n1' }, {}]);
    await assert.rejects(act(call, { mark: 'p2' }), refuses(409), 'another tap is another press');
    await assert.rejects(undo(old.call), refuses(503), 'nor of taking it back: sent again it counts with the hub that gave the name, where that one serves again');
    assert.deepEqual([await undo(), await undo(), done], [{ ok: true }, { ok: true }, ['act', 'undo']]);
    assert.deepEqual([...old.audits, ...audits, ...next.audits].map((a) => a[1]), ['plugin.act', 'plugin.act'], 'one for each tap: what was sent again is no other');
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
