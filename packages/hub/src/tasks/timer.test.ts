// The task runner on the timer a real hub has: every other test of it ticks by hand, so what the ticks promise in seconds is held here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brief, world } from './tasks.testkit.ts';

test('A-24 AC-1: by its own timer a running hub stops the worker within 30 s of its task\'s end, also where its computer did nothing twice', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = world({ check: () => ({ exists: true, bytes: 40, contains: true, refused: null }), stops: (n) => (n < 3 ? 'runs' : null) });
  const { task } = await w.runner.create(brief, 'human');
  await w.runner.tick();
  const worker = w.sessions.get(w.store.get(task.id)!.sessionId!)!, runner = w.nextHub(w.runner, {});
  await w.stop(worker.id);
  assert.equal(w.store.get(task.id)!.status, 'solved');
  let s = 0;
  while (s < 60 && worker.state !== 'exited') {
    s++;
    w.advance(1000);
    t.mock.timers.tick(1000);
    await new Promise((r) => setTimeout(r, 0)); // what its computer answers, done
  }
  runner.stop();
  assert.ok(s <= 30, `stopped after ${s} s`);
  assert.equal(w.calls.filter((c) => c.method === 'session.kill').length, 3);
});
