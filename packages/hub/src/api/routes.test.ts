import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keysToData, keysWrittenDown, type Actor, type SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import { apiRouter } from './features.ts';
import type { Ctx } from './router.ts';

// The owner-only routes, pinned: dropping one from this list, or the `humanOnly` flag from a route, is a change to who
// may do what (P-1, D-3) and goes to the owner (tools/ops/autonomy.mjs holds this file).
const OWNER_ONLY = [
  'GET /api/domains',
  'GET /api/state',
  'PUT /api/state/:key',
  'DELETE /api/state/:key',
  'GET /api/measure',
  'POST /api/measure',
  'POST /api/sessions/:id/trust',
  'POST /api/sessions/:id/grant',
  'POST /api/sessions/:id/auto-rotate',
  'POST /api/sessions/:id/browser/hold',
  'POST /api/sessions/:id/pictures',
  'DELETE /api/sessions/:id/domain',
  'POST /api/accounts',
  'POST /api/accounts/:id/login',
  'DELETE /api/accounts/:id',
  'GET /api/idle/page',
  'PUT /api/idle/switch',
  'POST /api/idle/preferences',
  'POST /api/idle/preferences/:id/take-back',
  'POST /api/idle/offers/:id',
  'POST /api/suggestions/:id/accept',
  'POST /api/suggestions/:id/dismiss',
  'POST /api/lysica',
  'POST /api/lysica/drive',
  'POST /api/lysica/sleep',
  'POST /api/lysica/writing',
  'POST /api/lysica/personas',
  'POST /api/lysica/personas/choose',
  'PUT /api/lysica/personas/:id',
  'DELETE /api/lysica/personas/:id',
  'POST /api/release/supervisor',
  'POST /api/lysica/speech',
  'POST /api/lysica/transcribe',
  'PUT /api/memory/facts/:id/general',
  'POST /api/tasks/:id/confirm',
  'POST /api/cards/:id/answer',
  'POST /api/cards/:id/rule',
  'POST /api/sessions/:id/start-again',
  'GET /api/vault',
  'PUT /api/vault/:name',
  'POST /api/vault/:name/reveal',
  'DELETE /api/vault/:name',
  'POST /api/vault/profiles/:nodeId/:name',
  'GET /api/datastores',
  'GET /api/plugins',
  'POST /api/plugins/connections',
  'POST /api/plugins/connections/:id',
  'DELETE /api/plugins/connections/:id',
  'POST /api/plugins/connections/:id/again',
  'POST /api/plugins/connections/:id/login',
  'POST /api/plugins/login',
  'POST /api/plugins/act/:plugin',
  'POST /api/plugins/undo/:name',
  'PUT /api/plugins/zone',
  'POST /api/connections',
  'POST /api/connections/:id',
  'DELETE /api/connections/:id',
].sort();

// The routes a session's vault token opens (ADR-010): this one alone. Every other route takes an actor's credential.
const SESSION_TOKEN_ONLY = ['GET /api/vault/session/:name'];

// The routes a sender's signature opens (ADR-020, which amends ADR-013): this one alone. Its caller is nobody.
const SIGNED_ONLY = ['POST /api/webhooks/:origin'];

function stubHub(session: Partial<SessionInfo>) {
  const audits: string[] = [];
  const rpcs: string[] = [];
  const s = { id: 's1', nodeId: 'n1', accountId: 'a1', role: 'worker', grant: 'observe', state: 'exited', ...session } as SessionInfo;
  const hub = {
    sessions: new Map([[s.id, s]]),
    humanIsActive: () => false,
    db: { setting: () => null },
    audit: (_a: Actor, action: string) => { audits.push(action); },
    rpc: async (_n: string, method: string) => { rpcs.push(method); return { ok: true }; },
    // Prompts go through the hub's record of who sent them (fleet/prompts.ts), which types them with `rpc`.
    prompts: { submit: (x: SessionInfo, text: string) => hub.rpc(x.nodeId, 'session.submit', { sessionId: x.id, text }) },
  } as unknown as Hub;
  return { hub, audits, rpcs };
}

const ctx = (actor: Actor, params: string[]) => ({ actor, params, body: {}, url: new URL('http://x/'), res: { on() {} } }) as unknown as Ctx;

test('the owner-only routes are exactly these', () => {
  const routes = apiRouter(stubHub({}).hub).list();
  assert.deepEqual(routes.filter((r) => r.humanOnly).map((r) => r.route).sort(), OWNER_ONLY);
  assert.deepEqual(routes.filter((r) => r.credential === 'vault-session').map((r) => r.route), SESSION_TOKEN_ONLY);
  assert.deepEqual(routes.filter((r) => r.credential === 'signature').map((r) => r.route), SIGNED_ONLY);
  assert.equal(new Set(routes.map((r) => r.route)).size, routes.length, 'no route registered twice');
});

