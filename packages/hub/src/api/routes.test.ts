import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Actor, SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import { apiRouter } from './server.ts';
import type { Ctx } from './router.ts';

// The owner-only routes, pinned: dropping one from this list, or the `humanOnly` flag from a route, is a change to who
// may do what (P-1, D-3) and goes to the owner (tools/ops/autonomy.mjs holds this file).
const OWNER_ONLY = [
  'GET /api/state',
  'PUT /api/state/:key',
  'DELETE /api/state/:key',
  'POST /api/sessions/:id/trust',
  'POST /api/sessions/:id/grant',
  'POST /api/sessions/:id/auto-rotate',
  'POST /api/accounts',
  'POST /api/accounts/:id/login',
  'DELETE /api/accounts/:id',
  'POST /api/suggestions/:id/accept',
  'POST /api/suggestions/:id/dismiss',
  'POST /api/lysica',
  'POST /api/lysica/drive',
  'POST /api/lysica/sleep',
  'POST /api/release/supervisor',
  'POST /api/lysica/speech',
  'POST /api/lysica/transcribe',
  'POST /api/tasks/:id/confirm',
  'GET /api/vault',
  'PUT /api/vault/:name',
  'POST /api/vault/:name/reveal',
  'DELETE /api/vault/:name',
  'POST /api/vault/profiles/:nodeId/:name',
  'GET /api/datastores',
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
  (refused.hub as unknown as { rpc: () => Promise<never> }).rpc = async () => { throw new HttpError(409, 'session is still running; kill it first'); };
  await assert.rejects(async () => apiRouter(refused.hub).match('POST', '/api/sessions/s1/forget')!.route.h(ctx('human', ['s1'])), (e: unknown) => e instanceof HttpError && e.status === 409);
  assert.deepEqual(refused.audits, [], 'a forget the node refused is not audited as done');
});

test('a prompt to a session the hub must not type into now is refused with the reason, and reaches no node', async () => {
  const { hub, audits, rpcs } = stubHub({ state: 'idle' });
  Object.assign(hub, { telling: new Map(), submitRefusal: () => 'Lysica is restarting to take her current charter; send it again in a moment', markHuman: () => {} });
  const hit = apiRouter(hub).match('POST', '/api/sessions/s1/prompt')!;
  const c = { ...ctx('human', ['s1']), body: { text: 'hello' } } as unknown as Ctx;
  await assert.rejects(async () => hit.route.h(c), (e: unknown) => e instanceof HttpError && e.status === 409 && /restarting/.test(e.message));
  assert.deepEqual([audits, rpcs], [[], []]);
});
