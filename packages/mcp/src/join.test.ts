// fleet_spawn with a browser to join (ADR-040 §6) against a stub hub: what it sends for a session named or given by id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerFleetTools } from './index.ts';
import { fakeServer, session, stubClient } from './stub.testkit.ts';

test('ADR-040 §6: fleet_spawn starts a helper in another session\'s browser: the session is found by name or id, and no profile of its own is sent', async () => {
  const { tools, server } = fakeServer();
  const calls: Array<[string, string, unknown]> = [];
  registerFleetTools(server as never, stubClient(calls, () => ({ status: 200, data: session() })));
  const sent = async (browser: unknown) => {
    calls.length = 0;
    const out = await tools.get('fleet_spawn')!({ node: 'alpha', cwd: '/w', browser });
    return out.isError ? out.content[0].text : (calls.find(([m, path]) => m === 'POST' && path === '/api/sessions')![2] as Record<string, unknown>).browser;
  };
  assert.deepEqual(await sent({ join: 'builder' }), { profile: null, join: 's1' });
  assert.deepEqual(await sent({ join: 's1' }), { profile: null, join: 's1' });
  assert.deepEqual(await sent({ profile: null }), { profile: null }, 'as before');
  assert.deepEqual(await sent({}), { profile: null }, 'nothing named is a fresh one');
  // A profile beside a join goes to the hub as she said it, which refuses it (400): never silently dropped.
  assert.deepEqual(await sent({ profile: 'gmail', join: 'builder' }), { profile: 'gmail', join: 's1' });
  assert.match(String(await sent({ join: 'nobody' })), /nobody/, 'a session Fleet does not list starts nothing');
  assert.equal(calls.length, 0);
});