test('forget is arbitrated and audited: never the supervisor on a login or probe session, or without drive', async () => {
  for (const [session, status] of [[{ role: 'probe' }, 403], [{ role: 'login' }, 403], [{ grant: 'observe' }, 403]] as const) {
    const { hub, audits, rpcs } = stubHub(session as Partial<SessionInfo>);
    const hit = apiRouter(hub).match('POST', '/api/sessions/s1/forget')!;
    await assert.rejects(async () => hit.route.h(ctx('supervisor', ['s1'])), (e: unknown) => e instanceof HttpError && e.status === status);
    assert.deepEqual([audits, rpcs], [[], []], 'a refused forget reaches no node and leaves no audit entry');
  }
  const { hub, audits, rpcs } = stubHub({ role: 'probe' });
  await apiRouter(hub).match('POST', '/api/sessions/s1/forget')!.route.h(ctx('human', ['s1']));
  assert.deepEqual([audits, rpcs], [['forget'], ['session.forget']], 'the owner forgets, and it is audited');
  const refused = stubHub({});
  const told: Array<[string, unknown]> = [];
  Object.assign(refused.hub, { audit: (_a: string, kind: string, _r: object, data: unknown) => { told.push([kind, data]); } });
  (refused.hub as unknown as { rpc: () => Promise<never> }).rpc = async () => { throw new HttpError(409, 'session is still running; kill it first'); };
  await assert.rejects(async () => apiRouter(refused.hub).match('POST', '/api/sessions/s1/forget')!.route.h(ctx('human', ['s1'])), (e: unknown) => e instanceof HttpError && e.status === 409);
  // As a kill that failed is (N-7, H-1b): on record, and as failed, never as done.
  assert.deepEqual(told, [['forget', { failed: 'session is still running; kill it first' }]], 'a forget the node refused is audited as failed, not as done');
});

test('an answer that says what was asked is for that question alone; one that does not is as it always was', async () => {
  const { hub, audits, rpcs } = stubHub({ state: 'awaiting-permission', pendingPermission: { tool: 'Write', summary: 'b.txt' } as SessionInfo['pendingPermission'] });
  Object.assign(hub, { markHuman: () => {} });
  const answer = async (asked?: object) => apiRouter(hub).match('POST', '/api/sessions/s1/answer')!.route.h({ ...ctx('human', ['s1']), body: { choice: 1, ...(asked ? { asked } : {}) } } as unknown as Ctx);
  await assert.rejects(answer({ tool: 'Write', summary: 'a.txt' }), (e: unknown) => e instanceof HttpError && e.status === 409);
  assert.deepEqual([audits, rpcs], [[], []], 'another question came meanwhile: nobody said yes to it');
  await answer({ tool: 'Write', summary: 'b.txt' });
  await answer();
  assert.deepEqual(rpcs, ['session.answer', 'session.answer']);
});

test('F24: an answer that its computer refused is not left on the timeline as given: what refused it is written down behind it, by whoever answered; one that may have been typed is not said to be refused', async () => {
  const told: Array<[string, string, unknown]> = [], q = { tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '(text)' } as SessionInfo['pendingPermission'];
  const answer = async (choice: number, e: HttpError) => {
    const { hub } = stubHub({ state: 'awaiting-permission', pendingPermission: q });
    Object.assign(hub, { audit: (actor: string, kind: string, _r: object, data: unknown) => { told.push([actor, kind, data]); return { id: 40 + told.length }; }, rpc: async () => { throw e; } });
    await assert.rejects(async () => apiRouter(hub).match('POST', '/api/sessions/s1/answer')!.route.h({ ...ctx('human', ['s1']), body: { choice } } as unknown as Ctx), (x: unknown) => x === e, 'whoever answered is told as before');
  };
  const why = 'It was given keys that can have answered this a moment ago: look at what it asks in a few seconds';
  await answer(1, new HttpError(409, why, true));
  await answer(3, new HttpError(503, 'node is offline', true));
  await answer(1, new HttpError(504, 'node rpc session.answer timed out'));
  const permission = { tool: 'mcp__browser__type', summary: '(text)' };
  assert.deepEqual(told, [
    ['human', 'answer', { choice: 1, permission }], ['human', 'answer.refused', { answer: 41, choice: 1, refused: why }],
    ['human', 'answer', { choice: 3, permission }], ['human', 'answer.refused', { answer: 43, choice: 3, refused: 'node is offline' }],
    ['human', 'answer', { choice: 1, permission }],
  ]);
});

test('keys are audited by their names, and text that was typed never: it can be a secret', () => {
  assert.deepEqual(keysWrittenDown(['hunter2', 'enter', '1', 'toString']), ['[text]', 'enter', '[text]', '[text]']);
  assert.equal(keysToData(['hunter2', 'enter', 'toString']), 'hunter2\rtoString');
});

