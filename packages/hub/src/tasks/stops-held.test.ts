// A stop owed on a task's worker while the owner holds its browser (ADR-040 §5): not asked for under their hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brief, world } from './tasks.testkit.ts';

test('ADR-040: a stop owed on a task\'s worker waits while the owner holds its browser, and is asked for once they hand it back', async () => {
  const w = world();
  const { task } = await w.runner.create({ ...brief }, 'human');
  await w.runner.tick();
  const worker = w.store.get(task.id)!.sessionId!;
  const holds = (held: boolean) => { w.sessions.set(worker, { ...w.sessions.get(worker)!, browser: { profile: null }, browsing: { site: 'bank.example', held } }); };
  const asked = () => w.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId);
  /** A tick every five seconds, as a running hub has it, for `seconds`. */
  const pass = async (seconds: number) => { for (let s = 0; s < seconds; s += 5) { w.advance(5_000); void w.runner.tick(); await new Promise((r) => setTimeout(r, 0)); } };
  holds(true);
  await w.runner.cancel(task.id, 'human');
  await pass(60);
  assert.deepEqual(asked(), [], 'not stopped under their hand, a login half typed');
  holds(false);
  await pass(30);
  assert.deepEqual(asked(), [worker], 'stopped once they let go');
  assert.equal(w.sessions.get(worker)!.state, 'exited');
});