test('what an answer allowed is audited by the question\'s brief: never the values given to a tool Fleet does not know', async () => {
  const told: unknown[] = [];
  const asks = async (pendingPermission: SessionInfo['pendingPermission']) => {
    const { hub } = stubHub({ state: 'awaiting-permission', pendingPermission });
    Object.assign(hub, { audit: (_a: string, _kind: string, _r: object, data: unknown) => { told.push(data); } });
    await apiRouter(hub).match('POST', '/api/sessions/s1/answer')!.route.h({ ...ctx('human', ['s1']), body: { choice: 1, asked: pendingPermission } } as unknown as Ctx);
  };
  await asks({ tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '(text)', at: 'now' });
  await asks({ tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '' });
  await asks({ tool: 'Write', summary: 'b.txt' });
  const website = { tool: 'the network', summary: 'files.example.com', always: 'Yes, and don\'t ask again for files.example.com', at: 'now' };
  await asks(website);
  assert.deepEqual(told.pop(), { choice: 1, permission: website }, 'which website, whole, and what the yes that stops the asking was for');
  await asks({ ...website, always: null });
  assert.deepEqual(told.pop(), { choice: 1, permission: { ...website, always: null } }, 'or that this could not be read');
  assert.deepEqual(told, [
    { choice: 1, permission: { tool: 'mcp__browser__type', summary: '(text)', at: 'now' } },
    { choice: 1, permission: { tool: 'mcp__browser__type', summary: '' } },
    { choice: 1, permission: { tool: 'Write', summary: 'b.txt' } },
  ]);
});

test('a prompt to a session the hub must not type into now is refused with the reason, and reaches no node', async () => {
  const { hub, audits, rpcs } = stubHub({ state: 'idle' });
  Object.assign(hub, { telling: new Map(), submitRefusal: () => 'Lysica is restarting to take her current charter; send it again in a moment', markHuman: () => {} });
  const hit = apiRouter(hub).match('POST', '/api/sessions/s1/prompt')!;
  const c = { ...ctx('human', ['s1']), body: { text: 'hello' } } as unknown as Ctx;
  await assert.rejects(async () => hit.route.h(c), (e: unknown) => e instanceof HttpError && e.status === 409 && /restarting/.test(e.message));
  assert.deepEqual([audits, rpcs], [[], []]);
});

test('no words are typed into a question: a prompt and an accepted suggestion wait until the owner answered it', async () => {
  for (const [asks, why] of [[{ state: 'awaiting-permission' }, /answer that first/], [{ state: 'gate', gate: 'trust' }, /answer that first$/], [{ state: 'gate', gate: 'trust', otherFolder: true }, /answer that first, in its terminal$/],
    [{ state: 'gate', gate: 'other' }, /^It asks to choose from a menu in its terminal/]] as const) {
    const { hub, audits, rpcs } = stubHub(asks);
    Object.assign(hub, { telling: new Map(), submitRefusal: () => null, markHuman: () => {} });
    Object.assign(hub.db, { suggestion: () => ({ id: 1, sessionId: 's1', text: 'no, do not', status: 'pending' }) });
    const refused = (e: unknown) => e instanceof HttpError && e.status === 409 && why.test(e.message);
    await assert.rejects(async () => apiRouter(hub).match('POST', '/api/sessions/s1/prompt')!.route.h({ ...ctx('human', ['s1']), body: { text: 'no, do not' } } as unknown as Ctx), refused);
    await assert.rejects(async () => apiRouter(hub).match('POST', '/api/suggestions/1/accept')!.route.h(ctx('human', ['1'])), refused);
    assert.deepEqual([audits, rpcs], [[], []]);
  }
});

test('a login\'s code is written nowhere, and a stop that failed is not told as done', async () => {
  const told: Array<[string, unknown]> = [];
  const { hub } = stubHub({ state: 'gate', gate: 'login', role: 'login' });
  Object.assign(hub, { telling: new Map(), submitRefusal: () => null, markHuman: () => {}, audit: (_a: string, kind: string, _r: object, data: unknown) => { told.push([kind, data]); }, rpc: async (_n: string, method: string) => { if (method === 'session.kill') throw new HttpError(503, 'node is offline'); return { accepted: false }; } });
  await apiRouter(hub).match('POST', '/api/sessions/s1/prompt')!.route.h({ ...ctx('human', ['s1']), body: { text: 'the-code' } } as unknown as Ctx);
  await assert.rejects(async () => apiRouter(hub).match('DELETE', '/api/sessions/s1')!.route.h(ctx('human', ['s1'])));
  assert.deepEqual(told, [['prompt', { login: true }], ['kill', { failed: 'node is offline' }]]);
});
